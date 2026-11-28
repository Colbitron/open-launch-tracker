/**
 * The status composer: a mission's status file, worked out from what the
 * stores hold, with a plain account of how each field was decided.
 * Pure: no Convex function, no table, nothing scheduled,
 * and `presentMs` is its only clock. The publisher, by hand and on a
 * schedule, `statusComposer:compose`, run by hand, and
 * `scripts/compose-status.ts` call it.
 *
 * Its rules are the project's, written before any launch was recorded, on
 * top of the countdown interpreter's version 1, whose rules are guesses
 * too. Every choice in them is listed, as the project's and open, in
 * "The status composer" in the package README.
 */
import {
  crossFileInconsistencies,
  FIRST_REVISIONS,
  flightsEndMissionClockSeconds,
  lifecycleStateAt,
  parseMissionFile,
  parseStatusFile,
  parseTrajectoryFile,
  PUBLISHED_FILE_LIMITS,
  publishMission,
  serializeStatusFile,
  SOURCE_IDS,
  type LifecycleOverride,
  type LifecycleState,
  type MissionStatus,
  type PublishedMission,
  type Revisions,
  type SourceId,
} from "@open-launch-tracker/flight-model";
import type {
  NotRecognized,
  ScrubOutcome,
  SourceNotUsed,
  StatusTiming,
  TimingRule,
  TimingState,
  TZeroChange,
} from "../live-timing";
import {
  fromGeneratedRecord,
  type FromDataFolder,
} from "../publisher/data-folder";
import {
  describeLifecycle,
  lifecycleOverrideOf,
  type StoredLifecycle,
} from "../publisher/mission-settings";

/** The generation job's T-zero for a run or a record, as `generatedMissions` keeps it. */
export interface GenerationTiming {
  readonly source: "countdown" | "launchLibrary2" | "none";
  readonly tZeroUtc: string | null;
  readonly precision: string | null;
  readonly pastStatedTZero: boolean;
  readonly why: readonly string[];
}

/** When the mission list and the countdown file were last fetched, as a run read them. */
export interface GenerationFetchedAt {
  readonly missionList: number | null;
  readonly countdown: number | null;
}

/**
 * What `generationRecords:record` returns for the mission: the latest run
 * that considered it, the later run that did not and why, and the record
 * last generated. `inputs` is the part of what each was made from that the
 * composer reads.
 */
export interface GeneratedRecordAnswer {
  readonly latest: {
    readonly runId: string;
    readonly at: number;
    readonly presentMs: number;
    readonly outcome:
      "generated" | "refused" | "awaitingDetail" | "handWritten";
    readonly timing: GenerationTiming;
    /** When the sources were last fetched, and the launch the run matched, which the interpreter is given. */
    readonly inputs: {
      readonly fetchedAt: GenerationFetchedAt;
      readonly launch: { readonly launchId: string } | null;
    };
  };
  readonly notConsidered: {
    readonly runId: string;
    readonly at: number;
    readonly presentMs: number;
    readonly reason:
      "liftedOff" | "statusNotUpcoming" | "otherRocket" | "notListed";
    readonly note: string;
  } | null;
  readonly record: {
    readonly text: string;
    readonly sha256: string;
    readonly runId: string;
    readonly firstMadeAt: number;
    readonly lastMadeAt: number;
    readonly timing: GenerationTiming;
    readonly inputs: { readonly fetchedAt: GenerationFetchedAt };
  } | null;
}

/** The mission's entry in the table of mission settings, as `missionSettings:current` gives it. */
export interface SettingsEntry {
  readonly changeId: string | null;
  readonly lifecycle: StoredLifecycle;
}

export interface ComposerInput {
  /** The mission's id, which is its SpaceX link. */
  readonly missionId: string;
  /** The present, in UTC milliseconds since the Unix epoch. The only clock. */
  readonly presentMs: number;
  /** What `generationRecords:record` returns for the mission; `null` when the job never considered it. */
  readonly generated: GeneratedRecordAnswer | null;
  /** `interpretTiming`'s result for the mission at `presentMs`. */
  readonly timing: TimingState;
  /**
   * When each source the mission draws on last answered in the shape we
   * rely on, as its state stores it (`storedFetchedAt`): SpaceX's
   * countdown file, mission list and the mission's detail, and Launch
   * Library 2's query whose answer holds the matched launch. `null` or
   * absent where it never has.
   */
  readonly sourcesLastAnsweredMs: Readonly<
    Partial<Record<SourceId, number | null>>
  >;
  /** The mission's settings entry, or `null` for none. */
  readonly settings: SettingsEntry | null;
  /**
   * The text of the status file last published for the mission, as the
   * publisher's store has it, or `null` for none: nothing publishes a
   * generated mission yet, so today it is always `null`. Read here with the
   * library's reader, so that a text it refuses refuses this mission alone.
   */
  readonly previousText: string | null;
  /** The revisions to compose under; `FIRST_REVISIONS` unless given, as the dry runs do. */
  readonly revisions?: Revisions;
  /**
   * The kept record, read with `fromGeneratedRecord` and built with
   * `publishMission` at `revisions`, where the caller has built it already,
   * so that the trajectory file is built once per record and revisions
   * rather than at every status: the scheduled publisher passes it. It
   * must be built from `generated.record` at those revisions; the
   * composer builds it itself where it is not given.
   */
  readonly built?: {
    readonly read: FromDataFolder;
    readonly mission: PublishedMission;
  };
}

