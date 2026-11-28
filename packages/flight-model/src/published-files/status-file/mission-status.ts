import type { LifecycleState } from "../lifecycle-state";

// What a mission's status file holds, as a page uses it. The status file
// carries only what the browser cannot work out for itself (live-mode.md,
// "How it works"), and each field below names the sentence it answers to.

/**
 * The sources whose last answer a status file can report, named as in
 * data-sources.md: SpaceX's four website files, Launch Library 2, CelesTrak
 * and JPL Horizons, the sources a mission draws on while it is Upcoming or
 * Active. GCAT and Space-Track serve history only. A reader ignores a source
 * it does not know, so adding one keeps the version.
 */
export const SOURCE_IDS = [
  "spacex-countdown",
  "spacex-mission-list",
  "spacex-mission-detail",
  "spacex-vehicle-tracker",
  "launch-library-2",
  "celestrak",
  "jpl-horizons",
] as const;

export type SourceId = (typeof SOURCE_IDS)[number];

/**
 * Where T-zero comes from, in the order live-mode.md ("Timing sources, in
 * order") tries them: SpaceX's countdown file; Launch Library 2's scheduled
 * time, for which the page says that scheduled timing is in use; or `none`,
 * for which it shows "live timing unavailable" and stops the animation. A
 * closed set: a reader that took a new source for the countdown would run
 * the clock as live when it is not, and one that took it for `none` would
 * stop a good animation, so adding a source raises the version.
 */
export const TIMING_SOURCES = [
  "spacex-countdown",
  "launch-library-2",
  "none",
] as const;

export type TimingSource = (typeof TIMING_SOURCES)[number];

/**
 * Who can report an outcome: the sources live-mode.md ("Holds, scrubs and
 * failures") names, Launch Library 2's status and SpaceX's `missionStatus`
 * field, which is in its mission list file; a hand correction, made by the
 * maintainer in the data folder (operations.md, "Repository"), such
 * as Flight 15's booster divert; and a hand-entered report, an outcome
 * entered by hand in the data folder from published reports that is not a
 * correction (see `HAND_ENTERED_REPORT`). A page shows the reporter as a
 * label, and the site has a message for each one here. Not a closed set: a
 * reader keeps a reporter it does not know as an `OtherReporter`, so
 * adding one keeps the version.
 */
export const OUTCOME_REPORTERS = [
  "launch-library-2",
  "spacex-mission-list",
  "hand-correction",
  "hand-entered-report",
] as const;

export type KnownOutcomeReporter = (typeof OUTCOME_REPORTERS)[number];

/**
 * A reporter this version does not know, as the file names it: at least
 * one character that is not white space, and at most a name's length. A
 * page shows it as "another source", with this text.
 */
export interface OtherReporter {
  readonly otherSource: string;
}

export type OutcomeReporter = KnownOutcomeReporter | OtherReporter;

/**
 * The reporter of an outcome entered by hand in the data folder from
 * published reports that is not a correction, such as Flight 15's ship,
 * reported caught as planned (`plannedEndReached`). The reports themselves
 * are named in the mission record, not in the status file. The file writes
 * it as `"hand-entered-report"`, a label of the format like the others,
 * and one of `OUTCOME_REPORTERS` since the site has had a message for it:
 * an earlier version read it as another source. The file's text is the
 * same either way.
 */
export const HAND_ENTERED_REPORT: KnownOutcomeReporter = "hand-entered-report";

/**
 * The kinds of outcome this version can interpret: a scrub, of the
 * mission, and the three outcomes of a vehicle (GLOSSARY.md, "Outcome").
 * Not a closed set: a reader keeps an outcome of a kind it does not know
 * as an `uninterpreted` one rather than refuse the whole file, so adding a
 * kind keeps the version.
 */
export const OUTCOME_KINDS = [
  "scrub",
  "vehicle-lost",
  "vehicle-as-planned",
  "vehicle-not-as-planned",
] as const;

/** The kinds of outcome that concern one vehicle, at most one each. */
export const VEHICLE_OUTCOME_KINDS = [
  "vehicle-lost",
  "vehicle-as-planned",
  "vehicle-not-as-planned",
] as const;

