// What the text view says, decided without a component: which events have
// passed, what is said of a vehicle at a mission-clock time, and which
// position labels a mission's trajectories carry. TextView.svelte puts the
// answers into words from the message file.
import type {
  FlownState,
  MissionTrajectories,
  PositionLabel,
} from "@open-launch-tracker/flight-model";
import { equalByValue } from "#lib/mission/mission-to-show.js";
import type {
  EventToShow,
  MissionToShow,
  OutcomeToSay,
  ReportedLoss,
} from "#lib/mission/mission-to-show.js";
import { vehiclePositionAt } from "#lib/mission/vehicle-position.js";
import type { VehiclePositions } from "#lib/mission/vehicle-position.js";

/**
 * Whether an event has passed. One the moment on show has reached is
 * "passed" only if the live moment has reached it too: in a preview, an
 * event between the live moment and the moment on show is "ahead-of-live",
 * since it has not happened, however far ahead the viewer has looked. An
 * event known not to have been flown as planned is never passed or ahead:
 * it is "not-flown" or "flown-differently", as the mission file records it,
 * at every moment, so the text view cannot show it as something that
 * happened as planned.
 */
export type EventStatus = "passed" | "ahead-of-live" | "ahead" | FlownState;

/**
 * Whether the clock on show has reached an event's second: an event has
 * passed once the mission clock reads the second it falls in, as the clock
 * shows whole seconds, rounded down (mission-clock-parts.ts). So the text
 * view never calls an event ahead while the clock beside it reads its
 * time.
 */
export function reachedSecondOf(
  eventSeconds: number,
  missionClockSeconds: number,
): boolean {
  return Math.floor(missionClockSeconds) >= Math.floor(eventSeconds);
}

/**
 * An event's status at a mission-clock time; undefined when there is no
 * time to judge it by, as before the clock starts or while T-zero is not
 * known, unless the event was not flown as planned, which holds at any
 * time. An event has passed from its own second on, as the mission clock
 * shows it.
 *
 * `liveSeconds` is the live moment on the mission clock, for a mission that
 * can be viewed live, and undefined for one that cannot, all of which is in
 * the past. No event later than the live moment has passed, whatever the
 * moment on show: in a preview, those the moment on show has reached are
 * "ahead-of-live".
 */
export function eventStatus(
  event: EventToShow,
  missionClockSeconds: number | undefined,
  liveSeconds?: number,
): EventStatus | undefined {
  if (event.flownState !== undefined) return event.flownState;
  if (missionClockSeconds === undefined) return undefined;
  if (!reachedSecondOf(event.missionClockSeconds, missionClockSeconds)) {
    return "ahead";
  }
  return liveSeconds === undefined ||
    reachedSecondOf(event.missionClockSeconds, liveSeconds)
    ? "passed"
    : "ahead-of-live";
}

/**
 * Whether a moment on the mission clock is shown in preview: it is later
 * than the live moment, so nothing shown for it has happened.
 */
export function inPreview(
  missionClockSeconds: number | undefined,
  liveSeconds: number | undefined,
): boolean {
  return (
    missionClockSeconds !== undefined &&
    liveSeconds !== undefined &&
    missionClockSeconds > liveSeconds
  );
}

/**
 * Whether a vehicle's outcome is said at a moment on show: only at one
 * that is not before the outcome, since an outcome is a fact about the
 * past and said any sooner would read as foreknowledge. A loss is said
 * from its reported time on, as the vehicle's position ends there
 * (vehicle-position.ts). One as planned is said from the second of its
 * end's planned event on, with the event's own status, and one not as
 * planned from the second its trajectory ends in; either, where the source
 * gives a time later than that, from the second the time begins in
 * (`fromSeconds`, set in mission-to-show.ts).
 *
 * The moment on show alone decides, in every way of viewing. An outcome is
 * published only once it is reported to have happened, so one the files
 * carry lies in the past of the present: at live it is said once it is
 * published, and at a preview's moment, which is later than live, it is
 * said as the report it is, never as part of the plan.
 */
export function outcomeSaidAt(
  outcome: OutcomeToSay,
  missionClockSeconds: number | undefined,
): boolean {
  if (
    missionClockSeconds === undefined ||
    !Number.isFinite(missionClockSeconds)
  ) {
    return false;
  }
  return outcome.kind === "lost"
    ? missionClockSeconds >= outcome.fromSeconds
    : reachedSecondOf(outcome.fromSeconds, missionClockSeconds);
}

/**
 * The rows of the list of events that are marked at one moment on show,
 * each as its place in the list ({@link eventsInOrder}).
 */
