/**
 * Version 1 of the rules that read Launch Library 2's matched launch for live
 * timing, the second source in live-mode.md ("Timing sources, in order"), and
 * whether it reports a launch the countdown file times (option E). Only the
 * statuses and precisions seen in saved answers are recognized. One liftoff
 * has been recorded, USSF-317's of 2026-11-21: "Go for Launch", then "Launch
 * in Flight" a minute after liftoff, then "Launch Successful" two hours
 * later; no hold or scrub has.
 */
import { LIVE_WINDOW_BEFORE_T_ZERO_MS } from "../spacex/cadence";
import { instantText as iso, isFileInstant } from "./countdown-rules";
import {
  HOURLY_AFTER_T_ZERO_MS,
  HOURLY_QUERY_INTERVAL_MS,
  LIVE_QUERY_INTERVAL_MS,
  QUERY_INTERVAL_MS,
} from "../launch-library-2/cadence";
import type { LaunchLibrary2Term } from "../launch-library-2/launches";
import type {
  MatchedLaunch,
  NotRecognized,
  SourceNotUsed,
  StatusTiming,
  TimingRule,
} from "./timing-state";

const MINUTE = 60_000;
/** The Launch Library 2 planner runs every five minutes (convex/crons.ts). */
const PLANNER_PERIOD_MS = 5 * MINUTE;

/** A starting value. Between live windows, two reads twice a day and the planner's period: 24 hours 5 minutes. */
export const LAUNCH_LIBRARY_2_READ_AGE_LIMIT_MS =
  2 * QUERY_INTERVAL_MS + PLANNER_PERIOD_MS;
/** A starting value. Inside a live window, two reads at twice an hour and the planner's period: 65 minutes. */
export const LAUNCH_LIBRARY_2_LIVE_READ_AGE_LIMIT_MS =
  2 * LIVE_QUERY_INTERVAL_MS + PLANNER_PERIOD_MS;
/** A starting value. From 3 hours after `net`, two reads at once an hour and the planner's period: 2 hours 5 minutes. */
export const LAUNCH_LIBRARY_2_HOURLY_READ_AGE_LIMIT_MS =
  2 * HOURLY_QUERY_INTERVAL_MS + PLANNER_PERIOD_MS;
/**
 * The project's choice, a starting value: how long after `net` the clock
 * may run on it with no status saying the launch happened, whatever did
 * happen. live-mode.md says the status "can lag by minutes".
 */
export const LAUNCH_LIBRARY_2_LIFTOFF_REPORT_WAIT_MS = 10 * MINUTE;

/**
 * The `net_precision`s whose `net` may be the T-zero, to the minute, as
 * Launch Library 2 names them. Every other, such as id 7, "Month", or none,
 * is too coarse for a clock.
 */
const USABLE_PRECISIONS: readonly LaunchLibrary2Term[] = [
  { id: 0, name: "Second" },
  { id: 1, name: "Minute" },
];

/**
 * The statuses the rules recognize, each seen in a saved answer, by id and
 * name together. Any other is not recognized, even one whose meaning seems
 * plain, such as a hold or a partial failure.
 *
 * Where each was seen: 1, 2 and 3 in the development deployment's tables
 * of 2026-11-17; 9 in the Flight 15 snapshot; 6, "Launch in Flight", in
 * USSF-317's stored launch from a minute after its liftoff on 2026-11-21;
 * 4, "Launch Failure", in saved answers of Starship Flights 7, 8 and 9. A
 * partial failure has been seen in no saved answer, so its id and name are
 * not known and it is not recognized.
 */