/**
 * How precisely a reported time is known: to the second or to the minute,
 * as its source gives it. Not a closed set: a reader leaves out a reported
 * time of a precision it does not know, and keeps the outcome, since an
 * outcome with no time says nothing false.
 */
export const TIME_PRECISIONS = ["second", "minute"] as const;

export type TimePrecision = (typeof TIME_PRECISIONS)[number];

/** The length of each precision's span, in milliseconds. */
export const TIME_PRECISION_MS: Readonly<Record<TimePrecision, number>> = {
  second: 1000,
  minute: 60_000,
};

/**
 * How precisely T-zero is known: to the second, as SpaceX's countdown file
 * gives it, or only to the minute, as Launch Library 2's `net` is for a
 * past mission ("T-zero and its precision" in the package README). A page
 * shows a time of day that counts from T-zero no finer than this. A closed
 * set, unlike a reported time's precisions: a reader that guessed at one
 * it does not know would show T-zero more precisely than it is known, so
 * adding one needs a new version of the status file.
 */
export const T_ZERO_PRECISIONS = ["second", "minute"] as const;

export type TZeroPrecision = (typeof T_ZERO_PRECISIONS)[number];

/**
 * When a source says an outcome happened, to the precision it gives: some
 * moment in the span that starts at `startMs` and lasts one unit of
 * `precision`, such as the minute from 21:20:00 to 21:20:59 UTC for a
 * report of "21:20". A page shows it to that precision and no finer.
 */
export interface ReportedTime {
  /**
   * The start of the span, in UTC milliseconds since the Unix epoch: a
   * whole number of the precision's units.
   */
  readonly startMs: number;
  readonly precision: TimePrecision;
}

/**
 * An outcome a source has reported. Every outcome is shown as reported,
 * naming who reported it, never as confirmed: we have no live measurement
 * (live-mode.md, "Failure after liftoff"). None is inferred from a
 * Predicted trajectory.
 */
export type ReportedOutcome =
  | {
      /**
       * A launch attempt was canceled before liftoff. The mission stays
       * Upcoming and gets a new T-zero when one is published; no replay is
       * created for the attempt. A mission scrubbed on successive days has
       * one scrub for each attempt.
       */
      readonly kind: "scrub";
      readonly reportedBy: OutcomeReporter;
      /**
       * The T-zero of the attempt that was canceled, in UTC milliseconds
       * since the Unix epoch, where one was known. When it is the status
       * file's own T-zero, the current attempt is the one scrubbed and no
       * new T-zero has been published yet.
       */
      readonly canceledTZeroMs?: number;
    }
  | {
      /**
       * Lost: a vehicle was destroyed or failed before its planned end. The
       * page stops it at its position at `missionClockSeconds`. That time,
       * and so that place, are always approximate, and the page says so:
       * outcome reports lag by minutes or hours.
       */
      readonly kind: "vehicle-lost";
      readonly reportedBy: OutcomeReporter;
      readonly vehicleId: string;
      readonly missionClockSeconds: number;
    }
  | {
      /**
       * As planned: a vehicle reached the end the plan gave it, which is
       * `event`, its last planned event, the last event its trajectory
       * carries, and where its trajectory ends. What that end was, a catch,
       * a landing, a splashdown, a docking, is the event's to say, not the
       * outcome's. It says nothing of how the vehicle flew on the way, so
       * its trajectory stays Predicted and its events keep their planned
       * times.
       */
      readonly kind: "vehicle-as-planned";
      readonly reportedBy: OutcomeReporter;
      readonly vehicleId: string;
      readonly event: string;
      /** When, where the source gives a time. */
      readonly reportedTime?: ReportedTime;
    }
  | {
      /**
       * Not as planned: a vehicle ended otherwise than planned and was not
       * lost, such as a booster diverted to an intact landing elsewhere
       * (live-mode.md, "a changed plan"). Where it ended is its corrected
       * trajectory's to show, not the outcome's.
       */
      readonly kind: "vehicle-not-as-planned";
      readonly reportedBy: OutcomeReporter;
      readonly vehicleId: string;
      /** When, where the source gives a time. */
      readonly reportedTime?: ReportedTime;
    }
  | {
      /**
       * An outcome of a kind this version does not know, kept so that a
       * page can say that an outcome was reported that it cannot describe,
       * rather than drop it or refuse the file. Nothing else about it is
       * read.
       */
      readonly kind: "uninterpreted";
      /** The kind as the file names it, never one of `OUTCOME_KINDS`. */
      readonly reportedKind: string;
      readonly reportedBy: OutcomeReporter;
    };