/** One field of the status file: what it holds, from what, and why. */
export interface FieldAccount {
  readonly field: string;
  readonly value: string;
  readonly from: string;
  readonly why: string;
}

/** Something the scheduled publisher should tell the maintainer of; nothing here raises it. */
export interface ToAlert {
  readonly kind:
    | "timingNotRecognized"
    | "timingWithheldForAScrub"
    | "launchReportedAgainstAScrub"
    | "liftoffAssumedNotShown"
    | "liftoffKeptFromPublished"
    | "recordOlderThanLatestRun"
    | "refused";
  readonly message: string;
}

/** A choice the project made in the composer, applied to this answer; each is open, in the package README. */
export type ProjectChoice =
  | "lifecycle-from-the-interpreter"
  | "inferred-scrubs-not-published"
  | "timing-withheld-for-a-scrub-of-the-current-t-zero"
  | "launch-report-against-a-scrub-withheld"
  | "unconfirmed-liftoff-stays-upcoming"
  | "assumed-liftoff-stays-upcoming"
  | "liftoff-remembered-from-the-published-file"
  | "settings-apply-from-liftoff"
  | "composed-from-an-older-record"
  | "after-liftoff-nothing-replaces-the-published-file";

/** The interpreter's own account, kept whole so each run can be recorded later. */
export interface InterpreterAccount {
  readonly status: StatusTiming;
  readonly liftoff: TimingState["liftoff"];
  readonly scrubs: readonly ScrubOutcome[];
  readonly scrubOfCurrentTZero: boolean;
  readonly tZeroChange: TZeroChange | null;
  readonly rules: readonly TimingRule[];
  readonly sourcesNotUsed: readonly SourceNotUsed[];
  readonly notRecognized: NotRecognized | null;
}

/** What the composer read of the generated record, and how its T-zero relates to the status file's. */
export interface RecordAccount {
  readonly sha256: string;
  readonly runId: string;
  readonly firstMadeAt: number;
  readonly lastMadeAt: number;
  /** The latest run that considered the mission, and what it got. */
  readonly latestRun: { readonly runId: string; readonly outcome: string };
  /** The record is not the latest run's: that run refused the mission or found no detail. */
  readonly olderThanLatestRun: boolean;
  /** When the sources were last fetched when the record was made, and how long before the present that was. */
  readonly sourcesFetchedAt: GenerationFetchedAt;
  readonly sourcesAgeAtPresentMs: {
    readonly missionList: number | null;
    readonly countdown: number | null;
  };
  /** The record's T-zero: the one at generation, by `missionTiming`, not the live one. */
  readonly tZero: GenerationTiming;
  /** Why a later run did not consider it, as kept; never read as a liftoff. */
  readonly notConsidered: GeneratedRecordAnswer["notConsidered"];
  /** What the library's rule alone would give, from the record's own T-zero. */
  readonly libraryLifecycleFromRecordTZero: LifecycleState;
  readonly note: string;
}

export interface Account {
  readonly presentMs: number;
  readonly interpreter: InterpreterAccount;
  /** How the interpreter's liftoff was read: reported by a named source, assumed, or not passed. */
  readonly liftoff: {
    readonly interpreter: TimingState["liftoff"];
    readonly how: "reported" | "assumed" | "not-passed";
    readonly rule: TimingRule | null;
  };
  /** Scrubs the interpreter inferred that the status file does not carry, and why. */
  readonly scrubsNotPublished: readonly ScrubOutcome[];
  readonly record: RecordAccount | null;
  readonly fields: readonly FieldAccount[];
  readonly projectChoices: readonly ProjectChoice[];
  readonly toAlert: readonly ToAlert[];
}

export type RefusalCode =
  | "never-considered"
  | "hand-written"
  | "no-record"
  | "not-listed"
  | "other-rocket"
  | "record-not-read"
  | "previous-not-read"
  | "liftoff-no-longer-shown"
  | "ended-is-not-refreshed"
  | "t-zero-changed-after-liftoff"
  | "settings-end-before-t-zero"
  | "not-writable"
  | "files-disagree";

