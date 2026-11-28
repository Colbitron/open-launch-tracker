// Hand-made status files for the states live mode shows before liftoff
// (docs/spec/live-mode.md, "Timing sources, in order", "Holds, scrubs and
// failures"): an Upcoming mission counting down, in a hold, scrubbed with
// its T-zero still in the file and with none, counting again toward a new
// T-zero, on scheduled timing, and with live timing unavailable. Nothing publishes such states yet, so the mission
// page is built and judged against these.
//
// Each is made from the status before it, as a publisher would make it, so
// that a walk through them shows the change from each to the next: a hold
// stops the clock where it stood, the countdown that resumes carries on
// from the held value with a new T-zero, and a scrub stays on record while
// the mission is Upcoming. They are plain `MissionStatus` values, written
// to text only by the flight-model library's own writer, which refuses
// what the format does not allow (its README, "The status file", "Rules").
//
// Used by the tests of what the page derives from each, and by the
// development aid that serves them from the dev server
// (dev-live-states.ts). No page imports this, so none of it is in a build.
import type {
  MissionStatus,
  OutcomeReporter,
  ReportedOutcome,
  SourceId,
} from "@open-launch-tracker/flight-model";
import { SOURCE_CADENCES } from "../source-state.js";

/**
 * Who a scrub read from SpaceX's countdown file is reported by, as the
 * countdown interpreter writes it (packages/convex/src/live-timing/
 * interpret-timing.ts, `COUNTDOWN_SCRUB_REPORTER`): another source, since
 * the library knows no reporter for the countdown file.
 */
export const COUNTDOWN_REPORTER: OutcomeReporter = {
  otherSource: "spacex-countdown",
};

/**
 * The states, each made from whichever status comes before it.
 *
 * - `counting`: SpaceX's countdown, to the second. After a hold it resumes
 *   from the held value with a new T-zero; after a scrub, or with no
 *   T-zero, it is a new attempt's, and any scrub stays on record as an
 *   earlier attempt's.
 * - `holding`: the mission clock stopped where it stood, T-zero still the
 *   one planned when it stopped.
 * - `scrubbed`: a scrub of the current T-zero, read from the countdown
 *   file, with no new T-zero yet and the canceled one still in the file.
 * - `scrubbed-no-t-zero`: the same scrub, as the countdown interpreter
 *   gives it when the countdown file clears its T-zero and no other source
 *   gives one: no timing source, and so no T-zero, with the scrub of the
 *   T-zero that was cleared.
 * - `scheduled`: Launch Library 2's scheduled time, to the minute.
 * - `timing-unavailable`: no timing source, and so no T-zero.
 */
export const LIVE_STATES = [
  "counting",
  "holding",
  "scrubbed",
  "scrubbed-no-t-zero",
  "scheduled",
  "timing-unavailable",
] as const;

export type LiveState = (typeof LIVE_STATES)[number];

/**
 * The walk the mission page is judged by: from live timing unavailable to
 * a countdown, and on through holds and scrubs to scheduled timing. Live
 * timing unavailable comes first, before any scrub is on record: after
 * one, a status with no T-zero reads as that scrub's attempt, which is the
 * latest it names (mission-from-files.ts, `scrubsOf`).
 */
export const LIVE_STATE_WALK: readonly LiveState[] = [
  "timing-unavailable",
  "counting",
  "holding",
  "counting",
  "holding",
  "scrubbed",
  "counting",
  "scrubbed-no-t-zero",
  "scheduled",
];

/** How long before T-zero a new countdown starts, in milliseconds. */
export const NEW_COUNTDOWN_MS = 630_000;

/** The scrubs a status carries, in the order reported. */
function scrubsOf(status: MissionStatus): ReportedOutcome[] {
  return status.outcomes.filter((outcome) => outcome.kind === "scrub");
}

/** What every Upcoming status of the walk keeps of the one before it. */
function kept(
  before: MissionStatus,
): Pick<
  MissionStatus,
  "missionFileRevision" | "trajectoryFile" | "sourcesLastAnsweredMs"
> {
  return {
    missionFileRevision: before.missionFileRevision,
    ...(before.trajectoryFile === undefined
      ? {}
      : { trajectoryFile: before.trajectoryFile }),
    sourcesLastAnsweredMs: {},
  };
}

/**
 * Whether the status's own T-zero is one a countdown can still be counting
 * to: it has one, and no scrub of it, or perhaps of it, is on record.
 */
function attemptStands(status: MissionStatus): boolean {
  return (
    status.tZeroMs !== undefined &&
    !scrubsOf(status).some(
      (scrub) =>
        scrub.kind === "scrub" &&
        (scrub.canceledTZeroMs === undefined ||
          scrub.canceledTZeroMs === status.tZeroMs),
    )
  );
}

/**
 * The status a publisher would write at `nowMs` for a mission that comes
 * to `state` from the status `before`, which gives the mission file's
 * revision and the trajectory file. `before` may be any status, an Ended
 * mission's included: nothing of its lifecycle, timing or vehicles'
 * outcomes is kept, only its scrubs, which stay while a mission is
 * Upcoming.
 */
