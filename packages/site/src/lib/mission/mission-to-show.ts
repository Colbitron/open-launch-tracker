// How a caller hands a mission to the site's interface: plain data, with
// what the replay controls, the text view and the 3D view need and nothing
// else. A route builds one from the mission's published files and gives it
// to ShowMission.svelte; nothing here loads anything.
//
// Most fields are the published files' own, as their readers return them,
// so the route copies them across and invents nothing. The mission is then taken in once,
// by takeInMission, which checks what the files cannot check alone and
// works out what the parts below share.
import {
  assertWellFormed,
  trajectorySpan,
} from "@open-launch-tracker/flight-model";
import type {
  DisplayedEvent,
  EventTimes,
  LaunchDirectionHalf,
  LaunchDirectionQuadrant,
  LifecycleState,
  MissionEvent,
  ExtraViewCenter,
  MissionTrajectories,
  MissionVehicle,
  OrbitFromMeasurement,
  OrbitTakenFrom,
  OutcomeReporter,
  ReportedNotSuccessful,
  ReportedOutcome,
  TZeroPrecision,
} from "@open-launch-tracker/flight-model";
import { partingFromCarrier } from "#lib/3d-view/vehicle-model-catalog.js";
import { rowNames } from "#lib/mission/row-names.js";
import {
  endsGiven,
  planVehiclePositions,
} from "#lib/mission/vehicle-position.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";
import type { MissionClockSpan } from "#lib/replay/clock.js";

interface MissionFields {
  /**
   * What tells this mission from every other, such as its part of the
   * address: the mission file's `missionId`. ShowMission starts again when
   * it changes.
   */
  readonly id: string;
  /** The mission's name, such as "Starship Flight 15": the mission file's `name`. */
  readonly name: string;
  /**
   * The mission's trajectories, and the events they carry, as the
   * flight-model library's parseTrajectoryFile returns them. Replace the
   * whole value when a trajectory is upgraded.
   */
  readonly trajectories: MissionTrajectories;
  /**
   * Every vehicle the mission shows, in the order the page lists them, as
   * the mission file's `vehicles`: with a trajectory or without one, such
   * as a payload batch.
   */
  readonly vehicles: readonly MissionVehicle[];
  /**
   * Every event the page lists, as the mission file's `events`: an event a
   * trajectory carries has no `missionClockSeconds` here, and takes its
   * time from `trajectories`; one no trajectory carries, such as a poll of
   * the launch team, has its time here. So an event's time is given once.
   */
  readonly events: readonly DisplayedEvent[];
  /**
   * The mission file's `eventTimes`: "typical" when no timeline was
   * published and the events are at the vehicle profile's typical times,
   * and "launch-library-2" when the operator's detail has no timeline and
   * the events are Launch Library 2's, each of which the text view says.
   */
  readonly eventTimes: EventTimes;
  /**
   * Whether the mission has been reviewed, from the mission file's
   * `reviewed`: false for a mission generated automatically, from history
   * or before it flies, which the text view says.
   */
  readonly reviewed: boolean;
  /**
   * The mission file's `launchDirectionKnownOnlyAs`, present only where it
   * is: no source gives the launch's heading, only the quadrant of the
   * compass it lay in, so the trajectories are drawn on an estimated
   * heading with their positions marked approximate, and the text view
   * says why, under the vehicles.
   */
  readonly launchDirectionKnownOnlyAs?: LaunchDirectionQuadrant;
  /**
   * The mission file's `launchDirectionEstimatedAs`, present only where it
   * is: no source gives the launch's heading or even its quadrant, so the
   * trajectories are drawn on a heading estimated within that half of the
   * compass, with their positions marked approximate, and the text view
   * says so, under the vehicles.
   */
  readonly launchDirectionEstimatedAs?: LaunchDirectionHalf;
  /**
   * The mission file's `drawnOnlyToStaging`, present only where it is:
   * some of the rocket's vehicles are drawn only as far as staging, and
   * the text view says that the rest of the flight is not drawn, in the
   * same line.
   */
  readonly drawnOnlyToStaging?: true;
  /**
   * The mission file's `reportedNotSuccessful`, present only where it is:
   * a source reports that these vehicles did not get to their planned end,
   * so each is drawn only as far as staging, and the text view says what
   * was reported and by whom, in the same line.
   */
  readonly reportedNotSuccessful?: readonly ReportedNotSuccessful[];
  /**
   * The mission file's `orbitTakenFrom`, present only where it is: the
   * target orbit of an Upcoming mission was taken from an earlier similar
   * launch, which the text view names, with its date, under the vehicles.
   * Nothing is marked approximate for it.
   */
  readonly orbitTakenFrom?: OrbitTakenFrom;
  /**
   * The mission file's `orbitFromMeasurement`, present only where it is:
   * a flown mission's second stage's target orbit was corrected from its
   * own payloads' measured orbit, which the text view says in the same
   * place. Never with `orbitTakenFrom`. Its positions stay Predicted.
   */
  readonly orbitFromMeasurement?: OrbitFromMeasurement;
  /**
   * The mission file's `viewCenters`, present only where it is: the view
   * centers the page offers beyond Earth and the vehicles, such as Roman's
   * Sun-Earth L2 point, whose button is in each followed payload's row.
   */
  readonly viewCenters?: readonly ExtraViewCenter[];
  /**
   * The stretch of the mission clock that can be replayed: what the
   * mission's data covers. The timeline shows the whole of it.
   */
  readonly replaySpan: MissionClockSpan;
  /**
   * Each vehicle reported lost, from the status file's `vehicle-lost`
   * outcomes, at most one for each vehicle. Each names a vehicle with a
   * trajectory that ends at or before the reported time: from that time on
   * the vehicle is said to be reported lost, and has no position.
   */
  readonly losses: readonly ReportedLoss[];
  /**
   * Each vehicle reported to have ended as planned or not as planned, from
   * the status file's `vehicle-as-planned` and `vehicle-not-as-planned`
   * outcomes; a vehicle reported lost is in `losses`. A vehicle's part
   * ends once, so each vehicle has at most one outcome across the two.
   * Each names a vehicle with a trajectory, and one as planned an event of
   * that vehicle which a trajectory carries.
   */
  readonly reportedEnds: readonly ReportedEnd[];
  /**
   * Each scrub of an attempt before the one the countdown now stands at,
   * from the status file's `scrub` outcomes, in the order reported; the
   * scrub of the current attempt, if there is one, is in `countdown`. A
   * mission keeps its scrubs while it is Upcoming, so none for any other.
   */
  readonly earlierScrubs: readonly ReportedScrub[];
}

