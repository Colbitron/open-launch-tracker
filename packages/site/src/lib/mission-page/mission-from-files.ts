/**
 * From a mission's published files to what the mission page shows, as
 * plain functions that
 * load nothing. The files are given as the flight-model library's readers
 * returned them, already checked against each other with the library's
 * `crossFileInconsistencies`.
 *
 * The replay span. A replay runs from the earliest moment the files place
 * anything at, to the latest: from the first event, or the first point of
 * a trajectory if that is earlier, to the last event or the last point of
 * a trajectory, whichever is later. Those are the limits of what the files
 * say. Before the first of them every vehicle stands at its starting point
 * with nothing listed, and after the last each is at rest or past the end
 * of its trajectory, so a wider span would run the mission clock over
 * nothing; a narrower one would hide something published. The whole of
 * that span of an Ended mission can be replayed, and of an Active one the
 * part already in the past (src/lib/replay/clock.ts). The span depends on
 * the files alone, never on the present, so reading the same files again
 * gives the same span and starts nothing again.
 *
 * Reported losses. A vehicle reported lost is stopped at the reported time
 * (docs/spec/live-mode.md, "Failure after liftoff"): `ShowMission` says from
 * then on that it was reported lost, by whom, at about what time, and that
 * the time and place are approximate, and shows no position for it. That
 * is true to the report only if the vehicle's trajectory ends there, as a
 * corrected one does, such as Starship Flight 15's booster's at T+397 s; a
 * trajectory that ran on would show the vehicle carrying on along its plan
 * until the loss, after the moment the report puts it at.
 *
 * The countdown (docs/spec/live-mode.md, "Timing sources, in order",
 * "Holds, scrubs and failures"). An Upcoming mission's status file says
 * where its countdown stands, and `MissionToShow` carries it (see
 * {@link countdownOf}): counting; in a hold, at the held value; scrubbed,
 * when a scrub is of the current attempt, or may be ({@link scrubsOf}); or
 * with live timing unavailable. A scrubbed attempt's T-zero is the one that
 * was canceled, so it is not handed on as the mission's: the mission then
 * has no mission clock, as one with no timing has none. A scrub of an
 * earlier attempt leaves the current one as it is, and is carried beside
 * it.
 *
 * What is refused. Some reports `ShowMission` cannot express, and leaving
 * one out would mislead: a lost vehicle whose trajectory ran on past the
 * loss would carry on along its plan after it. So no `MissionToShow` is
 * made, and the page is handed only the facts that stay true whatever they
 * are (see {@link SafeFacts}), when the status file carries:
 *
 * - a loss of a vehicle that has no trajectory, or whose trajectory ends
 *   after the reported time, in the whole milliseconds the files write;
 * - an outcome of a kind this build cannot interpret, or of one it has no
 *   words for: a kind the library comes to read after this page was
 *   written goes here too, and is never left out;
 * - a vehicle as planned or not as planned that has no trajectory, since
 *   the moment such an outcome is said from is its trajectory's to give.
 *
 * Other outcomes. A vehicle reported as planned or not as planned is
 * shown, with its report beside the plan (mission-to-show.ts,
 * `ReportedEnd`): nothing of its trajectory or its events changes.
 */
import { trajectorySpan } from "@open-launch-tracker/flight-model";
import type {
  LifecycleState,
  MissionDescription,
  MissionStatus,
  MissionTrajectories,
  TZeroPrecision,
  VehicleKind,
} from "@open-launch-tracker/flight-model";
import type {
  Countdown,
  MissionToShow,
  ReportedEnd,
  ReportedLoss,
  ReportedScrub,
} from "#lib/mission/mission-to-show.js";
import type { MissionClockSpan } from "#lib/replay/clock.js";

/** One mission's files, each as its reader returned it. */
export interface MissionFiles {
  readonly mission: MissionDescription;
  readonly status: MissionStatus;
  /**
   * The trajectory file the status file names; undefined while the status
   * file names none, before the mission's first is published.
   */
  readonly trajectories: MissionTrajectories | undefined;
}

/**
 * Why a mission's current state cannot be shown yet: what its status file
 * carries that `ShowMission` cannot express.
 */
