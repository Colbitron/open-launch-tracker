/**
 * What live mode's timing is, from what the jobs store: the input the
 * interpreter takes and the timing state it gives. The state's `status` is
 * the status file's own timing fields (`MissionStatus` in the flight-model
 * library), so the status composer spreads it into a `MissionStatus`
 * unchanged, and its `scrubs` go into `outcomes` while the mission is
 * Upcoming.
 *
 * Version 1, written by the project before any launch was recorded: the
 * rules are guesses from the fields' names and the one copy of the
 * countdown file saved after a liftoff (Flight 15's), to be rewritten from
 * a recording. See "Live timing" in the package README and "Detection
 * rules, version 1" in live-mode.md.
 */
import type {
  Hold,
  ReportedOutcome,
  TimingSource,
} from "@open-launch-tracker/flight-model";
import type { LaunchLibrary2Launch } from "../launch-library-2/launches";
import type { CountdownEntry } from "../spacex/countdown";

/** One try of the countdown file, from `spacexCountdownSightings`, as it bears on one mission. */
export interface CountdownSighting {
  /**
   * When the request was started, which orders the tries and dates the
   * newest read. When the answer came, and whether a newer one had already
   * been recorded, are not read: the order of requests is the order of
   * what SpaceX served.
   */
  readonly triedAt: number;
  /** The try's outcome, as stored: `read`, `partlyRead`, `serverError` and so on. */
  readonly outcomeKind: string;
  /**
   * The mission's entry in this try's answer, as `readCountdown` reads its
   * raw answer: the entry, or `null` when the answer read and holds no entry
   * for the mission. Left out when the caller has not resolved it, such as
   * when the raw answer's body was not kept. Only resolved sightings can
   * show a T-zero that changed, a hold that ended, a scrub or a liftoff.
   * Two tries started at the same millisecond with different resolved
   * entries are not recognized.
   */
  readonly entry?: CountdownEntry | null;
}

/** The mission's document in `spacexCountdown`. */
export interface StoredCountdownEntry {
  readonly entry: CountdownEntry;
  /** `false` once a countdown file that read in full no longer has the entry. */
  readonly listed: boolean;
}

/** Launch Library 2's launch matched to the mission (`matchLaunchesToMissions`). */
export interface MatchedLaunch {
  readonly launch: LaunchLibrary2Launch;
  /**
   * When the query whose answer last changed the stored launch
   * (`changedIn`) last answered in the shape we rely on: its state's
   * `storedFetchedAt`.
   */
  readonly lastReadAtMs: number;
}

export interface TimingInput {
  /** The present, in UTC milliseconds since the Unix epoch. */
  readonly presentMs: number;
  readonly countdown: {
    /** The mission's stored entry, or `null` when the file has never had one. */
    readonly stored: StoredCountdownEntry | null;
    /**
     * The countdown file's tries, in any order. Pass every try from at
     * least an hour before the earliest T-zero the mission has had: the
     * rules for a scrub and a liftoff look back that far.
     */
    readonly sightings: readonly CountdownSighting[];
  };
  readonly launchLibrary2: MatchedLaunch | null;
}

/**
 * The status file's timing fields. Each member is a valid combination for
 * an Upcoming mission, and is assignable to `MissionStatus`'s `tZeroMs`,
 * `tZeroPrecision`, `hold` and `timingSource`, so the composer spreads it
 * in. For an Active or Ended mission the status file refuses `"none"` and a
 * hold; the interpreter can still give `"none"` for a mission the composer
 * has made Active, when the countdown file changes after liftoff was taken
 * (`changed-after-liftoff`) or a source becomes unrecognized, and the
 * composer must then not write it (package README, "Live timing").
 */
export type StatusTiming =
  | {
      readonly timingSource: Extract<TimingSource, "spacex-countdown">;
      readonly tZeroMs: number;
      /** SpaceX's countdown gives T-zero to the second. */
      readonly tZeroPrecision: "second";
      readonly hold?: Hold;
    }
  | {
      readonly timingSource: Extract<TimingSource, "launch-library-2">;
      readonly tZeroMs: number;
      /**
       * Launch Library 2's `net` is claimed to the minute only, whatever its
       * `net_precision` says: the project's finding ("T-zero and its
       * precision" in the flight-model README).
       */
      readonly tZeroPrecision: "minute";
    }
  | {
      /** "Neither available: show 'live timing unavailable' and stop the animation. Never guess." */
      readonly timingSource: Extract<TimingSource, "none">;
    };