export type ComposerAnswer =
  | {
      readonly outcome: "composed";
      readonly missionId: string;
      readonly status: MissionStatus;
      /** The status file as the library writes it. */
      readonly text: string;
      /** The mission file and trajectory file it names, as the library builds them at these revisions. */
      readonly names: {
        readonly missionFile: {
          readonly path: string;
          readonly revision: number;
        };
        readonly trajectoryFile: {
          readonly path: string;
          readonly revision: number;
        };
      };
      /**
       * For an Active mission, the instant the rule in lifecycle.ts, or the
       * settings entry, makes it Ended, from the T-zero composed; `null`
       * for any other state, or a mission the settings entry keeps Active.
       * The scheduled publisher checks the mission again then.
       */
      readonly endsAtMs: number | null;
      readonly account: Account;
    }
  | {
      readonly outcome: "refused";
      readonly missionId: string;
      readonly code: RefusalCode;
      readonly message: string;
      readonly account: Account;
    };

const iso = (ms: number) => new Date(ms).toISOString();
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const LIFTOFF_REPORTED_RULE: TimingRule = "launch-library-2-liftoff-reported";
const LIFTOFF_ASSUMED_RULE: TimingRule = "countdown-liftoff-assumed";

function interpreterAccount(timing: TimingState): InterpreterAccount {
  return {
    status: timing.status,
    liftoff: timing.liftoff,
    scrubs: timing.scrubs,
    scrubOfCurrentTZero: timing.scrubOfCurrentTZero,
    tZeroChange: timing.tZeroChange,
    rules: timing.rules,
    sourcesNotUsed: timing.sourcesNotUsed,
    notRecognized: timing.notRecognized,
  };
}

function liftoffAccount(timing: TimingState): Account["liftoff"] {
  if (timing.liftoff !== "passed") {
    return { interpreter: timing.liftoff, how: "not-passed", rule: null };
  }
  // A liftoff the interpreter gives has one of these two rules; one taken
  // from the countdown file is assumed, and only Launch Library 2's
  // launched status is a report.
  if (timing.rules.includes(LIFTOFF_REPORTED_RULE)) {
    return {
      interpreter: "passed",
      how: "reported",
      rule: LIFTOFF_REPORTED_RULE,
    };
  }
  return { interpreter: "passed", how: "assumed", rule: LIFTOFF_ASSUMED_RULE };
}

function timingLabel(status: StatusTiming): string {
  return status.timingSource === "none"
    ? "none (live timing unavailable)"
    : `${status.timingSource}, ${iso(status.tZeroMs)} to the ${status.tZeroPrecision}`;
}

/** The status file's T-zero, its precision, a hold and the timing source, and how each was decided. */
interface TimingDecision {
  readonly lifecycleState: LifecycleState;
  readonly timing: StatusTiming;
  readonly lifecycleWhy: string;
  readonly timingWhy: string;
  readonly choices: readonly ProjectChoice[];
  readonly alerts: readonly ToAlert[];
}

/**
 * The lifecycle state and timing, from the interpreter alone: liftoff only
 * where it says `passed`, the state after it by the rule in the library's
 * `lifecycle.ts` applied to the interpreter's T-zero, never to the record's.
 */