/**
 * A scrub, as the status file reports it (GLOSSARY.md, "Scrub"): the
 * canceling of a launch attempt before liftoff. The page says it as
 * reported, and by whom.
 */
export interface ReportedScrub {
  /** Who reported it: one of the library's known sources, or another's text. */
  readonly reportedBy: OutcomeReporter;
  /**
   * The T-zero of the attempt that was canceled, in milliseconds since the
   * Unix epoch, where the report names it.
   */
  readonly canceledTZeroMs: number | undefined;
}

/**
 * Where a mission's countdown stands, from the status file's timing
 * source, hold and scrubs (docs/spec/live-mode.md, "Timing sources, in
 * order", "Holds, scrubs and failures"):
 *
 * - counting: the mission clock runs from T-zero. Every mission that has
 *   lifted off is so.
 * - holding: the mission clock is in a hold, stopped at `heldAtSeconds`,
 *   zero or less. T-zero is still the one planned when the clock stopped,
 *   and moves when the countdown resumes.
 * - scrubbed: the current launch attempt was scrubbed, and no new T-zero
 *   is published yet. `scrub` names the T-zero that was canceled; one
 *   that names none may be of the current attempt, and is taken as that,
 *   since a countdown to a T-zero that may have been canceled is one the
 *   page cannot stand behind.
 * - timing-unavailable: no timing source is available, so no T-zero is
 *   known, and none is guessed.
 *
 * Only a countdown that is counting or holding has a mission clock.
 */
export type Countdown =
  | { readonly state: "counting" }
  | { readonly state: "holding"; readonly heldAtSeconds: number }
  | { readonly state: "scrubbed"; readonly scrub: ReportedScrub }
  | { readonly state: "timing-unavailable" };

