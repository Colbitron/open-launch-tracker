import type { OutcomeReporter } from "@open-launch-tracker/flight-model";
import {
  assessCountdown,
  countdownHistory,
  readsOfMission,
} from "./countdown-rules";
import {
  assessLaunchLibrary2,
  launchReportedAt,
} from "./launch-library-2-rules";
import type {
  NotRecognized,
  ScrubOutcome,
  SourceNotUsed,
  StatusTiming,
  TimingInput,
  TimingRule,
  TimingState,
  TZeroChange,
} from "./timing-state";

/**
 * Who a scrub read from the countdown file is reported by. The status file
 * knows no reporter for the countdown file, so it is written as another
 * source, which a page shows by this text; making it a known reporter is the
 * flight-model library's to do.
 */
export const COUNTDOWN_SCRUB_REPORTER: OutcomeReporter = {
  otherSource: "spacex-countdown",
};

const NONE: StatusTiming = { timingSource: "none" };

const MINUTE = 60_000;

/**
 * Whether a scrub's canceled T-zero, which the countdown file gives to the
 * millisecond, is the status's T-zero, compared at the status's precision:
 * exactly for the countdown file's own T-zero, as the rules compare it
 * everywhere else, and in the same UTC minute for Launch Library 2's, which
 * is claimed to the minute only. So a scrub of 10:00:30 is of Launch
 * Library 2's 10:00:00 or 10:00:45, and not of 10:01:00, as a page shows
 * each to the minute.
 *
 * A scrub taken this way as the current attempt's when it is not would
 * need a new attempt in the same minute as the one the countdown file gave
 * up, which no recycle gives; and it fails toward live timing unavailable,
 * never toward a clock. Within a minute but across a minute's end (10:00:59
 * and 10:01:00) is not matched, as before: the scrub is taken as an
 * earlier attempt's, and Launch Library 2's time is counted down to.
 */
function canceledIsTZero(canceledTZeroMs: number, status: StatusTiming) {
  switch (status.timingSource) {
    case "none":
      return false;
    case "spacex-countdown":
      return canceledTZeroMs === status.tZeroMs;
    case "launch-library-2":
      return (
        Math.floor(canceledTZeroMs / MINUTE) ===
        Math.floor(status.tZeroMs / MINUTE)
      );
  }
}

function state(
  status: StatusTiming,
  parts: {
    scrubs: readonly ScrubOutcome[];
    liftoff: TimingState["liftoff"];
    tZeroChange: TZeroChange | null;
    rules: readonly TimingRule[];
    sourcesNotUsed: readonly SourceNotUsed[];
    notRecognized: NotRecognized | null;
  },
): TimingState {
  return {
    status,
    ...parts,
    scrubOfCurrentTZero: parts.scrubs.some(
      (scrub) =>
        scrub.canceledTZeroMs !== undefined &&
        canceledIsTZero(scrub.canceledTZeroMs, status),
    ),
  };
}

/**
 * Live mode's timing for one mission, from what the jobs store: SpaceX's
 * countdown file, else Launch Library 2's scheduled time, else none, in the
 * order of live-mode.md ("Timing sources, in order"). Version 1: the
 * project's guesses before any launch was recorded, some of which fail
 * toward a wrong clock (live-mode.md, "Detection rules, version 1").
 *
 * Anything the rules do not recognize, in either source, gives
 * `timingSource` `"none"`, no scrubs and `liftoff` `"unknown"`, with
 * `notRecognized` naming it. That the countdown file's unrecognized states
 * do not fall back to Launch Library 2 is the project's choice: such a
 * state may be a hold that Launch Library 2 cannot
 * show, so its time would run a clock that is stopped. A source that is
 * recognized but cannot be used, such as a countdown file read too long
 * ago or with no T-zero, passes to the next, and `sourcesNotUsed` says why.
 *
 * Pure: it reads only its input, and `presentMs` is the only clock.
 */