const STATUSES: readonly (LaunchLibrary2Term & {
  readonly meaning: "scheduled" | "notFirm" | "launched";
  /** A launched status after which the launch's status no longer changes. */
  readonly final?: true;
})[] = [
  { id: 1, name: "Go for Launch", meaning: "scheduled" },
  { id: 2, name: "To Be Determined", meaning: "notFirm" },
  { id: 3, name: "Launch Successful", meaning: "launched", final: true },
  { id: 4, name: "Launch Failure", meaning: "launched", final: true },
  { id: 6, name: "Launch in Flight", meaning: "launched" },
  { id: 9, name: "Payload Deployed", meaning: "launched" },
];

/**
 * Whether a status says the launch happened: "Launch in Flight", "Launch
 * Successful", "Payload Deployed" or "Launch Failure", by id and name.
 */
export function isLaunchedStatus(status: LaunchLibrary2Term): boolean {
  return STATUSES.some(
    (known) => known.meaning === "launched" && sameTerm(known, status),
  );
}

/**
 * Whether a status is final, so the launch's status is not read for again
 * after it: "Launch Successful" or "Launch Failure", by id and name. A
 * partial failure would be one, but has been seen in no saved answer
 * (above), so a launch that ends with one is read hourly until a day after
 * its T-zero (src/launch-library-2/cadence.ts).
 */
export function isFinalStatus(status: LaunchLibrary2Term): boolean {
  return STATUSES.some(
    (known) => known.final === true && sameTerm(known, status),
  );
}

/**
 * The project's choice: how far Launch Library 2's `net` may be from the
 * countdown file's T-zero, either way, for its launched status to report
 * that launch, less than a minute. `net` is known to the minute
 * ("Minute", id 1, as NROL-136's is), and the minute it names need not
 * be the one SpaceX's T-zero falls in, so the same UTC minute would
 * refuse a liftoff at
 * 12:15:58 reported at a `net` of 12:16:00, and the mission would stay
 * Upcoming for good. A T-zero moved by a short hold, less than a minute,
 * is the same attempt; a recycle's new one is minutes away.
 */
export const LIFTOFF_REPORT_TOLERANCE_MS = MINUTE;

/**
 * The project's choice: how far outside the matched launch's Launch
 * Library 2 window, either way, the countdown file's T-zero may be for
 * the library's launched status to report that launch, a minute, the
 * same as `LIFTOFF_REPORT_TOLERANCE_MS`. Launch Library 2 may keep `net`
 * at the window's opening while SpaceX's countdown gives a T-zero later
 * in it, as for NROL-136 on 2026-11-21: `net` 12:16:00 to the minute,
 * window 12:16 to 12:46, and a countdown T-zero of 12:23:56. Were the
 * library not to correct `net` before it reported the launch, the
 * tolerance alone would refuse the report, and the mission would stay
 * Upcoming for good.
 */
export const LIFTOFF_REPORT_WINDOW_MARGIN_MS = MINUTE;

/**
 * The project's choice: a Launch Library 2 window wider than this, 6
 * hours, does not report a launch; only the tolerance does. A window that
 * wide says little about which attempt flew.
 */
export const LIFTOFF_REPORT_WINDOW_LIMIT_MS = 6 * 60 * MINUTE;

/**
 * Whether `tZeroMs` lies in the launch's window, or less than
 * `LIFTOFF_REPORT_WINDOW_MARGIN_MS` outside it either way, so that a
 * window that opens and closes at `net` holds what the tolerance does, no
 * more. A window that is missing, holds no instants the files can hold,
 * closes before it opens or is wider than `LIFTOFF_REPORT_WINDOW_LIMIT_MS`
 * holds nothing.
 */
function windowHolds(
  window: { openMs: number; closeMs: number } | null | undefined,
  tZeroMs: number,
): boolean {
  if (window === null || window === undefined) return false;
  const { openMs, closeMs } = window;
  return (
    isFileInstant(openMs) &&
    isFileInstant(closeMs) &&
    openMs <= closeMs &&
    closeMs - openMs <= LIFTOFF_REPORT_WINDOW_LIMIT_MS &&
    openMs - LIFTOFF_REPORT_WINDOW_MARGIN_MS < tZeroMs &&
    tZeroMs < closeMs + LIFTOFF_REPORT_WINDOW_MARGIN_MS
  );
}