/**
 * A vehicle reported lost after liftoff, as the status file reports it
 * (live-mode.md, "Failure after liftoff"). Reports lag, so the time, and
 * the place the vehicle had then, are always approximate, and the page
 * says so, and who reported it: it is never shown as confirmed.
 */
export interface ReportedLoss {
  readonly vehicleId: string;
  /** When it was lost, as reported, in seconds on the mission clock. */
  readonly missionClockSeconds: number;
  /** Who reported it: one of the library's known sources, or another's text. */
  readonly reportedBy: OutcomeReporter;
}

/**
 * When a source says an outcome happened, to the precision it gives: the
 * library's reported time, a span that starts at `startMs` and lasts one
 * second or one minute. It is shown to that precision and no finer.
 */
export type ReportedTime = NonNullable<
  Extract<
    ReportedOutcome,
    { readonly kind: "vehicle-as-planned" }
  >["reportedTime"]
>;

/**
 * A vehicle reported to have ended as planned or not as planned
 * (GLOSSARY.md, "Outcome"), as the status file reports it. Either is a
 * report beside the plan and changes nothing of it: the vehicle's
 * trajectory stays as published, with its labels, and its events keep
 * their planned times. The page says it as reported, and by whom, never
 * as confirmed.
 *
 * - As planned: the vehicle reached the end its plan gave it, which is
 *   `event`, the name of its last planned event. What that end was, a
 *   catch, a landing, a docking, is the event's to say.
 * - Not as planned: it ended otherwise, and was not lost. Where it ended
 *   is the end of its corrected trajectory.
 */
export type ReportedEnd =
  | {
      readonly kind: "as-planned";
      readonly vehicleId: string;
      /** The name of the planned end's event, an event of the vehicle. */
      readonly event: string;
      /** Who reported it: one of the library's known sources, or another's text. */
      readonly reportedBy: OutcomeReporter;
      /** When, as reported, where the source gives a time. */
      readonly reportedTime: ReportedTime | undefined;
    }
  | {
      readonly kind: "not-as-planned";
      readonly vehicleId: string;
      readonly reportedBy: OutcomeReporter;
      readonly reportedTime: ReportedTime | undefined;
    };

/**
 * A vehicle's outcome with the moment on the mission clock it is said
 * from. An outcome is a fact about the past, so it is said only at a
 * moment on show that is not before it (text-view.ts, `outcomeSaidAt`):
 *
 * - lost, from the reported time of the loss;
 * - as planned, from the planned time of the end's event, `event`;
 * - not as planned, from the end of the vehicle's trajectory;
 *
 * and, for either of the last two with a reported time, never before that
 * time begins (`reportedFromSeconds`), so that the time it is said to have
 * been reported at never lies after the moment on show; but never later
 * than the end of the replay span either, which the clock cannot pass, so
 * that at the end of the span every outcome the files carry is said. There
 * alone a reported time may be a little later than the moment on show: the
 * end of the span is where the page shows how each vehicle's part ended.
 */
export type OutcomeToSay =
  | {
      readonly kind: "lost";
      readonly vehicleId: string;
      readonly loss: ReportedLoss;
      readonly fromSeconds: number;
    }
  | {
      readonly kind: "as-planned";
      readonly vehicleId: string;
      /** The planned end's event, with its planned time. */
      readonly event: EventToShow;
      readonly reportedBy: OutcomeReporter;
      readonly reportedTime: ReportedTime | undefined;
      readonly fromSeconds: number;
    }
  | {
      readonly kind: "not-as-planned";
      readonly vehicleId: string;
      readonly reportedBy: OutcomeReporter;
      readonly reportedTime: ReportedTime | undefined;
      readonly fromSeconds: number;
    };

/**
 * What tells one outcome from another: its kind and its vehicle. A vehicle
 * has at most one, so the key names it for as long as it stands.
 */
export function outcomeKey(outcome: {
  readonly kind: OutcomeToSay["kind"];
  readonly vehicleId: string;
}): string {
  return JSON.stringify([outcome.kind, outcome.vehicleId]);
}

/**
 * The keys of every vehicle outcome a mission carries, for telling which
 * are new in a later value of the same mission (announcements.ts).
 */
