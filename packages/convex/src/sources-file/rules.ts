/**
 * The rules of the sources file, `v1/sources.json`: when each source last
 * answered, for the site's status page (README.md, "The sources file").
 * Pure: convex/sourcesFile.ts stores what these return and writes the file.
 *
 * What is kept. One small document for each source holds its record: when
 * it last gave an answer that read, when its job last found nothing to ask
 * (CelesTrak's and Horizons' jobs, which ask only when something is due),
 * and whether its newest answer changed shape; and one more, the state of
 * the file's writes. Each fetch job notes its source's record in the
 * mutation that records its try (`noteSource`), only while the switch is
 * on; a note that changes nothing writes nothing.
 *
 * When it is written. A note that changes the record asks for a write
 * `GATHER_MS` later, unless one is asked for already, so that what the
 * sources say in the next five minutes goes out in that one write: the
 * countdown file is read every 10 minutes between live windows and every
 * minute inside one, and SpaceX's mission details hourly for each mission,
 * at minutes of their own. A write makes the file from the records as they
 * then are, and puts it in the bucket only when its bytes differ from the
 * last ones R2 took.
 */
import type {
  SourceId,
  SourceRecord,
  SourcesState,
} from "@open-launch-tracker/flight-model";
import type { SpaceXFile } from "../spacex/spacex-file";

/** Must be exactly "on" for the sources file to be noted and written. */
export const SOURCES_FILE_PUBLISHING = "SOURCES_FILE_PUBLISHING";

/** Whether the sources file is switched on, or why not. */
export function sourcesFileSwitch(
  env: Readonly<Record<string, string | undefined>>,
): { on: true } | { on: false; reason: string } {
  return env[SOURCES_FILE_PUBLISHING] === "on"
    ? { on: true }
    : {
        on: false,
        reason: `${SOURCES_FILE_PUBLISHING} is not "on", so the sources file is neither noted nor written`,
      };
}

/** The sources file's path within the published area. */
export const SOURCES_FILE_PATH = "sources.json";

const MINUTE_MS = 60_000;

/**
 * How long a note waits for others before its write: 5 minutes. The status
 * page's judgment allows for it (packages/site/src/lib/source-state.ts,
 * `STATUS_PAGE_LAG_MS`), so a source read on time is never called late
 * for it. Shorter, the file is written more often for the same news
 * (README.md, "Its cost on the free plan" under "The sources file").
 */
export const GATHER_MS = 5 * MINUTE_MS;

/**
 * Answers that come faster than this are noted once in each step of it:
 * 5 minutes, on the clock's own steps (`worthNoting`). Only the countdown
 * file inside a live window, read every minute, and the vehicle tracker
 * come so fast; the status page judges each source on its cadence between
 * live windows, every 10 minutes for the countdown file, so a time up to
 * 5 minutes behind changes none of its states, and its note costs nothing
 * where it is not made. Every other source's answers are at least 5
 * minutes apart, and each is noted.
 */
export const NOTE_STEP_MS = 5 * MINUTE_MS;

/**
 * How long after each failure in a row a write is tried again: 1, 2, 5 and
 * 10 minutes, so that a write R2 did not answer, or a purge Cloudflare did
 * not take, is tried four more times over 18 minutes. After the fifth
 * failure in a row it is not tried again by itself: the next note asks for
 * a write as any note does, about every 10 minutes while the countdown
 * file is read, and a write that fails then is not retried either, until
 * one succeeds. So a failing month costs no more writes than a working
 * one (README.md, "Its cost on the free plan" under "The sources file").
 */
export const RETRY_DELAYS_MS: readonly number[] = [1, 2, 5, 10].map(
  (minutes) => minutes * MINUTE_MS,
);

/**
 * When to try a failed write again, after `failuresInARow` failures in a
 * row, this one included; `null` for never by itself, as after a failure
 * that is not worth trying again, or the fifth in a row.
 */
export function retryDelayMs(
  failuresInARow: number,
  retryable: boolean,
): number | null {
  if (!retryable || failuresInARow < 1) return null;
  return RETRY_DELAYS_MS[failuresInARow - 1] ?? null;
}

/**
 * Whether a request that failed may be tried again: one with no answer, a
 * server error or a 408, which R2 and Cloudflare may still have taken or
 * may take next time; never another 4xx, a refusal that the same request
 * would get again, as from a revoked token.
 */
export function failureRetryable(
  failure:
    | { readonly kind: "status"; readonly status: number }
    | { readonly kind: "networkFailure" },
): boolean {
  return (
    failure.kind === "networkFailure" ||
    failure.status >= 500 ||
    failure.status === 408
  );
}

/** One source's record, as stored. */
export interface StoredRecord {
  readonly source: SourceId;
  readonly lastAnsweredMs?: number;
  readonly lastNothingToAskMs?: number;
  readonly shapeChanged?: boolean;
}