function decideTiming(
  input: ComposerInput,
  read: FromDataFolder,
  liftoff: Account["liftoff"],
  previous: MissionStatus | null,
): TimingDecision | { refusal: RefusalCode; message: string } {
  const { timing, presentMs, settings } = input;
  const status = timing.status;
  const liftedOffBefore =
    previous !== null && previous.lifecycleState !== "Upcoming";

  // Option E's "remembers a launch once reported": a status file that said
  // Active or Ended was written only for a liftoff Launch Library 2
  // reported, so the liftoff it gives is kept, at its T-zero and timing
  // source, whatever the interpreter gives now: a lapsed or thinned read,
  // a launch no longer matched, a countdown file changed after liftoff, or
  // another T-zero. The mission goes on to Ended by the rule from that
  // T-zero. The published file is the memory: the publisher already reads
  // it, so remembering costs no read and no write.
  const published =
    previous !== null && liftedOffBefore ? publishedLiftoff(previous) : null;
  if (
    previous !== null &&
    published !== null &&
    !(
      liftoff.how === "reported" &&
      status.timingSource === published.timingSource &&
      status.tZeroMs === published.tZeroMs
    )
  ) {
    return rememberedLiftoff(input, read, published, previous);
  }

  // After a status file has said Active or Ended, nothing here writes one
  // that says less: the status file cannot say "live timing unavailable"
  // for a mission it has made Active, and going back to Upcoming on its own
  // is an open question.
  if (liftedOffBefore && liftoff.how === "not-passed") {
    return {
      refusal: "liftoff-no-longer-shown",
      message: `The status file last published says ${previous.lifecycleState}, and the interpreter no longer gives a liftoff (${timing.liftoff}, timing ${timingLabel(status)}${timing.notRecognized === null ? "" : `, not recognized: ${timing.notRecognized.reason}`}). A status file cannot say "live timing unavailable" for a mission after liftoff, and whether a mission goes back to Upcoming on its own is the maintainer's to decide, so nothing is composed and the published file stands.`,
    };
  }
  if (
    liftedOffBefore &&
    status.timingSource !== "none" &&
    previous.tZeroMs !== undefined &&
    previous.tZeroMs !== status.tZeroMs
  ) {
    return {
      refusal: "t-zero-changed-after-liftoff",
      message: `The status file last published says ${previous.lifecycleState} with T-zero ${iso(previous.tZeroMs)}, and the interpreter now gives ${iso(status.tZeroMs)}. After liftoff T-zero is the actual moment and does not change, so nothing is composed and the published file stands.`,
    };
  }

  if (timing.notRecognized !== null) {
    return {
      lifecycleState: "Upcoming",
      timing: { timingSource: "none" },
      lifecycleWhy:
        "The interpreter did not recognize what a source gives, so it gives no liftoff; the mission stays Upcoming.",
      timingWhy: `Not recognized (${timing.notRecognized.source}: ${timing.notRecognized.reason}), so the interpreter gives no timing source, and the status file says live timing is unavailable.`,
      choices: ["lifecycle-from-the-interpreter"],
      alerts: [
        {
          kind: "timingNotRecognized",
          message: `${input.missionId}: ${timing.notRecognized.source} not recognized, ${timing.notRecognized.reason}: ${timing.notRecognized.detail}`,
        },
      ],
    };
  }

  if (timing.scrubOfCurrentTZero) {
    const reported = liftoff.how === "reported";
    return {
      lifecycleState: "Upcoming",
      timing: { timingSource: "none" },
      lifecycleWhy: reported
        ? "Launch Library 2 reports a launch at a T-zero the countdown file's reads show scrubbed. A scrub the project infers and a launch a source reports disagree, and the mission stays Upcoming until one of them changes."
        : "The interpreter infers a scrub of the current T-zero, and a scrub wins over an unconfirmed liftoff: the mission stays Upcoming.",
      timingWhy: `The interpreter gives ${timingLabel(status)}, a T-zero its own reads show scrubbed. The scrub is not published as an outcome, so publishing that T-zero would count down to, or run past, an attempt the project believes canceled; the status file says live timing is unavailable instead.`,
      choices: reported
        ? [
            "lifecycle-from-the-interpreter",
            "timing-withheld-for-a-scrub-of-the-current-t-zero",
            "launch-report-against-a-scrub-withheld",
          ]
        : [
            "lifecycle-from-the-interpreter",
            "timing-withheld-for-a-scrub-of-the-current-t-zero",
          ],
      alerts: [
        reported
          ? {
              kind: "launchReportedAgainstAScrub",
              message: `${input.missionId}: Launch Library 2 reports a launch at ${timingLabel(status)}, which the countdown file's reads show scrubbed; published as Upcoming with live timing unavailable.`,
            }
          : {
              kind: "timingWithheldForAScrub",
              message: `${input.missionId}: the interpreter infers a scrub of its current T-zero (${timingLabel(status)}); published with live timing unavailable until a new T-zero is given.`,
            },
      ],
    };
  }

  if (liftoff.how === "not-passed" || status.timingSource === "none") {
    const why =
      timing.liftoff === "unconfirmed"
        ? "T-zero has passed and nothing yet bears on liftoff (interpreter: unconfirmed). Only a liftoff the interpreter gives as passed makes a mission Active, so it stays Upcoming while the clock runs on T-zero."
        : timing.liftoff === "notYet"
          ? "T-zero is still to come, or the clock is held (interpreter: notYet)."
          : "There is no timing source (interpreter: unknown), so no liftoff is known.";
    return {
      lifecycleState: "Upcoming",
      timing: status,
      lifecycleWhy: why,
      timingWhy:
        status.timingSource === "none"
          ? "Neither source is a timing source, as the interpreter's `sourcesNotUsed` says: live timing unavailable, never guessed."
          : `As the interpreter gives it, by ${timing.rules.join(", ")}.`,
      choices:
        timing.liftoff === "unconfirmed"
          ? [
              "lifecycle-from-the-interpreter",
              "unconfirmed-liftoff-stays-upcoming",
            ]
          : ["lifecycle-from-the-interpreter"],
      alerts: [],
    };
  }

  // An assumed liftoff is not shown as one: Active would make the page
  // give T-zero as the moment of liftoff, and the status file has no field
  // to say the liftoff is only assumed. A settings entry does not change
  // that: it says how long a mission stays Active or when it ends, not that
  // it lifted off.
  if (liftoff.how === "assumed") {
    return {
      lifecycleState: "Upcoming",
      timing: status,
      lifecycleWhy: `Liftoff assumed from the countdown file (${LIFTOFF_ASSUMED_RULE}): a read a minute after T-zero still gave it, which shows only that nothing in the file said otherwise. An assumed liftoff is not shown as one, so the mission stays Upcoming, its clock running on the planned T-zero, until Launch Library 2 reports the launch at that T-zero (option E); a late scrub or hold that leaves the file unchanged is never shown as flown.`,
      timingWhy: `As the interpreter gives it (${timing.rules.join(", ")}): the planned T-zero, which the page labels as planned while the mission is Upcoming.`,
      choices: [
        "lifecycle-from-the-interpreter",
        "assumed-liftoff-stays-upcoming",
      ],
      alerts: [
        {
          kind: "liftoffAssumedNotShown",
          message: `${input.missionId}: the countdown file still gives T-zero ${iso(status.tZeroMs)}, unpaused, a minute after it, so the interpreter takes liftoff as passed; it is published as Upcoming with the clock running until Launch Library 2 reports the launch.`,
        },
      ],
    };
  }

  // Liftoff reported by Launch Library 2: Active, then Ended by the rule in
  // lifecycle.ts, from the interpreter's T-zero, never the record's, with
  // the settings entry as the library applies it.
  const override: LifecycleOverride | undefined =
    settings === null ? undefined : lifecycleOverrideOf(settings.lifecycle);
  if (override?.kind === "end" && override.endsAtMs < status.tZeroMs) {
    return {
      refusal: "settings-end-before-t-zero",
      message: `The settings entry ends ${input.missionId} at ${iso(override.endsAtMs)}, before its T-zero, ${iso(status.tZeroMs)}; a mission is ended from a moment at or after its liftoff.`,
    };
  }
  const settingsText =
    settings === null
      ? "no settings entry"
      : `the settings entry, ${describeLifecycle(override)}`;
  const plan = { ...read.input.plan, tZeroMs: status.tZeroMs };
  const lifecycleState = lifecycleStateAt(plan, presentMs, override);
  if (lifecycleState === "Upcoming") {
    return {
      refusal: "not-writable",
      message: `The interpreter gives a liftoff at ${iso(status.tZeroMs)}, after the present, ${iso(presentMs)}; that combination is not one the composer can write.`,
    };
  }
  return {
    lifecycleState,
    timing: status,
    lifecycleWhy: `Liftoff reported by Launch Library 2 (${LIFTOFF_REPORTED_RULE}); by the rule in lifecycle.ts from the interpreter's T-zero, ${iso(status.tZeroMs)}, with ${settingsText}: ${lifecycleState}.`,
    timingWhy: `As the interpreter gives it (${timing.rules.join(", ")}): after liftoff, T-zero is taken as the actual moment.`,
    choices: ["lifecycle-from-the-interpreter", "settings-apply-from-liftoff"],
    alerts: [],
  };
}