export function outcomeKeys(mission: MissionToShow): ReadonlySet<string> {
  return new Set([
    ...mission.losses.map(({ vehicleId }) =>
      outcomeKey({ kind: "lost", vehicleId }),
    ),
    ...mission.reportedEnds.map(outcomeKey),
  ]);
}

/**
 * T-zero, from the status file's `tZero`, in milliseconds since the Unix
 * epoch: the planned moment while the mission is Upcoming, the actual one
 * afterwards. An Upcoming mission has none to show while live timing is
 * unavailable, since T-zero is never guessed, or while its current attempt
 * is scrubbed, since the T-zero in its files is the one that was canceled:
 * it then has no mission clock and no replay, and `countdown` says which
 * of the two it is. Every other mission has one. In a hold it is the one
 * planned when the mission clock stopped.
 *
 * The replay player reads the replay span, and whether there is a T-zero,
 * once, when it starts, so a change in either starts the mission on show
 * again, from the moment in the address if there is one. So does a mission
 * becoming Ended, which is never viewed live. A T-zero that moves, and a
 * hold that begins or ends, are given to the running clock and start
 * nothing again.
 *
 * With it, how precisely it is known, from the status file's
 * `tZeroPrecision`: to the second, or only to the minute, as Launch
 * Library 2 gives a past mission's, present exactly when T-zero is, so
 * that no default can show seconds that are not known. Known to the
 * minute, every time of day
 * that counts from T-zero is shown to the minute, and the page says why;
 * the mission clock is not affected, since it counts from liftoff.
 */
type LifecycleAndTZero =
  | {
      readonly lifecycle: Extract<LifecycleState, "Upcoming">;
      readonly tZeroMs: undefined;
      readonly tZeroPrecision: undefined;
      readonly countdown: Extract<
        Countdown,
        { readonly state: "scrubbed" | "timing-unavailable" }
      >;
    }
  | {
      readonly lifecycle: Extract<LifecycleState, "Upcoming">;
      readonly tZeroMs: number;
      readonly tZeroPrecision: TZeroPrecision;
      readonly countdown: Extract<
        Countdown,
        { readonly state: "counting" | "holding" }
      >;
    }
  | {
      readonly lifecycle: Exclude<LifecycleState, "Upcoming">;
      readonly tZeroMs: number;
      readonly tZeroPrecision: TZeroPrecision;
      readonly countdown: Extract<Countdown, { readonly state: "counting" }>;
    };

/**
 * A mission to show. The site compares it by value: a value rebuilt with
 * the same contents, as a route might on every poll of the status file,
 * changes nothing on screen.
 */
export type MissionToShow = MissionFields & LifecycleAndTZero;

/** An event with its time, wherever the time was given. */
export type EventToShow = DisplayedEvent & {
  /** When it happens, or was planned to, in seconds on the mission clock. */
  readonly missionClockSeconds: number;
};

/** A vehicle as the text view lists it. */
export type VehicleToShow =
  | {
      /** A vehicle with a trajectory. */
      readonly shown: "trajectory";
      readonly vehicleId: string;
      readonly name: string;
      /** The name its row shows, for the eye alone (row-names.ts). */
      readonly rowName: string;
      /** Undefined when the mission's trajectories were refused. */
      readonly positions: VehiclePositions | undefined;
      /** Its reported loss, if one is reported. */
      readonly loss: ReportedLoss | undefined;
      /**
       * Its outcome, lost, as planned or not as planned, with the moment
       * it is said from; undefined when none is reported, or when the
       * mission's trajectories were refused, since none can then be placed.
       */
      readonly outcome: OutcomeToSay | undefined;
    }
  | {
      /**
       * A payload batch: shown once, at its deployment, at the position of
       * the vehicle carrying it, and with no trajectory afterwards.
       */
      readonly shown: "payload-batch";
      readonly vehicleId: string;
      readonly name: string;
      readonly rowName: string;
      /** The event at which it is shown; undefined if that cannot be placed. */
      readonly shownAt: EventToShow | undefined;
    }
  | {
      /** Any other vehicle without a trajectory. */
      readonly shown: "no-trajectory";
      readonly vehicleId: string;
      readonly name: string;
      readonly rowName: string;
      /**
       * For one whose 3D model rides on a carrier, as a generated
       * mission's Dragon rides its second stage, the carrier's name, its
       * positions (undefined where it has none, or the mission's
       * trajectories were refused) and the event at which they part
       * (vehicle-model-catalog.ts, partingFromCarrier). It is drawn on the
       * carrier only while `ridingOnCarrier` holds of them
       * (vehicle-model-placing.ts), and its row says so only then.
       */
      readonly ridesOn?: {
        readonly carrierName: string;
        readonly carrierPositions: VehiclePositions | undefined;
        readonly until: EventToShow;
      };
    };