/**
 * Option E (live-mode.md): whether Launch Library 2's
 * matched launch reports the launch whose T-zero the countdown file gives,
 * `tZeroMs`, to the second. It does when its status is a launched one
 * (`isLaunchedStatus`), its `net` is not still to come, and either its
 * `net` is less than a minute from `tZeroMs` either way
 * (`LIFTOFF_REPORT_TOLERANCE_MS`) or `tZeroMs` lies in its window, or
 * less than a minute outside it, for a window of 6 hours or less
 * (`windowHolds`). A launched status does not age: the read's age is not
 * checked, since a launch once reported stays launched. A `net` a minute
 * or more away, as for an earlier or a later attempt, is not taken unless
 * the window holds the T-zero.
 */
export function launchReportedAt(
  matched: MatchedLaunch | null,
  tZeroMs: number,
  presentMs: number,
): { reported: true } | { reported: false; why: string } {
  if (matched === null) {
    return { reported: false, why: "no Launch Library 2 launch is matched" };
  }
  const { launch } = matched;
  if (!isLaunchedStatus(launch.status)) {
    return {
      reported: false,
      why: `Launch Library 2's status is ${termText(launch.status)}`,
    };
  }
  const netMs = Math.floor(launch.scheduledTZeroMs);
  if (!isFileInstant(netMs) || netMs > presentMs) {
    return {
      reported: false,
      why: `Launch Library 2 reports ${termText(launch.status)} with net ${String(launch.scheduledTZeroMs)} ms, still to come or no instant the files hold`,
    };
  }
  if (
    Math.abs(netMs - tZeroMs) >= LIFTOFF_REPORT_TOLERANCE_MS &&
    !windowHolds(launch.launchWindow, tZeroMs)
  ) {
    return {
      reported: false,
      why: `Launch Library 2 reports ${termText(launch.status)} at net ${iso(netMs)}, a minute or more from the countdown file's T-zero ${iso(tZeroMs)}, which its window does not hold`,
    };
  }
  return { reported: true };
}

const sameTerm = (a: LaunchLibrary2Term, b: LaunchLibrary2Term) =>
  a.id === b.id && a.name === b.name;
const termText = (term: LaunchLibrary2Term) =>
  `id ${String(term.id)}, "${term.name}"`;

type LaunchLibrary2NotUsed = Extract<
  SourceNotUsed,
  { source: "launch-library-2" }
>;

export type LaunchLibrary2Assessment =
  | {
      readonly kind: "usable";
      readonly status: Extract<
        StatusTiming,
        { timingSource: "launch-library-2" }
      >;
      readonly liftoff: "notYet" | "unconfirmed" | "passed";
      readonly rules: readonly TimingRule[];
    }
  | { readonly kind: "notUsed"; readonly notUsed: LaunchLibrary2NotUsed }
  | {
      readonly kind: "notRecognized";
      readonly notRecognized: Extract<
        NotRecognized,
        { source: "launch-library-2" }
      >;
    };

const notUsed = (
  reason: LaunchLibrary2NotUsed["reason"],
  detail: string,
): LaunchLibrary2Assessment => ({
  kind: "notUsed",
  notUsed: { source: "launch-library-2", reason, detail },
});

/**
 * Whether the matched launch's `net` is the timing source. In order: the
 * launch must have been read lately (two reads at the query's cadence),
 * its `net_precision` must be "Second" or "Minute", and its status one of
 * `STATUSES`. "Go for Launch" gives `net` as T-zero, and liftoff is
 * unconfirmed from `net` until `LAUNCH_LIBRARY_2_LIFTOFF_REPORT_WAIT_MS`
 * after it, then no timing; "To Be Determined" gives none; a launched
 * status gives `net` as the moment of liftoff, when `net` is not still to
 * come.
 */