/** The liftoff a status file that said Active or Ended gives: its timing, at its T-zero. */
function publishedLiftoff(
  previous: MissionStatus,
): Exclude<StatusTiming, { timingSource: "none" }> | null {
  const { tZeroMs } = previous;
  if (tZeroMs === undefined) return null;
  switch (previous.timingSource) {
    case "spacex-countdown":
      return {
        timingSource: "spacex-countdown",
        tZeroMs,
        tZeroPrecision: "second",
      };
    case "launch-library-2":
      return {
        timingSource: "launch-library-2",
        tZeroMs,
        tZeroPrecision: "minute",
      };
    default:
      return null;
  }
}

/**
 * A liftoff kept from the status file last published: Active, then Ended
 * by the rule in lifecycle.ts from its T-zero, with the settings entry as
 * the library applies it, and a notice while the interpreter disagrees.
 */
function rememberedLiftoff(
  input: ComposerInput,
  read: FromDataFolder,
  published: Exclude<StatusTiming, { timingSource: "none" }>,
  previous: MissionStatus,
): TimingDecision | { refusal: RefusalCode; message: string } {
  const { timing, presentMs, settings } = input;
  const override: LifecycleOverride | undefined =
    settings === null ? undefined : lifecycleOverrideOf(settings.lifecycle);
  if (override?.kind === "end" && override.endsAtMs < published.tZeroMs) {
    return {
      refusal: "settings-end-before-t-zero",
      message: `The settings entry ends ${input.missionId} at ${iso(override.endsAtMs)}, before its T-zero, ${iso(published.tZeroMs)}; a mission is ended from a moment at or after its liftoff.`,
    };
  }
  const plan = { ...read.input.plan, tZeroMs: published.tZeroMs };
  const lifecycleState = lifecycleStateAt(plan, presentMs, override);
  if (lifecycleState === "Upcoming") {
    return {
      refusal: "not-writable",
      message: `The status file last published says ${previous.lifecycleState} with T-zero ${iso(published.tZeroMs)}, after the present, ${iso(presentMs)}; that combination is not one the composer can write.`,
    };
  }
  const now =
    timing.liftoff === "passed" && timing.status.timingSource !== "none"
      ? `a liftoff at ${timingLabel(timing.status)}`
      : `liftoff ${timing.liftoff}, timing ${timingLabel(timing.status)}${timing.notRecognized === null ? "" : `, not recognized: ${timing.notRecognized.reason}`}`;
  return {
    lifecycleState,
    timing: published,
    lifecycleWhy: `The status file last published says ${previous.lifecycleState}, a liftoff reported at ${timingLabel(published)}; the interpreter now gives ${now}. A liftoff once reported is kept (liftoff-remembered-from-the-published-file): by the rule in lifecycle.ts from that T-zero: ${lifecycleState}.`,
    timingWhy: `As last published: after liftoff, T-zero is taken as the actual moment and does not change.`,
    choices: [
      "lifecycle-from-the-interpreter",
      "liftoff-remembered-from-the-published-file",
      "settings-apply-from-liftoff",
    ],
    alerts: [
      {
        kind: "liftoffKeptFromPublished",
        message: `${input.missionId}: the interpreter now gives ${now}, not the liftoff last published at ${timingLabel(published)}; that liftoff is kept, and the mission is ${lifecycleState} by the rule from it.`,
      },
    ],
  };
}

