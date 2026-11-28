/**
 * What the generation job keeps, as Convex validators the schema and its
 * functions share, and the step from a run's result to what is stored:
 * each input's identity and digest, and the reports cut to bounds that keep
 * a mission's document under Convex's 1 MiB.
 */
import { v, type Infer } from "convex/values";
import type {
  GenerationResult,
  KeptReport,
  MissionInputs,
  MissionResult,
} from "./upcoming";

/** At most this many reports are kept with a mission; the rest are counted. */
export const MAX_KEPT_REPORTS = 100;
/** A report's message is cut to this many characters. */
const MAX_MESSAGE = 1_000;
/** An entry's wording or time, kept with a report, is cut to this many characters. */
const MAX_ENTRY_TEXT = 300;
/**
 * A record whose text is larger than this many bytes is not kept: with
 * its reports it would not fit in one document. Generated records are tens
 * of kilobytes (sl-15-18's was 10,491 bytes).
 */
export const MAX_RECORD_BYTES = 800_000;

export const generationOutcomeValidator = v.union(
  v.literal("generated"),
  v.literal("refused"),
  v.literal("awaitingDetail"),
  v.literal("handWritten"),
);

export const keptReportValidator = v.object({
  code: v.string(),
  severity: v.union(
    v.literal("left-out"),
    v.literal("refused"),
    v.literal("note"),
  ),
  message: v.string(),
  entries: v.array(
    v.object({
      timeline: v.string(),
      entryId: v.number(),
      wording: v.string(),
      spacexTime: v.string(),
    }),
  ),
  vehicleIds: v.array(v.string()),
});

export const timingValidator = v.object({
  source: v.union(
    v.literal("countdown"),
    v.literal("launchLibrary2"),
    v.literal("none"),
  ),
  tZeroUtc: v.union(v.string(), v.null()),
  precision: v.union(v.string(), v.null()),
  /** The T-zero has come with no liftoff known: Launch Library 2's, or a paused countdown entry's. */
  pastStatedTZero: v.boolean(),
  why: v.array(v.string()),
});

const digest = { sha256: v.string() };

/**
 * What a mission was made from: the identity of each input in its store,
 * and the SHA-256 of its value as stored, as JSON; `null` for an input it
 * had none of. `data` is each file of the data folder the generator read.
 */
export const inputDigestsValidator = v.object({
  listEntry: v.union(v.object({ version: v.number(), ...digest }), v.null()),
  detail: v.union(
    v.object({ version: v.number(), changedAt: v.number(), ...digest }),
    v.null(),
  ),
  countdown: v.union(
    v.object({ version: v.number(), correlationId: v.string(), ...digest }),
    v.null(),
  ),
  launch: v.union(
    v.object({ launchId: v.string(), changedAt: v.number(), ...digest }),
    v.null(),
  ),
  overlay: v.union(v.object({ file: v.string(), ...digest }), v.null()),
  /**
   * The measured orbits rule 1 was given: how many, and the SHA-256 of
   * their documents, as JSON, in the order given; the record names the one
   * used (`targetOrbit.similarLaunch`). Optional: absent where none was
   * given, as for every mission whose link names no Starlink group.
   */
  measuredOrbits: v.optional(v.object({ count: v.number(), ...digest })),
  data: v.array(v.object({ file: v.string(), ...digest })),
  /** The matches were an earlier run's, the mission list having read only partly. */
  matchesHeld: v.boolean(),
  /**
   * When the mission list and the countdown file were last fetched, as
   * their states store it (`storedFetchedAt`), `null` where not known:
   * each input is read on its own, and only these show old data.
   */
  fetchedAt: v.object({
    missionList: v.union(v.number(), v.null()),
    countdown: v.union(v.number(), v.null()),
  }),
});

/**
 * What a run read and found, as the run's document keeps it besides what
 * the store adds (when it finished, each mission's outcome, the alerts).
 */