export type NotYetShown =
  /**
   * A vehicle is reported lost whose trajectory runs on past the loss, or
   * that has none.
   */
  | "vehicle-lost"
  /**
   * An outcome is reported of a kind this build does not know or has no
   * words for, or one it cannot place for want of a trajectory.
   */
  | "outcome-not-understood";

/**
 * What is safe to show of a mission whose current state cannot be: the
 * facts of its files that a reported outcome leaves true. Its name, its launch site and its vehicles are the mission file's
 * and describe the mission, not how it is going. Its lifecycle state is
 * the status file's own word for where it stands. T-zero is given only
 * for a mission that has lifted off, where it is the moment of liftoff
 * and no longer moves.
 *
 * Left out, because each is what those reports change: the mission clock,
 * every position, the trajectories on the globe, and the events with
 * whether they have passed.
 */
export interface SafeFacts {
  readonly id: string;
  readonly name: string;
  readonly lifecycle: LifecycleState;
  readonly launchSiteName: string;
  /** Every vehicle, in the mission file's order, by name and kind. */
  readonly vehicles: readonly {
    readonly name: string;
    readonly kind: VehicleKind;
  }[];
  /**
   * The moment of liftoff, for a mission that has lifted off, with how
   * precisely it is known.
   */
  readonly liftoff:
    { readonly ms: number; readonly precision: TZeroPrecision } | undefined;
  /** Whether the mission has been reviewed, which the page notes where not. */
  readonly reviewed: boolean;
}

/** What the mission page shows of a mission's files. */
export type MissionFromFiles =
  | {
      readonly show: "mission";
      /** For `ShowMission`. */
      readonly mission: MissionToShow;
    }
  | {
      readonly show: "safe-facts";
      /** Each reason once, in the order above. */
      readonly notYetShown: readonly NotYetShown[];
      readonly facts: SafeFacts;
    };

/** No trajectories: what a mission has before its first trajectory file. */
const NO_TRAJECTORIES: MissionTrajectories = { events: [], trajectories: [] };

/**
 * The stretch of the mission clock the files cover, by the rule at the top
 * of this file. With nothing placed on the mission clock at all, it is the
 * single moment of T-zero.
 */
export function replaySpan(
  mission: MissionDescription,
  trajectories: MissionTrajectories | undefined,
): MissionClockSpan {
  let startSeconds = Infinity;
  let endSeconds = -Infinity;
  const cover = (seconds: number) => {
    startSeconds = Math.min(startSeconds, seconds);
    endSeconds = Math.max(endSeconds, seconds);
  };
  for (const event of mission.events) {
    if (event.missionClockSeconds !== undefined) {
      cover(event.missionClockSeconds);
    }
  }
  for (const event of trajectories?.events ?? []) {
    cover(event.missionClockSeconds);
  }
  for (const trajectory of trajectories?.trajectories ?? []) {
    const span = trajectorySpan(trajectory);
    cover(span.startMissionClockSeconds);
    cover(span.endMissionClockSeconds);
  }
  return startSeconds <= endSeconds
    ? { startSeconds, endSeconds }
    : { startSeconds: 0, endSeconds: 0 };
}

/** A mission-clock time in whole milliseconds, as the published files round it. */
function wholeMilliseconds(missionClockSeconds: number): number {
  return Math.round(missionClockSeconds * 1000);
}

/** The losses the status file reports, in the order reported. */
function reportedLosses(status: MissionStatus): ReportedLoss[] {
  return status.outcomes.flatMap((outcome) =>
    outcome.kind === "vehicle-lost"
      ? [
          {
            vehicleId: outcome.vehicleId,
            missionClockSeconds: outcome.missionClockSeconds,
            reportedBy: outcome.reportedBy,
          },
        ]
      : [],
  );
}