export type ScrubOutcome = Extract<ReportedOutcome, { readonly kind: "scrub" }>;

/**
 * Whether liftoff has happened, as the timing source is taken to show it:
 * - `notYet`: T-zero is still to come, or the clock is held;
 * - `unconfirmed`: T-zero has passed and no answer yet bears on liftoff, so
 *   the clock runs on T-zero as planned;
 * - `passed`: from the countdown file, a read a minute after T-zero still
 *   gave it, unpaused and unchanged, which shows only that nothing in the
 *   file said otherwise; from Launch Library 2, a launched status;
 * - `unknown`: there is no timing source.
 */
export type Liftoff = "notYet" | "unconfirmed" | "passed" | "unknown";

/** A rule that gave part of the state; the package README lists them ("Live timing"). */
export type TimingRule =
  | "countdown-counting"
  | "countdown-hold"
  | "countdown-liftoff-unconfirmed"
  | "countdown-liftoff-assumed"
  | "countdown-t-zero-changed"
  | "countdown-scrub-t-zero-cleared"
  | "countdown-scrub-t-zero-past-window"
  | "launch-library-2-scheduled"
  | "launch-library-2-liftoff-unconfirmed"
  | "launch-library-2-liftoff-reported"
  | "neither-source";

/** Why a source is not the timing source, in a state the rules recognize. */
export type SourceNotUsed =
  | {
      readonly source: "spacex-countdown";
      readonly reason:
        | "no-read"
        | "no-entry"
        | "entry-not-listed"
        | "not-in-newest-read"
        | "stale-flag"
        | "read-too-old"
        | "no-t-zero";
      readonly detail: string;
    }
  | {
      readonly source: "launch-library-2";
      readonly reason:
        | "no-launch"
        | "read-too-old"
        | "precision-not-usable"
        | "not-firm"
        | "liftoff-not-reported";
      readonly detail: string;
    };

/**
 * A combination of fields the rules do not recognize. The state is then the
 * safe one, `timingSource` `"none"` and no scrubs, whatever the other
 * source says, and the reason is for an alert and the record.
 */
export type NotRecognized =
  | {
      readonly source: "spacex-countdown";
      readonly reason:
        | "paused-unset-with-t-zero"
        | "fields-without-t-zero"
        | "held-value-missing"
        | "held-value-out-of-range"
        | "t-zero-out-of-range"
        | "simultaneous-reads-disagree"
        | "hold-ended-without-new-t-zero"
        | "t-zero-given-again"
        | "t-zero-first-given-after-itself"
        | "t-zero-cleared-after-t-zero"
        | "t-zero-moved-past-window-after-t-zero"
        | "no-read-after-t-zero"
        | "scrubbed-t-zero-returned"
        | "changed-after-liftoff";
      readonly detail: string;
    }
  | {
      readonly source: "launch-library-2";
      readonly reason:
        | "status-not-recognized"
        | "net-out-of-range"
        | "launched-with-net-ahead";
      readonly detail: string;
    };

/** The latest change of the countdown file's T-zero that the sightings show. */
export interface TZeroChange {
  readonly fromMs: number;
  /** `null` when the T-zero was cleared. */
  readonly toMs: number | null;
  /** When the request whose answer first showed the change was started. */
  readonly seenInTryAt: number;
}

export interface TimingState {
  /** For `MissionStatus`, spread in as it is. */
  readonly status: StatusTiming;
  /**
   * Scrubs the countdown file's sightings show, at most one per canceled
   * T-zero, oldest first, for `MissionStatus.outcomes` while the mission is
   * Upcoming. The composer removes them at liftoff, as the status file
   * requires. Empty when something was not recognized.
   */
  readonly scrubs: readonly ScrubOutcome[];
  /**
   * Whether a scrub's `canceledTZeroMs` is `status.tZeroMs`, at the
   * precision of `status`: exactly for the countdown file's T-zero, in the
   * same UTC minute for Launch Library 2's. The current attempt was
   * scrubbed and no new T-zero is published yet.
   */
  readonly scrubOfCurrentTZero: boolean;
  readonly liftoff: Liftoff;
  readonly tZeroChange: TZeroChange | null;
  /** The rules that gave this state. */
  readonly rules: readonly TimingRule[];
  /** Each source tried and not used, in the order tried. */
  readonly sourcesNotUsed: readonly SourceNotUsed[];
  /** Set when the state is the safe one because something was not recognized. */
  readonly notRecognized: NotRecognized | null;
}