function sourcesOf(
  given: ComposerInput["sourcesLastAnsweredMs"],
  presentMs: number,
): { kept: Partial<Record<SourceId, number>>; left: string[] } {
  const kept: Partial<Record<SourceId, number>> = {};
  const left: string[] = [];
  for (const source of SOURCE_IDS) {
    const ms = given[source];
    if (ms === undefined || ms === null) continue;
    const { earliestInstantMs, endOfInstantsMs } = PUBLISHED_FILE_LIMITS;
    // Diagnostic only, as a reader treats it: an entry the file cannot
    // hold is left out, not a reason to refuse the status.
    if (
      !Number.isInteger(ms) ||
      ms < earliestInstantMs ||
      ms >= endOfInstantsMs
    ) {
      left.push(`${source} (${String(ms)}, not an instant the files hold)`);
      continue;
    }
    if (ms > presentMs) {
      left.push(`${source} (answered at ${iso(ms)}, after the present)`);
      continue;
    }
    kept[source] = ms;
  }
  return { kept, left };
}

function emptyAccount(
  input: ComposerInput,
  record: RecordAccount | null,
): Account {
  return {
    presentMs: input.presentMs,
    interpreter: interpreterAccount(input.timing),
    liftoff: liftoffAccount(input.timing),
    scrubsNotPublished: input.timing.scrubs,
    record,
    fields: [],
    projectChoices: [],
    toAlert: [],
  };
}

function refused(
  input: ComposerInput,
  code: RefusalCode,
  message: string,
  account: Account,
): ComposerAnswer {
  return {
    outcome: "refused",
    missionId: input.missionId,
    code,
    message,
    account: {
      ...account,
      toAlert: [
        ...account.toAlert,
        { kind: "refused", message: `${input.missionId}: ${code}: ${message}` },
      ],
    },
  };
}

function recordAccount(
  input: ComposerInput,
  generated: GeneratedRecordAnswer,
  record: NonNullable<GeneratedRecordAnswer["record"]>,
  read: FromDataFolder | null,
): RecordAccount {
  const age = (ms: number | null) =>
    ms === null ? null : input.presentMs - ms;
  const status = input.timing.status;
  const recordTZeroMs =
    record.timing.tZeroUtc === null ? null : Date.parse(record.timing.tZeroUtc);
  const same =
    status.timingSource !== "none" && recordTZeroMs === status.tZeroMs;
  return {
    sha256: record.sha256,
    runId: record.runId,
    firstMadeAt: record.firstMadeAt,
    lastMadeAt: record.lastMadeAt,
    latestRun: {
      runId: generated.latest.runId,
      outcome: generated.latest.outcome,
    },
    olderThanLatestRun: record.runId !== generated.latest.runId,
    sourcesFetchedAt: record.inputs.fetchedAt,
    sourcesAgeAtPresentMs: {
      missionList: age(record.inputs.fetchedAt.missionList),
      countdown: age(record.inputs.fetchedAt.countdown),
    },
    tZero: record.timing,
    notConsidered: generated.notConsidered,
    libraryLifecycleFromRecordTZero:
      read === null
        ? "Upcoming"
        : lifecycleStateAt(read.input.plan, input.presentMs),
    note:
      status.timingSource === "none"
        ? `The record's T-zero, ${record.timing.tZeroUtc ?? "none"} (${record.timing.source}), is the one at generation; the status file gives none, as the interpreter does. The mission file and trajectory file are placed on the mission clock and do not carry T-zero, so the record's is used for nothing published.`
        : same
          ? `The record's T-zero, ${record.timing.tZeroUtc ?? ""} (${record.timing.source}, to the ${record.timing.precision ?? ""}), is the interpreter's too.`
          : `The record's T-zero, ${record.timing.tZeroUtc ?? "none"} (${record.timing.source}, to the ${record.timing.precision ?? ""}), is the one at generation; the status file gives the interpreter's, ${iso(status.tZeroMs)} to the ${status.tZeroPrecision}. The mission file and trajectory file are placed on the mission clock and do not carry T-zero, so the difference changes no published file but the status file.`,
  };
}

/**
 * A mission's status file from what the stores hold, or a refusal with a
 * code and a message, each with the account of how it was decided. The
 * status file is checked by the library as the publisher checks it: the
 * writer reads it back, and `crossFileInconsistencies` checks it against
 * the mission file and trajectory file built from the record at the same
 * revisions, at the present, and against the previous status file.
 */