/**
 * Why a mission's trajectories were refused: they are not well formed, by
 * the flight-model library's own check, or they do not join with the
 * mission's vehicles, events and reported outcomes.
 */
export type Refusal = "malformed" | "mismatch";

/** A mission as the parts below ShowMission use it, worked out once. */
export interface TakenInMission {
  readonly mission: MissionToShow;
  /**
   * The trajectories to draw and sample: the mission's own, or undefined
   * when they were refused. The globe and the text view both use this, so
   * they refuse the same input.
   */
  readonly trajectories: MissionTrajectories | undefined;
  readonly refusal: Refusal | undefined;
  /** Every vehicle, in the mission's order. */
  readonly vehicles: readonly VehicleToShow[];
  /** The name shown for each vehicle, by id, for the 3D view. */
  readonly vehicleNames: Readonly<Record<string, string>>;
  /**
   * Every event that can be placed, with its time, in the mission's order.
   * When the trajectories are refused, those they time are left out.
   */
  readonly events: readonly EventToShow[];
  /**
   * Every vehicle's outcome, each with the moment it is said from, in the
   * order the losses and then the other outcomes were given. None when
   * the trajectories are refused.
   */
  readonly outcomes: readonly OutcomeToSay[];
}

/**
 * The key that finds an event: one vehicle's events have distinct names, so
 * a name and the event's first vehicle are enough.
 */
function eventKey({ name, vehicleIds }: MissionEvent | DisplayedEvent): string {
  return JSON.stringify([name, vehicleIds[0] ?? ""]);
}

/** Every way the trajectories disagree with the mission's other data. */
function mismatches(
  { vehicles, events, losses, reportedEnds }: MissionToShow,
  trajectories: MissionTrajectories,
): string[] {
  const found: string[] = [];
  const kinds = new Map(vehicles.map(({ id, kind }) => [id, kind]));
  for (const { vehicleId } of trajectories.trajectories) {
    const kind = kinds.get(vehicleId);
    if (kind === undefined) {
      found.push(`The trajectory of "${vehicleId}" is for no vehicle listed.`);
    } else if (kind === "payload-batch") {
      found.push(`"${vehicleId}" is a payload batch, which has no trajectory.`);
    }
  }
  const carried = new Map<string, MissionEvent>();
  for (const event of trajectories.events) carried.set(eventKey(event), event);
  const listed = new Set<MissionEvent>();
  for (const event of events) {
    const match = carried.get(eventKey(event));
    if (event.missionClockSeconds !== undefined) {
      if (match !== undefined) {
        found.push(`"${event.name}" has a time of its own and a trajectory's.`);
      }
    } else if (match === undefined) {
      found.push(`"${event.name}" has no time: no trajectory carries it.`);
    } else if (
      match.vehicleIds.length !== event.vehicleIds.length ||
      !match.vehicleIds.every((id) => event.vehicleIds.includes(id))
    ) {
      found.push(`"${event.name}" concerns other vehicles in a trajectory.`);
    }
    if (match !== undefined) listed.add(match);
  }
  for (const event of trajectories.events) {
    if (!listed.has(event)) {
      found.push(`"${event.name}" is carried by a trajectory but not listed.`);
    }
  }
  found.push(...lossMismatches(kinds, losses, trajectories));
  found.push(
    ...reportedEndMismatches(
      kinds,
      { events, losses, reportedEnds },
      trajectories,
    ),
  );
  return found;
}

/** A mission-clock time in whole milliseconds, as the published files round it. */
function wholeMilliseconds(missionClockSeconds: number): number {
  return Math.round(missionClockSeconds * 1000);
}