/**
 * The scrubs a status file reports: the one of the current attempt, if
 * there is one, and those of earlier attempts, in the order reported.
 * Which is the current attempt's is the project's choice:
 *
 * - With a T-zero, a scrub whose canceled T-zero is the file's is the
 *   current attempt's (docs/published-files.md, "The status file"); where several
 *   are, the last reported. The two are compared at T-zero's precision
 *   ({@link sameAttempt}): a scrub read from SpaceX's countdown names the
 *   canceled T-zero to the second, while Launch Library 2 may still give
 *   that attempt's time, to the minute. With none, a scrub that names no canceled
 *   T-zero is taken as the current attempt's, since it may be, when it is
 *   the last scrub reported: the library refuses a hold beside one for
 *   that reason. One reported before another scrub was reported before
 *   that other attempt was scrubbed, and so is of an attempt before the
 *   current one.
 * - With no T-zero, the scrub whose canceled T-zero is the latest any
 *   scrub names is the current attempt's: no later attempt is named, and
 *   that one has no new T-zero yet. It is how SpaceX's countdown file
 *   reports a scrub when it clears its T-zero, read by the countdown
 *   interpreter (packages/convex/src/live-timing/), with no other source
 *   to give a T-zero. A scrub that names none is then of an earlier
 *   attempt, whichever it was.
 *
 * Every other scrub is of an earlier attempt.
 */
export function scrubsOf(status: MissionStatus): {
  readonly current: ReportedScrub | undefined;
  readonly earlier: readonly ReportedScrub[];
} {
  const scrubs = status.outcomes.flatMap((outcome): ReportedScrub[] =>
    outcome.kind === "scrub"
      ? [
          {
            reportedBy: outcome.reportedBy,
            canceledTZeroMs: outcome.canceledTZeroMs,
          },
        ]
      : [],
  );
  const current = currentScrub(scrubs, status);
  return { current, earlier: scrubs.filter((scrub) => scrub !== current) };
}

/** How long a span each precision of T-zero names, in milliseconds. */
const PRECISION_MS: Readonly<Record<TZeroPrecision, number>> = {
  second: 1000,
  minute: 60_000,
};

/**
 * Whether a scrub's canceled T-zero is the attempt of the file's T-zero:
 * both fall in the same second, or minute, as T-zero is known to. A
 * T-zero known to the minute keeps Launch Library 2's seconds, so the
 * two are each taken to the start of their span.
 */
export function sameAttempt(
  canceledTZeroMs: number,
  tZeroMs: number,
  precision: TZeroPrecision,
): boolean {
  const span = PRECISION_MS[precision];
  return Math.floor(canceledTZeroMs / span) === Math.floor(tZeroMs / span);
}

/** The scrub of the current attempt among `scrubs`, by the rule above. */
function currentScrub(
  scrubs: readonly ReportedScrub[],
  { tZeroMs, tZeroPrecision }: MissionStatus,
): ReportedScrub | undefined {
  if (tZeroMs === undefined || tZeroPrecision === undefined) {
    const latest = Math.max(
      ...scrubs.flatMap(({ canceledTZeroMs }) =>
        canceledTZeroMs === undefined ? [] : [canceledTZeroMs],
      ),
    );
    return scrubs.findLast(({ canceledTZeroMs }) => canceledTZeroMs === latest);
  }
  const last = scrubs.at(-1);
  return (
    scrubs.findLast(
      ({ canceledTZeroMs }) =>
        canceledTZeroMs !== undefined &&
        sameAttempt(canceledTZeroMs, tZeroMs, tZeroPrecision),
    ) ?? (last?.canceledTZeroMs === undefined ? last : undefined)
  );
}

/**
 * The vehicles the status file reports as planned or not as planned, in
 * the order reported.
 */
function reportedEnds(status: MissionStatus): ReportedEnd[] {
  return status.outcomes.flatMap((outcome): ReportedEnd[] => {
    if (outcome.kind === "vehicle-as-planned") {
      return [
        {
          kind: "as-planned",
          vehicleId: outcome.vehicleId,
          event: outcome.event,
          reportedBy: outcome.reportedBy,
          reportedTime: outcome.reportedTime,
        },
      ];
    }
    if (outcome.kind === "vehicle-not-as-planned") {
      return [
        {
          kind: "not-as-planned",
          vehicleId: outcome.vehicleId,
          reportedBy: outcome.reportedBy,
          reportedTime: outcome.reportedTime,
        },
      ];
    }
    return [];
  });
}