export function interpretTiming(input: TimingInput): TimingState {
  const reads = readsOfMission(input.countdown.sightings, input.presentMs);
  const history = countdownHistory(reads.reads);
  const countdown = assessCountdown(input, reads, history);
  const scrubs: ScrubOutcome[] = history.scrubs.map((scrub) => ({
    kind: "scrub",
    reportedBy: COUNTDOWN_SCRUB_REPORTER,
    canceledTZeroMs: scrub.canceledTZeroMs,
  }));
  const historyRules: TimingRule[] = [
    ...(history.latestChange === null
      ? []
      : (["countdown-t-zero-changed"] as const)),
    ...new Set(history.scrubs.map((scrub) => scrub.rule)),
  ];
  const common = { scrubs, tZeroChange: history.latestChange };

  // Changed after an assumed liftoff: a launch Launch Library 2 reports, by
  // the same rule as below, is still taken, at the liftoff's T-zero. A read
  // since that gives another T-zero, a recycle or another attempt, is not
  // recognized, as before.
  const liftoff = history.liftoff;
  if (
    countdown.kind === "notRecognized" &&
    countdown.notRecognized.reason === "changed-after-liftoff" &&
    liftoff !== null &&
    !reads.reads.some(
      ({ triedAt, entry }) =>
        triedAt > liftoff.tryAt &&
        typeof entry?.tZeroMs === "number" &&
        Math.floor(entry.tZeroMs) !== liftoff.tZeroMs,
    ) &&
    launchReportedAt(input.launchLibrary2, liftoff.tZeroMs, input.presentMs)
      .reported
  ) {
    return state(
      {
        timingSource: "spacex-countdown",
        tZeroMs: liftoff.tZeroMs,
        tZeroPrecision: "second",
      },
      {
        ...common,
        liftoff: "passed",
        rules: [
          "countdown-liftoff-assumed",
          "launch-library-2-liftoff-reported",
          ...historyRules,
        ],
        sourcesNotUsed: [],
        notRecognized: null,
      },
    );
  }
  if (countdown.kind === "notRecognized") {
    return state(NONE, {
      scrubs: [],
      liftoff: "unknown",
      tZeroChange: history.latestChange,
      rules: [],
      sourcesNotUsed: [],
      notRecognized: countdown.notRecognized,
    });
  }

  if (countdown.kind === "usable") {
    // Option E: past T-zero, counting and unpaused, a launch Launch
    // Library 2 reports at the countdown file's T-zero is a reported
    // liftoff, the countdown file still the source. A hold, or T-zero
    // still to come, is the countdown file's alone: its own rules keep
    // precedence until the launch is reported.
    const reported =
      (countdown.liftoff === "passed" || countdown.liftoff === "unconfirmed") &&
      countdown.status.hold === undefined &&
      launchReportedAt(
        input.launchLibrary2,
        countdown.status.tZeroMs,
        input.presentMs,
      ).reported;
    return state(countdown.status, {
      ...common,
      liftoff: reported ? "passed" : countdown.liftoff,
      rules: [
        ...countdown.rules,
        ...(reported ? (["launch-library-2-liftoff-reported"] as const) : []),
        ...historyRules,
      ],
      sourcesNotUsed: [],
      notRecognized: null,
    });
  }

  const launchLibrary2 = assessLaunchLibrary2(
    input.launchLibrary2,
    input.presentMs,
  );
  switch (launchLibrary2.kind) {
    case "usable":
      return state(launchLibrary2.status, {
        ...common,
        liftoff: launchLibrary2.liftoff,
        rules: [...launchLibrary2.rules, ...historyRules],
        sourcesNotUsed: [countdown.notUsed],
        notRecognized: null,
      });
    case "notRecognized":
      return state(NONE, {
        scrubs: [],
        liftoff: "unknown",
        tZeroChange: history.latestChange,
        rules: [],
        sourcesNotUsed: [countdown.notUsed],
        notRecognized: launchLibrary2.notRecognized,
      });
    case "notUsed":
      return state(NONE, {
        ...common,
        liftoff: "unknown",
        rules: ["neither-source", ...historyRules],
        sourcesNotUsed: [countdown.notUsed, launchLibrary2.notUsed],
        notRecognized: null,
      });
  }
}