/**
 * Every way the reported losses disagree with the vehicles and their
 * trajectories. A loss must name a listed vehicle that is not a payload
 * batch, once, at a finite time; the vehicle must have a trajectory, and it
 * must end at or before the reported time, judged in whole milliseconds as
 * the files write both. A trajectory that ran on would show the vehicle
 * carrying on along its plan after it was lost.
 */
function lossMismatches(
  kinds: ReadonlyMap<string, MissionVehicle["kind"]>,
  losses: readonly ReportedLoss[],
  trajectories: MissionTrajectories,
): string[] {
  const found: string[] = [];
  const ends = new Map(
    trajectories.trajectories.map((trajectory) => [
      trajectory.vehicleId,
      trajectorySpan(trajectory).endMissionClockSeconds,
    ]),
  );
  const lost = new Set<string>();
  for (const { vehicleId, missionClockSeconds } of losses) {
    const kind = kinds.get(vehicleId);
    const end = ends.get(vehicleId);
    if (kind === undefined || kind === "payload-batch") {
      found.push(
        `"${vehicleId}" is reported lost, and is no vehicle listed with a trajectory.`,
      );
    } else if (lost.has(vehicleId)) {
      found.push(`"${vehicleId}" is reported lost more than once.`);
    } else if (!Number.isFinite(missionClockSeconds)) {
      found.push(`"${vehicleId}" is reported lost at no time.`);
    } else if (end === undefined) {
      found.push(`"${vehicleId}" is reported lost, and has no trajectory.`);
    } else if (
      wholeMilliseconds(end) > wholeMilliseconds(missionClockSeconds)
    ) {
      found.push(
        `The trajectory of "${vehicleId}" runs on past its reported loss.`,
      );
    }
    lost.add(vehicleId);
  }
  return found;
}

/**
 * Every way the outcomes other than a loss disagree with the vehicles,
 * their trajectories and the events. Each must name a listed vehicle that
 * is not a payload batch and has a trajectory, and that has no other
 * outcome, since a vehicle's part ends once. One as planned must name an
 * event of its vehicle that a trajectory carries, which gives the moment
 * it is said from, and that the mission does not record as not flown as
 * planned: the two would contradict each other.
 */
function reportedEndMismatches(
  kinds: ReadonlyMap<string, MissionVehicle["kind"]>,
  {
    events,
    losses,
    reportedEnds,
  }: Pick<MissionToShow, "events" | "losses" | "reportedEnds">,
  trajectories: MissionTrajectories,
): string[] {
  const found: string[] = [];
  const withTrajectory = new Set(
    trajectories.trajectories.map(({ vehicleId }) => vehicleId),
  );
  const ended = new Set(losses.map(({ vehicleId }) => vehicleId));
  for (const end of reportedEnds) {
    const { vehicleId } = end;
    const kind = kinds.get(vehicleId);
    if (
      kind === undefined ||
      kind === "payload-batch" ||
      !withTrajectory.has(vehicleId)
    ) {
      found.push(
        `"${vehicleId}" has an outcome, and is no vehicle listed with a trajectory.`,
      );
    } else if (ended.has(vehicleId)) {
      found.push(`"${vehicleId}" has more than one outcome.`);
    } else if (end.kind === "as-planned") {
      const ofVehicle = (event: MissionEvent | DisplayedEvent) =>
        event.name === end.event && event.vehicleIds.includes(vehicleId);
      const listed = events.find(ofVehicle);
      if (!trajectories.events.some(ofVehicle) || listed === undefined) {
        found.push(
          `"${vehicleId}" is reported as planned at "${end.event}", which is no event of it that a trajectory carries.`,
        );
      } else if (listed.flownState !== undefined) {
        found.push(
          `"${vehicleId}" is reported as planned at "${end.event}", which is recorded as not flown as planned.`,
        );
      }
    }
    ended.add(vehicleId);
  }
  return found;
}

/**
 * The first second of the mission clock at which a reported time has
 * begun: the second its span starts in, or the next one where T-zero's
 * fraction of a second would put that second's start before the span. The
 * time is never shown on the mission clock (outcome-words.ts); it is
 * compared with the moment on show only, so that an outcome reported at a
 * time later than its plan is not said before that time, as a report from
 * the viewer's future. Undefined without a reported time or a T-zero.
 */