/** What a fetch job says of its source after a try. */
export interface SourceNote {
  readonly source: SourceId;
  /**
   * When the source last gave an answer that read, as the job's state now
   * says; kept only if later than the one recorded, since a source with
   * several states (Launch Library 2's two queries, SpaceX's mission
   * details, one for each mission) answers in each of them.
   */
  readonly answeredMs?: number | null;
  /** When the job ran and found nothing to ask; kept only if later. */
  readonly nothingToAskMs?: number;
  /**
   * Whether this try's answer changed shape; the newest try's stands, and
   * `undefined` leaves it as it was.
   */
  readonly shapeChanged?: boolean | undefined;
}

/** A source's record with a note taken in, and whether anything changed. */
export function withNote(
  before: StoredRecord | undefined,
  note: SourceNote,
): { record: StoredRecord; changed: boolean } {
  const held = before ?? { source: note.source };
  const record: StoredRecord = {
    source: note.source,
    ...laterOf("lastAnsweredMs", held.lastAnsweredMs, note.answeredMs),
    ...laterOf(
      "lastNothingToAskMs",
      held.lastNothingToAskMs,
      note.nothingToAskMs,
    ),
    ...((note.shapeChanged ?? held.shapeChanged) === true
      ? { shapeChanged: true }
      : {}),
  };
  // A source first noted with nothing to say, as a try that failed, has
  // no record yet, and keeps none.
  const changed =
    record.lastAnsweredMs !== held.lastAnsweredMs ||
    record.lastNothingToAskMs !== held.lastNothingToAskMs ||
    (record.shapeChanged === true) !== (held.shapeChanged === true);
  return { record, changed };
}

function laterOf<K extends "lastAnsweredMs" | "lastNothingToAskMs">(
  key: K,
  held: number | undefined,
  given: number | null | undefined,
): Partial<Record<K, number>> {
  const later =
    given === undefined || given === null
      ? held
      : held === undefined
        ? given
        : Math.max(held, given);
  return later === undefined
    ? {}
    : ({ [key]: later } as Partial<Record<K, number>>);
}

/** The state the file is written from. */
export function sourcesStateOf(records: readonly StoredRecord[]): SourcesState {
  const sources: Partial<Record<SourceId, SourceRecord>> = {};
  for (const { source, ...record } of records) sources[source] = record;
  return { sources };
}

/**
 * Whether a note should ask for a write at `nowMs`, given the one asked
 * for: none is, or its time has come, so that it is under way, done, or
 * lost, as when the switch was off when it fell due. A note during a write
 * asks for the next, which carries what the note changed.
 */
export function writeWanted(writeDueAt: number | null, nowMs: number): boolean {
  return writeDueAt === null || writeDueAt <= nowMs;
}

/**
 * Whether an answer at `answeredMs` is worth a note, after one at
 * `previousMs` of the same state: it is the first, or it is in a later
 * step of {@link NOTE_STEP_MS} on the clock.
 */
export function worthNoting(
  previousMs: number | null,
  answeredMs: number | null,
): boolean {
  if (answeredMs === null || answeredMs === previousMs) return false;
  return (
    previousMs === null ||
    Math.floor(answeredMs / NOTE_STEP_MS) !==
      Math.floor(previousMs / NOTE_STEP_MS)
  );
}

/** Each SpaceX file's source, as a status file names it. */
export const SPACEX_FILE_SOURCES: Readonly<Record<SpaceXFile, SourceId>> = {
  countdown: "spacex-countdown",
  missionList: "spacex-mission-list",
  missionDetail: "spacex-mission-detail",
  vehicleTracker: "spacex-vehicle-tracker",
};

/**
 * What a try's outcome says of the source's shape: changed for an answer
 * that changed shape, its usual shape for one that read, and nothing for
 * any other try, such as a timeout, which leaves the newest answer's
 * standing.
 */
export function shapeOfTry(kind: string): boolean | undefined {
  if (kind === "shapeChanged") return true;
  if (kind === "read" || kind === "partlyRead") return false;
  return undefined;
}

/**
 * Whether a CelesTrak try's outcome is an answer, for the status page: one
 * that read, and CelesTrak's 404, "No GP data found", which is CelesTrak
 * answering that a launch has no element sets (it stops the source, as its
 * policy asks, but the source did answer).
 */
export function celesTrakAnswered(kind: string): boolean {
  return kind === "read" || kind === "partlyRead" || kind === "notFound";
}

/**
 * A Horizons run whose answers were read (`lastRun.result`): its first
 * request alone, when the solution is unchanged, or its tables too.
 */
export const HORIZONS_RUNS_READ: ReadonlySet<string> = new Set([
  "unchanged",
  "changed",
  "notStored",
]);