export const runSummaryFields = {
  runId: v.string(),
  startedAt: v.number(),
  presentMs: v.number(),
  missionList: v.object({
    version: v.number(),
    entries: v.number(),
    fetchedAt: v.union(v.number(), v.null()),
  }),
  listReadInFull: v.boolean(),
  countdown: v.union(
    v.object({
      version: v.number(),
      fetchedAt: v.union(v.number(), v.null()),
    }),
    v.null(),
  ),
  launches: v.number(),
  matching: v.object({
    held: v.boolean(),
    heldFrom: v.union(v.string(), v.null()),
    matches: v.array(v.object({ link: v.string(), launchId: v.string() })),
  }),
  pastTZero: v.array(v.object({ link: v.string(), tZeroUtc: v.string() })),
  otherRockets: v.array(
    v.object({ link: v.string(), vehicle: v.union(v.string(), v.null()) }),
  ),
  /** Each mission refused, with its refusing reports, each message cut to 1,000 characters. */
  refused: v.array(
    v.object({
      link: v.string(),
      reasons: v.array(v.object({ code: v.string(), message: v.string() })),
    }),
  ),
  /** Matching reasons not alerted because they are routine for now, and why. */
  matchingNotAlerted: v.array(
    v.object({ launchId: v.string(), reason: v.string(), why: v.string() }),
  ),
};

/** Why a run did not consider a mission whose row is kept, stamped on that row. */
export const notConsideredValidator = v.object({
  runId: v.string(),
  at: v.number(),
  presentMs: v.number(),
  reason: v.union(
    v.literal("liftedOff"),
    v.literal("statusNotUpcoming"),
    v.literal("otherRocket"),
    v.literal("notListed"),
  ),
  note: v.string(),
});

export type InputDigests = Infer<typeof inputDigestsValidator>;

/** A mission's latest result, kept whatever it was. */
export const latestResultValidator = v.object({
  runId: v.string(),
  at: v.number(),
  /** The present the run judged Upcoming against. */
  presentMs: v.number(),
  outcome: generationOutcomeValidator,
  timing: timingValidator,
  reports: v.array(keptReportValidator),
  /** How many reports were not kept, past `MAX_KEPT_REPORTS`. */
  reportsLeftOut: v.number(),
  inputs: inputDigestsValidator,
});

/** The latest record generated for a mission, kept until a later one replaces it. */
export const keptRecordValidator = v.object({
  /** The record as JSON, two spaces indented, with a final line break. */
  text: v.string(),
  sha256: v.string(),
  runId: v.string(),
  /** When a run first made this text, and when one last did. */
  firstMadeAt: v.number(),
  lastMadeAt: v.number(),
  timing: timingValidator,
  inputs: inputDigestsValidator,
});

/** One mission as a stored row: the result to keep, and the record text, when there is one. */
export interface StoredMissionResult {
  link: string;
  outcome: Infer<typeof generationOutcomeValidator>;
  timing: Infer<typeof timingValidator>;
  reports: Infer<typeof keptReportValidator>[];
  reportsLeftOut: number;
  inputs: InputDigests;
  record: { text: string; sha256: string } | null;
}

export const storedMissionResultValidator = v.object({
  link: v.string(),
  outcome: generationOutcomeValidator,
  timing: timingValidator,
  reports: v.array(keptReportValidator),
  reportsLeftOut: v.number(),
  inputs: inputDigestsValidator,
  record: v.union(v.object({ text: v.string(), sha256: v.string() }), v.null()),
});