export function reportedFromSeconds(
  reportedTime: ReportedTime | undefined,
  tZeroMs: number | undefined,
): number | undefined {
  if (reportedTime === undefined || tZeroMs === undefined) return undefined;
  return Math.ceil((reportedTime.startMs - tZeroMs) / 1000);
}

/**
 * Takes a mission in: checks its trajectories once, with the flight-model
 * library's own check (the one the 3D view's drawing makes), and checks
 * that they join with the mission's vehicles, events and reported outcomes;
 * then gives each event its time, plans each vehicle's positions, with
 * its loss, and gives each outcome the moment it is said from.
 *
 * Trajectories that fail either check are refused whole, as the 3D view
 * refuses a mission whose trajectories are not well formed: no vehicle has
 * a position, nothing is drawn, and the events they time are not listed.
 * The reason goes to the console; the text view says what it means.
 */
export function takeInMission(mission: MissionToShow): TakenInMission {
  // Ids are data, so the index is a Map, never a plain object.
  const losses = new Map(mission.losses.map((loss) => [loss.vehicleId, loss]));
  const lossOf = (vehicleId: string) => losses.get(vehicleId);
  let refusal: Refusal | undefined;
  let positions = new Map<string, VehiclePositions>();
  try {
    assertWellFormed(mission.trajectories);
    const problems = mismatches(mission, mission.trajectories);
    if (problems.length > 0) {
      refusal = "mismatch";
      console.warn(
        `The trajectories of ${mission.id} do not join with its events and vehicles.`,
        problems,
      );
    } else {
      const fromEnd = endsGiven(mission.trajectories);
      positions = new Map(
        mission.trajectories.trajectories.map((trajectory) => [
          trajectory.vehicleId,
          planVehiclePositions(
            trajectory,
            lossOf(trajectory.vehicleId),
            fromEnd,
          ),
        ]),
      );
    }
  } catch (cause) {
    refusal = "malformed";
    positions = new Map();
    console.warn(`The trajectories of ${mission.id} could not be read.`, cause);
  }
  const trajectories = refusal === undefined ? mission.trajectories : undefined;

  // Each event's time, from the trajectories or from the mission's list.
  // When the trajectories are refused, an event they carry is left out,
  // whichever gives its time: either may be the one in error.
  const carriedTimes = new Map(
    mission.trajectories.events.map((event) => [
      eventKey(event),
      event.missionClockSeconds,
    ]),
  );
  const events: EventToShow[] = [];
  for (const event of mission.events) {
    const carried = carriedTimes.has(eventKey(event));
    const missionClockSeconds =
      refusal === undefined
        ? (event.missionClockSeconds ?? carriedTimes.get(eventKey(event)))
        : carried
          ? undefined
          : event.missionClockSeconds;
    if (missionClockSeconds !== undefined) {
      events.push({ ...event, missionClockSeconds });
    }
  }

  // Each outcome with the moment it is said from. None when the
  // trajectories are refused: an outcome is placed by its vehicle's
  // trajectory or by an event one carries.
  const outcomes: OutcomeToSay[] = [];
  if (refusal === undefined) {
    for (const loss of mission.losses) {
      outcomes.push({
        kind: "lost",
        vehicleId: loss.vehicleId,
        loss,
        fromSeconds: loss.missionClockSeconds,
      });
    }
    for (const end of mission.reportedEnds) {
      const { vehicleId, reportedBy, reportedTime } = end;
      // From the planned moment, or from the reported time where that is
      // later: a report is never said before the time it gives. But by the
      // end of the replay span at the latest, which the clock cannot pass,
      // so that no outcome the files carry goes unsaid. The planned moment
      // is never later than that end, which covers every event and point.
      const reported = reportedFromSeconds(reportedTime, mission.tZeroMs);
      const notBeforeReport = (plannedSeconds: number) =>
        reported === undefined
          ? plannedSeconds
          : Math.min(
              Math.max(plannedSeconds, reported),
              Math.max(plannedSeconds, mission.replaySpan.endSeconds),
            );
      if (end.kind === "as-planned") {
        const event = events.find(
          (one) => one.name === end.event && one.vehicleIds.includes(vehicleId),
        );
        if (event === undefined) continue;
        outcomes.push({
          kind: "as-planned",
          vehicleId,
          event,
          reportedBy,
          reportedTime,
          fromSeconds: notBeforeReport(event.missionClockSeconds),
        });
      } else {
        const span = positions.get(vehicleId)?.span;
        if (span === undefined) continue;
        outcomes.push({
          kind: "not-as-planned",
          vehicleId,
          reportedBy,
          reportedTime,
          fromSeconds: notBeforeReport(span.endMissionClockSeconds),
        });
      }
    }
  }
  const outcomeOf = new Map(
    outcomes.map((outcome) => [outcome.vehicleId, outcome]),
  );

  const withTrajectory = new Set(
    mission.trajectories.trajectories.map(({ vehicleId }) => vehicleId),
  );
  const vehicleNames = Object.fromEntries(
    mission.vehicles.map(({ id, name }) => [id, name]),
  );
  const shortNames = rowNames(mission.vehicles);
  const vehicles = mission.vehicles.map((vehicle): VehicleToShow => {
    const { id: vehicleId, name } = vehicle;
    const rowName = shortNames.get(vehicleId) ?? name;
    if (vehicle.kind === "payload-batch") {
      return {
        shown: "payload-batch",
        vehicleId,
        name,
        rowName,
        shownAt: events.find(
          (event) =>
            event.name === vehicle.shownAtEvent &&
            event.vehicleIds.includes(vehicleId),
        ),
      };
    }
    if (withTrajectory.has(vehicleId)) {
      return {
        shown: "trajectory",
        vehicleId,
        name,
        rowName,
        positions: positions.get(vehicleId),
        loss: lossOf(vehicleId),
        outcome: outcomeOf.get(vehicleId),
      };
    }
    const parting = partingFromCarrier(vehicle, mission.vehicles, events);
    return {
      shown: "no-trajectory",
      vehicleId,
      name,
      rowName,
      ...(parting === undefined
        ? {}
        : {
            ridesOn: {
              carrierName: vehicleNames[parting.carrierId] ?? parting.carrierId,
              carrierPositions: positions.get(parting.carrierId),
              until: parting.event,
            },
          }),
    };
  });

  return {
    mission,
    trajectories,
    refusal,
    vehicles,
    vehicleNames,
    events,
    outcomes,
  };
}