/**
 * The reason for an outcome of a kind that `notYetShown` has no case for.
 * It takes what cannot be: every kind the library reads has a case there,
 * so a call with an outcome stops compiling when the library comes to
 * read one more, until that kind has a case, and words, of its own.
 * Should one reach here all the same, from a library newer than this
 * page, the page says that an outcome is reported that it cannot describe.
 * It never leaves one out.
 */
function noWordsFor(outcome: never): NotYetShown {
  console.warn("An outcome is of a kind this page has no words for.", outcome);
  return "outcome-not-understood";
}

/**
 * What the status file carries that cannot be shown yet, each once, by
 * the rule at the top of this file.
 */
function notYetShown(
  status: MissionStatus,
  trajectories: MissionTrajectories | undefined,
): NotYetShown[] {
  // Ids are data, so the index is a Map, never a plain object.
  const ends = new Map(
    (trajectories?.trajectories ?? []).map((trajectory) => [
      trajectory.vehicleId,
      trajectorySpan(trajectory).endMissionClockSeconds,
    ]),
  );
  const reasons = new Set<NotYetShown>();
  for (const outcome of status.outcomes) {
    switch (outcome.kind) {
      // Shown, with the countdown it concerns (`scrubsOf`).
      case "scrub":
        break;
      case "vehicle-lost": {
        const end = ends.get(outcome.vehicleId);
        if (
          end === undefined ||
          wholeMilliseconds(end) >
            wholeMilliseconds(outcome.missionClockSeconds)
        ) {
          reasons.add("vehicle-lost");
        }
        break;
      }
      case "vehicle-as-planned":
      case "vehicle-not-as-planned":
        // Said from a moment its vehicle's trajectory gives.
        if (!ends.has(outcome.vehicleId)) {
          reasons.add("outcome-not-understood");
        }
        break;
      case "uninterpreted":
        reasons.add("outcome-not-understood");
        break;
      default:
        reasons.add(noWordsFor(outcome));
    }
  }
  const order: readonly NotYetShown[] = [
    "vehicle-lost",
    "outcome-not-understood",
  ];
  return order.filter((reason) => reasons.has(reason));
}

/**
 * Makes what the mission page shows from a mission's files.
 *
 * With nothing to refuse, it is a `MissionToShow`, each field copied from
 * the file that states it: the identity, name, vehicles, events, event
 * times and the generated-from-history mark from the mission file; the
 * lifecycle state, T-zero, where the countdown stands and the reported
 * outcomes from the status file;
 * the trajectories from the trajectory file; and the replay span from what
 * all three cover.
 *
 * Before a mission's first trajectory file there are no trajectories, and
 * an event that takes its time from one cannot be placed. Those events are
 * left out, and the page says so (see `missionNotes`), so that the events
 * with a time of their own are still listed.
 */
export function missionFromFiles(files: MissionFiles): MissionFromFiles {
  const { mission, status, trajectories } = files;
  const refused = notYetShown(status, trajectories);
  const clock = lifecycleAndTZero(status);
  if (refused.length > 0 || clock === undefined) {
    return {
      show: "safe-facts",
      notYetShown: refused,
      facts: {
        id: mission.missionId,
        name: mission.name,
        lifecycle: status.lifecycleState,
        launchSiteName: mission.launchSite.name,
        vehicles: mission.vehicles.map(({ name, kind }) => ({ name, kind })),
        liftoff:
          status.lifecycleState === "Upcoming" ||
          status.tZeroMs === undefined ||
          status.tZeroPrecision === undefined
            ? undefined
            : { ms: status.tZeroMs, precision: status.tZeroPrecision },
        reviewed: mission.reviewed,
      },
    };
  }
  return {
    show: "mission",
    mission: {
      id: mission.missionId,
      name: mission.name,
      ...clock,
      trajectories: trajectories ?? NO_TRAJECTORIES,
      vehicles: mission.vehicles,
      events:
        trajectories === undefined
          ? mission.events.filter(
              (event) => event.missionClockSeconds !== undefined,
            )
          : mission.events,
      eventTimes: mission.eventTimes,
      reviewed: mission.reviewed,
      ...(mission.launchDirectionKnownOnlyAs === undefined
        ? {}
        : { launchDirectionKnownOnlyAs: mission.launchDirectionKnownOnlyAs }),
      ...(mission.launchDirectionEstimatedAs === undefined
        ? {}
        : { launchDirectionEstimatedAs: mission.launchDirectionEstimatedAs }),
      ...(mission.drawnOnlyToStaging === true
        ? { drawnOnlyToStaging: true as const }
        : {}),
      ...(mission.reportedNotSuccessful === undefined
        ? {}
        : { reportedNotSuccessful: mission.reportedNotSuccessful }),
      ...(mission.orbitTakenFrom === undefined
        ? {}
        : { orbitTakenFrom: mission.orbitTakenFrom }),
      ...(mission.orbitFromMeasurement === undefined
        ? {}
        : { orbitFromMeasurement: mission.orbitFromMeasurement }),
      ...(mission.viewCenters === undefined
        ? {}
        : { viewCenters: mission.viewCenters }),
      replaySpan: replaySpan(mission, trajectories),
      losses: reportedLosses(status),
      reportedEnds: reportedEnds(status),
      earlierScrubs: scrubsOf(status).earlier,
    },
  };
}