export function liveStateStatus(
  state: LiveState,
  before: MissionStatus,
  nowMs: number,
): MissionStatus {
  const upcoming = before.lifecycleState === "Upcoming";
  const scrubs = upcoming ? scrubsOf(before) : [];
  // The T-zero the countdown is counting to, where one stands, and a new
  // attempt's otherwise.
  const standing =
    upcoming && attemptStands(before) ? before.tZeroMs : undefined;
  const tZeroMs = standing ?? nowMs + NEW_COUNTDOWN_MS;
  switch (state) {
    case "counting": {
      // Out of a hold the countdown carries on from the held value, so
      // T-zero is as far ahead as the clock was held before it.
      const resumed =
        upcoming && before.hold !== undefined
          ? nowMs - before.hold.missionClockSeconds * 1000
          : undefined;
      return {
        lifecycleState: "Upcoming",
        ...kept(before),
        tZeroMs: resumed ?? tZeroMs,
        tZeroPrecision: "second",
        timingSource: "spacex-countdown",
        outcomes: scrubs,
      };
    }
    case "holding": {
      // Held where the clock stood: at the held value already, in a hold;
      // otherwise at the whole second the countdown had reached, and never
      // after T-zero.
      const heldAtSeconds =
        upcoming && before.hold !== undefined
          ? before.hold.missionClockSeconds
          : Math.min(Math.floor((nowMs - tZeroMs) / 1000), 0);
      return {
        lifecycleState: "Upcoming",
        ...kept(before),
        tZeroMs,
        tZeroPrecision: "second",
        hold: { missionClockSeconds: heldAtSeconds },
        timingSource: "spacex-countdown",
        outcomes: scrubs,
      };
    }
    case "scrubbed":
      return {
        lifecycleState: "Upcoming",
        ...kept(before),
        tZeroMs,
        tZeroPrecision: "second",
        timingSource: "spacex-countdown",
        outcomes: [
          ...scrubs,
          {
            kind: "scrub",
            reportedBy: COUNTDOWN_REPORTER,
            canceledTZeroMs: tZeroMs,
          },
        ],
      };
    case "scrubbed-no-t-zero":
      return {
        lifecycleState: "Upcoming",
        ...kept(before),
        timingSource: "none",
        outcomes: [
          ...scrubs,
          {
            kind: "scrub",
            reportedBy: COUNTDOWN_REPORTER,
            canceledTZeroMs: tZeroMs,
          },
        ],
      };
    case "scheduled":
      return {
        lifecycleState: "Upcoming",
        ...kept(before),
        tZeroMs,
        tZeroPrecision: "minute",
        timingSource: "launch-library-2",
        outcomes: scrubs,
      };
    case "timing-unavailable":
      return {
        lifecycleState: "Upcoming",
        ...kept(before),
        timingSource: "none",
        outcomes: scrubs,
      };
  }
}

/** One step of a walk: the state come to, the status then, and when. */
export interface LiveStateStep {
  readonly state: LiveState;
  readonly status: MissionStatus;
  readonly atMs: number;
}

/**
 * The statuses of a walk through `states`, each made `stepMs` after the
 * one before it, from the status `before` at `startMs`.
 */
export function liveStateWalk(
  before: MissionStatus,
  startMs: number,
  stepMs: number,
  states: readonly LiveState[] = LIVE_STATE_WALK,
): LiveStateStep[] {
  const steps: LiveStateStep[] = [];
  let status = before;
  states.forEach((state, index) => {
    const atMs = startMs + index * stepMs;
    status = liveStateStatus(state, status, atMs);
    steps.push({ state, status, atMs });
  });
  return steps;
}

/**
 * Hand-made answers of the mission's sources, for the line that says how
 * each stands (source-state.ts), set beside whichever live state is chosen:
 *
 * - `none`: no source has answered, as every status file the build
 *   publishes says; the line is then not shown.
 * - `fresh`: the four sources the status composer names, each last
 *   answered at its own cadence's most recent read, so each is OK, and its
 *   age runs up and starts again as a real one's would.
 * - `one-late`: the same, but SpaceX's countdown file missed its last
 *   read: late.
 * - `one-not-answering`: the same, but SpaceX's mission details missed
 *   their last two reads: not answering. Not Launch Library 2: the
 *   mission's live window opens 49.5 minutes before its T-zero is made,
 *   and Launch Library 2 is measured from the opening at the earliest, so
 *   it cannot pass its 65 minutes there.
 * - `unknown-source`: fresh, with a source the flight-model library does
 *   not know besides ({@link UNKNOWN_SOURCE}), which the dev server adds to
 *   the file's text after the library's writer, as a later writer might.
 *   The library's reader ignores it, so the page shows nothing of it.
 */
export const SOURCE_SETS = [
  "none",
  "fresh",
  "one-late",
  "one-not-answering",
  "unknown-source",
] as const;

export type SourceSet = (typeof SOURCE_SETS)[number];

/** A source no version of the files names: GCAT and Space-Track serve history only. */
export const UNKNOWN_SOURCE = "space-track";

/**
 * The sources the status composer names, each with where in its cadence
 * its reads fall, so that they do not all answer at the same moment.
 */
const COMPOSER_SOURCES: readonly (readonly [SourceId, number])[] = [
  ["spacex-countdown", 7_000],
  ["spacex-mission-list", 797_000],
  ["spacex-mission-detail", 41_000],
  ["launch-library-2", 543_000],
];

/**
 * When each source last answered, by `set`, as a fetch job reading at its
 * live-window cadence would have it at `nowMs`.
 */
export function sourcesAnsweredMs(
  set: SourceSet,
  nowMs: number,
): Partial<Record<SourceId, number>> {
  const answered: Partial<Record<SourceId, number>> = {};
  if (set === "none") return answered;
  for (const [source, offsetMs] of COMPOSER_SOURCES) {
    const { liveMs, allowanceMs } = SOURCE_CADENCES[source];
    const lastReadMs =
      Math.floor((nowMs - offsetMs) / liveMs) * liveMs + offsetMs;
    const missed =
      (set === "one-late" && source === "spacex-countdown") ||
      (set === "one-not-answering" && source === "spacex-mission-detail")
        ? (set === "one-late" ? 1 : 2) * liveMs + allowanceMs
        : 0;
    answered[source] = lastReadMs - missed;
  }
  return answered;
}