/** An outcome of one vehicle. */
export type VehicleOutcome = Extract<
  ReportedOutcome,
  { readonly kind: (typeof VEHICLE_OUTCOME_KINDS)[number] }
>;

/** A pause in the mission clock before liftoff. */
export interface Hold {
  /**
   * The mission-clock value the clock is held at: zero or less, and at most
   * `PUBLISHED_FILE_LIMITS.maxHoldBeforeTZeroSeconds` before T-zero.
   */
  readonly missionClockSeconds: number;
}

/** A trajectory whose latest upgrade came in a given revision. */
export interface TrajectoryUpgrade {
  readonly vehicleId: string;
  readonly revision: number;
}

/**
 * The mission's current trajectory file. Each revision is published at an
 * address of its own, and an address is never used for other content, so a
 * browser's copy is exactly the revision it fetched, whatever any cache
 * holds.
 */
export interface TrajectoryFileRevision {
  /** Where the file is, relative to the root of the published area. */
  readonly path: string;
  /** 1 for the first file, and one more for each that replaces it. */
  readonly revision: number;
  /**
   * Each trajectory upgraded since the first file, with the revision of its
   * latest upgrade. Those upgraded since a browser's copy are the ones with
   * a revision above the copy's. A trajectory is upgraded only when better
   * data arrived for it, so a revision that changes only events, removes a
   * trajectory or adds a key upgrades none, and may leave every entry
   * older than `revision`, or the list empty.
   */
  readonly upgraded: readonly TrajectoryUpgrade[];
}

/**
 * One mission's status file. The rules that tie its fields together are
 * those `parseStatusFile` checks; see the package README.
 */
export interface MissionStatus {
  /**
   * "The mission's lifecycle state" (live-mode.md). It may go back from
   * Active to Upcoming when liftoff was reported in error.
   */
  readonly lifecycleState: LifecycleState;
  /**
   * The revision of the mission's current mission file. A page reads the
   * mission file again when this changes.
   */
  readonly missionFileRevision: number;
  /**
   * "T-zero" (live-mode.md), in UTC milliseconds since the Unix epoch: the
   * planned moment before liftoff and the actual one after. Absent while an
   * Upcoming mission has none. Nothing else carries it, so an Ended
   * mission's replay needs it too.
   */
  readonly tZeroMs?: number;
  /**
   * How precisely `tZeroMs` is known. Present exactly when `tZeroMs` is:
   * the writer refuses one without the other, and so does the reader. The
   * mission clock counts from `tZeroMs` either way; with `"minute"` a time
   * of day on the mission clock is known only to the minute.
   */
  readonly tZeroPrecision?: TZeroPrecision;
  /**
   * "Whether the clock is in a hold, and the clock value it is held at."
   * Only SpaceX's countdown gives a held value, so a hold is present only
   * with that timing source.
   */
  readonly hold?: Hold;
  /**
   * "Which timing source is in use." Present while the mission is Upcoming;
   * after liftoff T-zero no longer changes, and it says which source gave it
   * where that matters to the page.
   */
  readonly timingSource?: TimingSource;
  /**
   * "Any reported outcome: a scrub, or for each vehicle whether its part
   * ended as planned, not as planned or lost", in the order they were
   * reported, at most one for each vehicle. Scrubs are present only while
   * the mission is Upcoming.
   */
  readonly outcomes: readonly ReportedOutcome[];
  /**
   * "Which trajectories have been upgraded since the browser's copy." Absent
   * until the mission's first trajectory file is published.
   */
  readonly trajectoryFile?: TrajectoryFileRevision;
  /**
   * "When each source last answered", in UTC milliseconds since the Unix
   * epoch, for the sources this mission draws on: the last time the source
   * gave an answer in the shape we rely on. Diagnostic only, so a reader
   * leaves out an entry it cannot read and keeps the rest.
   */
  readonly sourcesLastAnsweredMs: Readonly<Partial<Record<SourceId, number>>>;
}