/**
 * A mission's lifecycle state with its T-zero and where its countdown
 * stands, as `MissionToShow` ties them.
 */
type LifecycleAndTZero = TiedIn<MissionToShow>;
type TiedIn<Mission> = Mission extends MissionToShow
  ? Pick<Mission, "lifecycle" | "tZeroMs" | "tZeroPrecision" | "countdown">
  : never;

/**
 * Where an Upcoming mission's countdown stands, by the status file
 * (docs/spec/live-mode.md, "Timing sources, in order", "Holds, scrubs and
 * failures"), judged in this order:
 *
 * - a scrub of the current attempt, or one that may be of it
 *   ({@link scrubsOf}): scrubbed. No countdown is running, whatever the
 *   file's T-zero says, which is the one that was canceled; with no T-zero,
 *   the scrub says why there is none;
 * - no T-zero: live timing is unavailable. The reader gives an Upcoming
 *   mission a T-zero with every timing source but `none`;
 * - a hold: holding at its held value. The reader refuses one beside a
 *   scrub of the current attempt;
 * - otherwise counting.
 */
export function countdownOf(status: MissionStatus): Countdown {
  if (status.lifecycleState !== "Upcoming") return COUNTING;
  const { current } = scrubsOf(status);
  if (current !== undefined) return { state: "scrubbed", scrub: current };
  if (status.tZeroMs === undefined) return { state: "timing-unavailable" };
  return status.hold === undefined
    ? COUNTING
    : { state: "holding", heldAtSeconds: status.hold.missionClockSeconds };
}

const COUNTING = { state: "counting" } as const;

/**
 * The lifecycle state, T-zero and countdown. An Upcoming mission has a
 * T-zero to show only while its countdown counts or holds: with live
 * timing unavailable there is none, and a scrubbed attempt's is the one
 * that was canceled, so neither is handed on, and the mission has no
 * mission clock. The status file's reader gives every mission that has
 * lifted off a T-zero; one without it has no mission clock to show
 * anything against, so undefined is returned and the mission is shown as
 * one whose state cannot be.
 */
function lifecycleAndTZero(
  status: MissionStatus,
): LifecycleAndTZero | undefined {
  const { tZeroMs, tZeroPrecision } = status;
  const countdown = countdownOf(status);
  if (
    countdown.state === "timing-unavailable" ||
    countdown.state === "scrubbed"
  ) {
    return {
      lifecycle: "Upcoming",
      tZeroMs: undefined,
      tZeroPrecision: undefined,
      countdown,
    };
  }
  // The reader gives the precision exactly when it gives T-zero.
  if (tZeroMs === undefined || tZeroPrecision === undefined) return undefined;
  return status.lifecycleState === "Upcoming"
    ? { lifecycle: "Upcoming", tZeroMs, tZeroPrecision, countdown }
    : {
        lifecycle: status.lifecycleState,
        tZeroMs,
        tZeroPrecision,
        countdown: COUNTING,
      };
}