export function composeStatus(input: ComposerInput): ComposerAnswer {
  const { generated, missionId, presentMs } = input;
  if (generated === null) {
    return refused(
      input,
      "never-considered",
      `The generation job has never considered ${missionId}, so there is no record to compose a status file for.`,
      emptyAccount(input, null),
    );
  }
  if (generated.latest.outcome === "handWritten") {
    return refused(
      input,
      "hand-written",
      `${missionId} has a hand-written record in data/missions/, which the publisher publishes; the composer composes for generated records only.`,
      emptyAccount(input, null),
    );
  }
  const record = generated.record;
  if (record === null) {
    const why =
      generated.latest.outcome === "awaitingDetail"
        ? "its mission detail is not stored (stage 2 is off)"
        : generated.latest.outcome === "refused"
          ? "every run that considered it refused it, for no detail with timelines, no T-zero or another reason it lists"
          : "no run has generated one";
    return refused(
      input,
      "no-record",
      `The generation job has kept no record of ${missionId}: ${why}. A status file needs the record's vehicles and events, and none is invented.`,
      emptyAccount(input, null),
    );
  }
  const reason = generated.notConsidered?.reason;
  if (reason === "notListed" || reason === "otherRocket") {
    return refused(
      input,
      reason === "notListed" ? "not-listed" : "other-rocket",
      `A later run did not consider ${missionId}: ${generated.notConsidered?.note ?? reason}. The kept record may no longer be the mission's, so nothing is composed from it.`,
      emptyAccount(input, recordAccount(input, generated, record, null)),
    );
  }

  let read: FromDataFolder;
  let built: PublishedMission;
  const revisions = input.revisions ?? FIRST_REVISIONS;
  try {
    if (input.built === undefined) {
      read = fromGeneratedRecord(missionId, JSON.parse(record.text));
      // The mission file and trajectory file do not depend on the instant
      // or on the settings entry; the library's own status is not used.
      built = publishMission(read.input, {
        publishedAtMs: presentMs,
        revisions,
      });
    } else {
      read = input.built.read;
      built = input.built.mission;
    }
  } catch (error) {
    return refused(
      input,
      "record-not-read",
      `The flight-model library refused the kept record of ${missionId}: ${messageOf(error)}`,
      emptyAccount(input, recordAccount(input, generated, record, null)),
    );
  }
  const recordPart = recordAccount(input, generated, record, read);
  const base = emptyAccount(input, recordPart);
  let previous: MissionStatus | null = null;
  if (input.previousText !== null) {
    try {
      previous = parseStatusFile(input.previousText);
    } catch (error) {
      return refused(
        input,
        "previous-not-read",
        `The status file the publisher's store holds for ${missionId} is one the library's reader refuses, so what was last published is not known: ${messageOf(error)}`,
        base,
      );
    }
  }
  const decided = decideTiming(input, read, base.liftoff, previous);
  if ("refusal" in decided) {
    return refused(input, decided.refusal, decided.message, base);
  }
  // Whatever the reason, as a settings entry cleared after an assumed
  // liftoff, or a launch reported against an inferred scrub: nothing here
  // takes a mission back to Upcoming once a status file has said otherwise.
  if (
    previous !== null &&
    previous.lifecycleState !== "Upcoming" &&
    decided.lifecycleState === "Upcoming"
  ) {
    return refused(
      input,
      "liftoff-no-longer-shown",
      `The status file last published says ${previous.lifecycleState}, and the composer would now say Upcoming: ${decided.lifecycleWhy} Whether a mission goes back to Upcoming on its own is the maintainer's to decide, so nothing is composed and the published file stands.`,
      base,
    );
  }
  // product.md: an Ended mission is one we no longer refresh.
  if (
    previous?.lifecycleState === "Ended" &&
    decided.lifecycleState === "Active"
  ) {
    return refused(
      input,
      "ended-is-not-refreshed",
      `The status file last published says Ended, and the composer would now say Active: ${decided.lifecycleWhy} An Ended mission is no longer refreshed, so nothing is composed and the published file stands.`,
      base,
    );
  }

  const choices = new Set<ProjectChoice>(decided.choices);
  choices.add("inferred-scrubs-not-published");
  if (decided.lifecycleState !== "Upcoming") {
    choices.add("after-liftoff-nothing-replaces-the-published-file");
  }
  const alerts: ToAlert[] = [...decided.alerts];
  if (recordPart.olderThanLatestRun) {
    choices.add("composed-from-an-older-record");
    alerts.push({
      kind: "recordOlderThanLatestRun",
      message: `${missionId}: composed from the record of run ${record.runId}, last made ${iso(record.lastMadeAt)}; the latest run, ${generated.latest.runId}, ended ${generated.latest.outcome}.`,
    });
  }

  const sources = sourcesOf(input.sourcesLastAnsweredMs, presentMs);
  const trajectoryFile = built.status.trajectoryFile;
  const status: MissionStatus = {
    lifecycleState: decided.lifecycleState,
    missionFileRevision: revisions.missionFile,
    ...decided.timing,
    // Version 1 infers scrubs only from the countdown file, which reports
    // none: until it is settled whether an inferred scrub is an outcome,
    // none is published, so none has to be removed at liftoff.
    outcomes: [],
    ...(trajectoryFile === undefined ? {} : { trajectoryFile }),
    sourcesLastAnsweredMs: sources.kept,
  };

  const scrubText =
    input.timing.scrubs.length === 0
      ? "None: the interpreter infers no scrub, and no source reports an outcome to the composer."
      : `None. The interpreter infers ${String(input.timing.scrubs.length)} scrub${input.timing.scrubs.length === 1 ? "" : "s"} from the countdown file (${input.timing.scrubs.map((scrub) => (scrub.canceledTZeroMs === undefined ? "a T-zero not known" : iso(scrub.canceledTZeroMs))).join(", ")}), which reports none; whether such an inference is an outcome is the maintainer's to answer, so they are kept in the account (scrubsNotPublished) and not in the file, and nothing is removed at liftoff.`;
  const fields: FieldAccount[] = [
    {
      field: "lifecycleState",
      value: decided.lifecycleState,
      from: "interpretTiming's liftoff, then lifecycle.ts's rule and the settings entry",
      why: decided.lifecycleWhy,
    },
    {
      field: "missionFileRevision",
      value: String(revisions.missionFile),
      from:
        input.revisions === undefined
          ? "FIRST_REVISIONS"
          : "the revisions given",
      why: "The publisher numbers revisions; nothing has published a generated mission, so the first.",
    },
    {
      field: "tZero, tZeroPrecision, hold, timingSource",
      value:
        timingLabel(decided.timing) +
        ("hold" in decided.timing
          ? `, held at ${String(decided.timing.hold.missionClockSeconds)} s`
          : ""),
      from: "interpretTiming's status",
      why: decided.timingWhy,
    },
    {
      field: "outcomes",
      value: "[]",
      from: "none",
      why: scrubText,
    },
    {
      field: "trajectoryFile",
      value:
        trajectoryFile === undefined
          ? "absent"
          : `${trajectoryFile.path}, revision ${String(trajectoryFile.revision)}, ${String(trajectoryFile.upgraded.length)} upgraded`,
      from: "publishMission over the kept record, at the revisions",
      why:
        built.withoutTrajectory.length === 0
          ? "The trajectory file built from the record."
          : `The trajectory file built from the record: it carries the events, and no trajectory for ${built.withoutTrajectory.join(", ")}, which the record gives no planned end point.`,
    },
    {
      field: "sourcesLastAnswered",
      value:
        Object.entries(sources.kept)
          .map(([source, ms]) => `${source} ${iso(ms)}`)
          .join("; ") || "none",
      from: "the sources' states (storedFetchedAt)",
      why:
        sources.left.length === 0
          ? "When each source the mission draws on last answered in the shape we rely on."
          : `When each source the mission draws on last answered in the shape we rely on; left out, as not known at the present: ${sources.left.join(", ")}.`,
    },
  ];
  const account: Account = {
    ...base,
    fields,
    projectChoices: [...choices],
    toAlert: alerts,
  };

  let text: string;
  let reread: MissionStatus;
  try {
    text = serializeStatusFile(status);
    reread = parseStatusFile(text);
  } catch (error) {
    return refused(
      input,
      "not-writable",
      `The library's writer refused the status composed for ${missionId}: ${messageOf(error)}`,
      account,
    );
  }
  const [trajectoryText, missionText] = built.files;
  const found = crossFileInconsistencies({
    mission: parseMissionFile(missionText.text),
    status: reread,
    trajectories: parseTrajectoryFile(trajectoryText.text),
    presentMs,
    ...(previous === null ? {} : { previousStatus: previous }),
  });
  if (found.length > 0) {
    return refused(
      input,
      "files-disagree",
      `The status composed for ${missionId} disagrees with its other files: ${found.map(({ path, message }) => `${path}: ${message}`).join("; ")}`,
      account,
    );
  }
  let endsAtMs: number | null = null;
  if (
    decided.lifecycleState === "Active" &&
    decided.timing.timingSource !== "none"
  ) {
    const override: LifecycleOverride | undefined =
      input.settings === null
        ? undefined
        : lifecycleOverrideOf(input.settings.lifecycle);
    endsAtMs =
      override?.kind === "keep-active"
        ? null
        : override?.kind === "end"
          ? override.endsAtMs
          : decided.timing.tZeroMs +
            flightsEndMissionClockSeconds(read.input.plan) * 1000;
  }
  return {
    outcome: "composed",
    missionId,
    status: reread,
    text,
    endsAtMs,
    names: {
      missionFile: { path: missionText.path, revision: revisions.missionFile },
      trajectoryFile: {
        path: trajectoryText.path,
        revision: revisions.trajectoryFile,
      },
    },
    account,
  };
}