export function assessLaunchLibrary2(
  matched: MatchedLaunch | null,
  presentMs: number,
): LaunchLibrary2Assessment {
  if (matched === null) {
    return notUsed(
      "no-launch",
      "no Launch Library 2 launch is matched to the mission",
    );
  }
  const { launch, lastReadAtMs } = matched;
  const netMs = Math.floor(launch.scheduledTZeroMs);
  if (!isFileInstant(netMs)) {
    return {
      kind: "notRecognized",
      notRecognized: {
        source: "launch-library-2",
        reason: "net-out-of-range",
        detail: `net is ${String(launch.scheduledTZeroMs)} ms, no instant the published files can hold`,
      },
    };
  }
  const opens = netMs - LIVE_WINDOW_BEFORE_T_ZERO_MS;
  // From 3 hours after net, a launch with no final status is read hourly.
  const liveLimit =
    presentMs >= netMs + HOURLY_AFTER_T_ZERO_MS
      ? LAUNCH_LIBRARY_2_HOURLY_READ_AGE_LIMIT_MS
      : LAUNCH_LIBRARY_2_LIVE_READ_AGE_LIMIT_MS;
  const deadline = Math.min(
    lastReadAtMs + LAUNCH_LIBRARY_2_READ_AGE_LIMIT_MS,
    Math.max(lastReadAtMs, opens) + liveLimit,
  );
  if (presentMs > deadline) {
    return notUsed(
      "read-too-old",
      `the launch was last read at ${iso(lastReadAtMs)}; that kept it current until ${iso(deadline)}`,
    );
  }
  const precision = launch.scheduledTZeroPrecision;
  if (
    precision === null ||
    !USABLE_PRECISIONS.some((usable) => sameTerm(usable, precision))
  ) {
    return notUsed(
      "precision-not-usable",
      `net_precision is ${precision === null ? "null" : termText(precision)}`,
    );
  }
  const status = STATUSES.find((known) => sameTerm(known, launch.status));
  if (status === undefined) {
    return {
      kind: "notRecognized",
      notRecognized: {
        source: "launch-library-2",
        reason: "status-not-recognized",
        detail: `status is ${termText(launch.status)}`,
      },
    };
  }
  const timing = {
    timingSource: "launch-library-2",
    tZeroMs: netMs,
    tZeroPrecision: "minute",
  } as const;
  switch (status.meaning) {
    case "notFirm":
      return notUsed("not-firm", `status is ${termText(launch.status)}`);
    case "launched":
      // A launch reported before its own net is a record not yet corrected.
      if (netMs > presentMs) {
        return {
          kind: "notRecognized",
          notRecognized: {
            source: "launch-library-2",
            reason: "launched-with-net-ahead",
            detail: `status is ${termText(launch.status)} and net ${iso(netMs)} is still to come`,
          },
        };
      }
      return {
        kind: "usable",
        status: timing,
        liftoff: "passed",
        rules: ["launch-library-2-liftoff-reported"],
      };
    case "scheduled":
      if (presentMs < netMs) {
        return {
          kind: "usable",
          status: timing,
          liftoff: "notYet",
          rules: ["launch-library-2-scheduled"],
        };
      }
      if (presentMs <= netMs + LAUNCH_LIBRARY_2_LIFTOFF_REPORT_WAIT_MS) {
        return {
          kind: "usable",
          status: timing,
          liftoff: "unconfirmed",
          rules: [
            "launch-library-2-scheduled",
            "launch-library-2-liftoff-unconfirmed",
          ],
        };
      }
      return notUsed(
        "liftoff-not-reported",
        `net ${iso(netMs)} passed more than ${String(LAUNCH_LIBRARY_2_LIFTOFF_REPORT_WAIT_MS / MINUTE)} minutes ago and the status is still ${termText(launch.status)}`,
      );
  }
}