export interface EventMarks {
  /**
   * The current event: the last one flown as planned that the moment on
   * show has reached. It is how far the mission has come, or, in a
   * preview, how far the plan has.
   */
  readonly current: number | undefined;
  /**
   * How far the plan had come: the last event not flown as planned whose
   * planned second the moment on show has reached, if it comes after the
   * current event. It is a mark of its own, since such an event is never
   * the current one.
   */
  readonly planReached: number | undefined;
  /**
   * Whether the planned time of the event at `planReached` is later than
   * the live moment, as it can be only in a preview.
   */
  readonly planReachedAheadOfLive: boolean;
  /**
   * The next event: the first one the moment on show has not reached. The
   * list keeps it in view (events-following.ts).
   */
  readonly next: number | undefined;
}

/**
 * Which rows are marked at a mission-clock time, for events in the order
 * they are listed; none before the clock starts.
 *
 * The moment on show alone places the marks, so they are the same however
 * it was come to: the clock running at any speed, a drag, a jump, forwards
 * or backwards. An event is reached from its own second on
 * ({@link reachedSecondOf}), as its status is.
 *
 * Only one row has the plan's mark: the last one reached. When several
 * events not flown as planned are reached at once, as by a jump or at a
 * high speed, it is the latest of them, as the current event is the latest
 * flown as planned; the earlier ones are not marked, since the mark says
 * how far the plan had come, not which events it held. It goes when the
 * current event's mark moves on past it, and leaves no trail: an event
 * flown as planned that is reached after it becomes the current one, and
 * no event before the current one has the plan's mark.
 */
export function eventMarksAt(
  events: readonly EventToShow[],
  missionClockSeconds: number | undefined,
  liveSeconds?: number,
): EventMarks {
  let current: number | undefined;
  let planReached: number | undefined;
  let next: number | undefined;
  if (missionClockSeconds !== undefined) {
    events.forEach((event, index) => {
      if (!reachedSecondOf(event.missionClockSeconds, missionClockSeconds)) {
        next ??= index;
      } else if (event.flownState === undefined) {
        current = index;
        planReached = undefined;
      } else {
        planReached = index;
      }
    });
  }
  const planned = planReached === undefined ? undefined : events[planReached];
  return {
    current,
    planReached,
    planReachedAheadOfLive:
      planned !== undefined &&
      liveSeconds !== undefined &&
      !reachedSecondOf(planned.missionClockSeconds, liveSeconds),
    next,
  };
}

/** A mission's events in the order they are listed: by time, then as given. */
export function eventsInOrder(
  events: readonly EventToShow[],
): readonly EventToShow[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort(
      (a, b) =>
        a.event.missionClockSeconds - b.event.missionClockSeconds ||
        a.index - b.index,
    )
    .map(({ event }) => event);
}

/**
 * Beyond this distance from Earth's center a Tracked position in the
 * inertial frame is measured from Earth's center (`VehicleStatus`): its
 * distance and speed are Earth-centered, the reference named, with the
 * distance from L2 and the trip percent beside them. Orion gets the same
 * rule.
 */
export const EARTH_CENTERED_FROM_M = 4e7;

/**
 * What the text view says of one vehicle at one moment.
 *
 * - "at-start": its trajectory has not started; it stands at its first
 *   point, so it has no phase and no speed.
 * - "flying": inside its trajectory's span, with the phase in force.
 * - "at-rest": past the end of its trajectory, which is at rest on the
 *   ground, where it stays.
 * - "before-start": before the start of a trajectory that starts away
 *   from the ground, as a followed payload's starts after its deployment;
 *   no position is shown.
 * - "past-end": past the end of a trajectory that ends anywhere else; no
 *   position is shown.
 * - "lost": from the time the vehicle was reported lost; no position is
 *   shown, and the text view says who reported it, at about what time, and
 *   that the time and the place are approximate.
 * - "unknown": there is no mission-clock time yet, or the mission's
 *   trajectories were refused.
 *
 * "at-rest" and "past-end" carry `endAheadOfLive` when the end of the
 * trajectory is not behind the live moment: only in a preview, where the
 * plan has the vehicle at or past an end it has not reached. Said plainly,
 * that would read as a landing or a re-entry that happened, so it must be
 * said as the plan's. A vehicle already at or past its end at the live
 * moment has none: that is as true of the present as of the moment on
 * show.
 *
 * Altitude is above the WGS 84 ellipsoid and speed is relative to the
 * ground, both as the flight-model library's sample gives them, but for a
 * Tracked position in a phase given in the inertial frame more than
 * 40,000 km from Earth's center (`EARTH_CENTERED_FROM_M`), as Roman's out
 * in space and Orion's on its way to the Moon, which is measured from
 * Earth's center: `measuredFrom` is then "earth-center", the distance is
 * from Earth's center, and the speed is the sample's inertial speed,
 * relative to Earth's center and not to the turning ground. A million
 * kilometers out the ground's turning is not the vehicle's motion: Roman's
 * speed relative to the ground there is over a hundred times its own.
 * Nearer, Roman and Orion keep altitude and ground speed, as every other
 * vehicle does; at 40,000 km the numbers shown jump, and the names of the
 * readings say why.
 */