/**
 * Changes whenever the replay player must start again: for another mission,
 * a new replay span, a mission clock where there was none or none where
 * there was one, or the mission becoming Ended or ceasing to be, all of
 * which the player reads once. A T-zero that moves is not among them: the
 * player is given the new one (`moveTZero`), and the moment on show keeps
 * its place on the mission clock.
 */
export function missionKey({
  id,
  tZeroMs,
  replaySpan,
  lifecycle,
}: MissionToShow): string {
  return JSON.stringify([
    id,
    tZeroMs !== undefined,
    replaySpan.startSeconds,
    replaySpan.endSeconds,
    lifecycle === "Ended",
  ]);
}

/**
 * The mission to keep on show when a caller hands over `next`: the one
 * already on show if `next` equals it by value, so that a rebuilt but
 * equal value changes nothing below, and `next` otherwise.
 */
export function missionToKeep(
  onShow: MissionToShow | undefined,
  next: MissionToShow,
): MissionToShow {
  return onShow !== undefined && equalByValue(onShow, next) ? onShow : next;
}

/**
 * Whether two pieces of plain data are equal by value: the same numbers,
 * strings and booleans, in arrays and objects of the same shape. It returns
 * at once for the same object, so a route that keeps its parsed
 * trajectories costs nothing to compare.
 */
export function equalByValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => equalByValue(item, b[index]))
    );
  }
  const aKeys = Object.keys(a);
  const bRecord = b as Record<string, unknown>;
  const aRecord = a as Record<string, unknown>;
  return (
    aKeys.length === Object.keys(b).length &&
    aKeys.every(
      (key) =>
        Object.hasOwn(bRecord, key) && equalByValue(aRecord[key], bRecord[key]),
    )
  );
}

/** A vehicle's name for viewers: the mission's name for it, or its id. */
export function vehicleName(
  vehicleNames: Readonly<Record<string, string>>,
  vehicleId: string,
): string {
  return Object.hasOwn(vehicleNames, vehicleId)
    ? (vehicleNames[vehicleId] ?? vehicleId)
    : vehicleId;
}