/** The length of `text` in UTF-8, which src/'s types give no encoder for. */
function utf8Bytes(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 3)}...` : text;

/** The order reports are kept in: refusals first, then entries left out, then notes, each in the order made. */
const SEVERITY_ORDER: Readonly<Record<KeptReport["severity"], number>> = {
  refused: 0,
  "left-out": 1,
  note: 2,
};

function keptReports(reports: readonly KeptReport[]): {
  reports: KeptReport[];
  reportsLeftOut: number;
} {
  // A stable sort, so that the cap never cuts a refusal for a note.
  const ordered = [...reports].sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
  );
  return {
    reports: ordered.slice(0, MAX_KEPT_REPORTS).map((report) => ({
      ...report,
      message: cut(report.message, MAX_MESSAGE),
      entries: report.entries.map((entry) => ({
        ...entry,
        wording: cut(entry.wording, MAX_ENTRY_TEXT),
        spacexTime: cut(entry.spacexTime, MAX_ENTRY_TEXT),
      })),
    })),
    reportsLeftOut: Math.max(0, reports.length - MAX_KEPT_REPORTS),
  };
}

/** Each input's identity and the SHA-256 of its value as JSON. */
export async function inputDigests(
  inputs: MissionInputs,
  dataTexts: Readonly<Record<string, string>>,
  matchesHeld: boolean,
  sha256Hex: (text: string) => Promise<string>,
): Promise<InputDigests> {
  const of = (value: unknown) => sha256Hex(JSON.stringify(value));
  return {
    listEntry:
      inputs.listEntry === null
        ? null
        : {
            version: inputs.listEntry.version,
            sha256: await of(inputs.listEntry.value),
          },
    detail:
      inputs.detail === null
        ? null
        : {
            version: inputs.detail.version,
            changedAt: inputs.detail.changedAt,
            sha256: await of(inputs.detail.value),
          },
    countdown:
      inputs.countdown === null
        ? null
        : {
            version: inputs.countdown.version,
            correlationId: inputs.countdown.value.correlationId,
            sha256: await of(inputs.countdown.value),
          },
    launch:
      inputs.launch === null
        ? null
        : {
            launchId: inputs.launch.launchId,
            changedAt: inputs.launch.changedAt,
            sha256: await of(inputs.launch.value),
          },
    overlay:
      inputs.overlay === null
        ? null
        : {
            file: inputs.overlay.file,
            sha256: await sha256Hex(inputs.overlay.text),
          },
    ...(inputs.measuredOrbits === undefined
      ? {}
      : {
          measuredOrbits: {
            count: inputs.measuredOrbits.length,
            sha256: await of(inputs.measuredOrbits),
          },
        }),
    data: await Promise.all(
      Object.entries(dataTexts)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(async ([file, text]) => ({ file, sha256: await sha256Hex(text) })),
    ),
    matchesHeld,
    fetchedAt: inputs.fetchedAt,
  };
}

/**
 * A mission's result as it is stored. A record too large for a document is
 * not kept, and the mission is stored as refused, with the reason.
 */
export async function storedResult(
  mission: MissionResult,
  result: GenerationResult,
  dataTexts: Readonly<Record<string, string>>,
  sha256Hex: (text: string) => Promise<string>,
): Promise<StoredMissionResult> {
  let { outcome, recordText } = mission;
  const reports = [...mission.reports];
  if (recordText !== null && utf8Bytes(recordText) > MAX_RECORD_BYTES) {
    reports.push({
      code: "record-too-large",
      severity: "refused",
      message: `The record is larger than ${String(MAX_RECORD_BYTES)} bytes, which one document of the store cannot keep with its reports, so it is not kept.`,
      entries: [],
      vehicleIds: [],
    });
    outcome = "refused";
    recordText = null;
  }
  return {
    link: mission.link,
    outcome,
    timing: mission.timing,
    ...keptReports(reports),
    inputs: await inputDigests(
      mission.inputs,
      dataTexts,
      result.matching.held,
      sha256Hex,
    ),
    record:
      recordText === null
        ? null
        : { text: recordText, sha256: await sha256Hex(recordText) },
  };
}

const nullableVersion = v.union(v.number(), v.null());

/** The stored versions a run read, as the trigger keeps them (`SeenInputs` in trigger.ts). */
export const seenInputsValidator = v.object({
  missionList: nullableVersion,
  countdown: nullableVersion,
  details: v.array(v.object({ link: v.string(), version: nullableVersion })),
  launchLibrary2: v.object({
    upcoming: nullableVersion,
    previous: nullableVersion,
  }),
  dataSha256: v.string(),
  /**
   * When the newest measured orbit document was written (`madeAt`), `null`
   * for none. Optional: absent on the trigger's document written before it
   * was added, which reads as `null`.
   */
  measuredOrbits: v.optional(nullableVersion),
});

/** The trigger's one document (`TriggerState` in trigger.ts), with what a person reading it wants. */
export const triggerStateFields = {
  lastStartedAt: v.number(),
  lastFinishedAt: v.union(v.number(), v.null()),
  seen: v.union(seenInputsValidator, v.null()),
  clockDue: v.array(v.number()),
  liftoffDue: v.array(v.number()),
  /** Why the latest run was started, and what had changed. */
  lastReason: v.string(),
  lastChanged: v.array(v.string()),
  /** The run that last finished, by its id. */
  lastRunId: v.union(v.string(), v.null()),
};