export type VehicleStatus =
  | {
      readonly state: "at-start" | "flying" | "at-rest";
      /** The name of the phase in force, as the mission gives it; only while flying. */
      readonly phaseName: string | undefined;
      readonly label: PositionLabel;
      readonly altitudeM: number;
      /** The distance from Earth's center. */
      readonly fromEarthCenterM: number;
      readonly speedMPerS: number;
      /** What the speed is measured against, and where the distance is from. */
      readonly measuredFrom: "ground" | "earth-center";
      /** Set only at rest, when the end of the trajectory is ahead of live. */
      readonly endAheadOfLive?: true;
      /** Set only at rest, on a droneship, as its trajectory's end says. */
      readonly onDroneship?: true;
      /**
       * On a droneship, how far from where it is shown it may be, in
       * meters, as its trajectory's end publishes it (`uncertaintyRadiusM`),
       * where it does.
       */
      readonly withinM?: number;
    }
  | { readonly state: "before-start" }
  | {
      readonly state: "past-end";
      /** Set when the end of the trajectory is ahead of live. */
      readonly endAheadOfLive?: true;
    }
  | { readonly state: "lost"; readonly loss: ReportedLoss }
  | { readonly state: "unknown" };

/** How far from where it is shown a vehicle on a droneship may be, where its trajectory's end says. */
function droneshipWithin(positions: VehiclePositions): {
  readonly withinM?: number;
} {
  const end = positions.trajectory.end;
  return end?.kind === "droneship" && end.uncertaintyRadiusM !== undefined
    ? { withinM: end.uncertaintyRadiusM }
    : {};
}

/**
 * What to say of a vehicle at a mission-clock time. `positions` is
 * undefined when the mission's trajectories were refused. `liveSeconds` is
 * the live moment on the mission clock, as for {@link eventStatus}: an end
 * the live moment has not passed is ahead of live.
 */
export function vehicleStatusAt(
  positions: VehiclePositions | undefined,
  missionClockSeconds: number | undefined,
  liveSeconds?: number,
): VehicleStatus {
  if (
    positions === undefined ||
    missionClockSeconds === undefined ||
    !Number.isFinite(missionClockSeconds)
  ) {
    return { state: "unknown" };
  }
  const position = vehiclePositionAt(positions, missionClockSeconds);
  // At the live moment a vehicle whose end is not behind it is still on
  // its trajectory: at its very end, it is flying.
  const endAheadOfLive =
    liveSeconds !== undefined &&
    positions.span.endMissionClockSeconds >= liveSeconds
      ? ({ endAheadOfLive: true } as const)
      : {};
  if (position.state === "past-end") {
    return { state: "past-end", ...endAheadOfLive };
  }
  if (position.state === "lost") return { state: "lost", loss: position.loss };
  if (position.state === "before-start") return { state: "before-start" };
  const { state, sample } = position;
  const flying = state === "flying";
  const fromEarthCenterM = Math.hypot(...sample.earthFixed.positionM);
  const fromCenter =
    sample.label.kind === "Tracked" &&
    sample.phase.frame === "earth-centered-inertial" &&
    fromEarthCenterM > EARTH_CENTERED_FROM_M;
  return {
    state,
    phaseName: flying ? sample.phase.name : undefined,
    label: sample.label,
    altitudeM: sample.altitudeM,
    fromEarthCenterM,
    // Outside its trajectory's span a vehicle stands still.
    speedMPerS: !flying
      ? 0
      : fromCenter
        ? sample.inertialSpeedMPerS
        : sample.groundRelativeSpeedMPerS,
    measuredFrom: fromCenter ? "earth-center" : "ground",
    ...(state === "at-rest" ? endAheadOfLive : {}),
    ...(state === "at-rest" && positions.onDroneship
      ? { onDroneship: true as const, ...droneshipWithin(positions) }
      : {}),
  };
}

/**
 * What a preview shows, by how the positions it adds are known, leaving
 * out a vehicle at rest at an end it reached before live: "plan" where
 * every one is Predicted, or none is on show; "projection" where
 * every one is Tracked, projected forward from the last measurement, as
 * Roman's is past its last; "both" otherwise. The words that say a
 * preview shows the plan say the projection instead where that is what
 * is shown, since Tracked says how a position is known and calling it the
 * plan would contradict that (GLOSSARY.md, "Preview").
 */
export type PreviewShows = "plan" | "projection" | "both";

export function previewShows(
  statuses: readonly (VehicleStatus | undefined)[],
): PreviewShows {
  let tracked = false;
  let predicted = false;
  for (const status of statuses) {
    // A vehicle at rest at an end it reached before live, as a booster on
    // its landing zone, is where it is now: nothing the preview adds.
    const added =
      status?.state === "at-start" ||
      status?.state === "flying" ||
      (status?.state === "at-rest" && status.endAheadOfLive === true);
    if (!added) continue;
    if (status.label.kind === "Tracked") tracked = true;
    else predicted = true;
  }
  return tracked ? (predicted ? "both" : "projection") : "plan";
}

/**
 * A moment on the mission clock before every trajectory of a mission
 * starts, in seconds: a second before its replay span, which covers every
 * point of every trajectory. A mission with no mission clock has not
 * lifted off, so its vehicles are where their trajectories start, and both
 * the text view and the globe ask for them there: each then stands at its
 * first point ("at-start"), with no phase and no speed. It is a place to
 * ask at, never a time shown: no clock counts from it.
 */
export function beforeEveryTrajectory({
  replaySpan,
}: Pick<MissionToShow, "replaySpan">): number {
  return replaySpan.startSeconds - 1;
}

/**
 * Whose numbers a vehicle's readings are, which names them. Live and in a
 * replay they are what the mission's data says of the moment on show
 * ("as-known"). In a preview they are the plan's ("planned"), except for a
 * Tracked position, which is projected forward from its last measurement
 * ("projected"): Tracked says how it is known, and calling its numbers
 * the plan's would contradict that.
 */
export type ReadingsKind = "as-known" | "planned" | "projected";

export function readingsKind(
  preview: boolean,
  label: Pick<PositionLabel, "kind">,
): ReadingsKind {
  if (!preview) return "as-known";
  return label.kind === "Tracked" ? "projected" : "planned";
}

/**
 * Whether two statuses read the same apart from their numbers: the same
 * state and phase, and a position known in the same way, and an end that
 * is ahead of live or not. A change here is worth announcing; a change of
 * altitude or speed is not.
 */
export function sameStanding(a: VehicleStatus, b: VehicleStatus): boolean {
  if (a.state === "unknown") return b.state === "unknown";
  if (a.state === "before-start") return b.state === "before-start";
  if (a.state === "past-end") {
    return b.state === "past-end" && a.endAheadOfLive === b.endAheadOfLive;
  }
  if (a.state === "lost" || b.state === "lost") {
    // The same loss: the same time, reported by the same source.
    return (
      a.state === "lost" &&
      b.state === "lost" &&
      a.loss.missionClockSeconds === b.loss.missionClockSeconds &&
      equalByValue(a.loss.reportedBy, b.loss.reportedBy)
    );
  }
  if (
    b.state === "past-end" ||
    b.state === "unknown" ||
    b.state === "before-start"
  ) {
    return false;
  }
  return (
    a.state === b.state &&
    a.phaseName === b.phaseName &&
    a.label.kind === b.label.kind &&
    a.label.approximate === b.label.approximate &&
    a.endAheadOfLive === b.endAheadOfLive
  );
}

/** Which kinds of position label a mission's trajectories carry. */
export interface LabelsInUse {
  readonly predicted: boolean;
  readonly tracked: boolean;
  readonly approximate: boolean;
  /**
   * Whether the globe draws some trajectory only in part, so that its line
   * fades out where the trajectory goes on: for the key, from whoever
   * knows how the globe draws (`someLineFades`). `labelsInUse` does not
   * say.
   */
  readonly fadingLines?: boolean | undefined;
}

/**
 * The labels found among a mission's points, for the standing note that a
 * Predicted trajectory carries and for the key to the marks. It reads every
 * point, so call it once for a mission.
 */
export function labelsInUse({
  trajectories,
}: MissionTrajectories): LabelsInUse {
  let [predicted, tracked, approximate] = [false, false, false];
  for (const { phases } of trajectories) {
    for (const { points } of phases) {
      for (const { label } of points) {
        if (label.kind === "Predicted") predicted = true;
        else tracked = true;
        if (label.approximate) approximate = true;
      }
    }
  }
  return { predicted, tracked, approximate };
}
