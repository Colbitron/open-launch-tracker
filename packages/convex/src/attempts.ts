/**
 * What recording a try, and then storing what it gave, do to a file's
 * state. Pure: the Convex mutations in convex/spacexRecords.ts store what
 * these return.
 *
 * A try is recorded before anything it gave is stored, in two steps:
 *
 * 1. `recordAttempt` applies the outcome: alerts, back-off, and a stop for
 *    a block or a rate-limit answer (unless the source counts its
 *    rate-limit answers in a row, `countRateLimits`). A refusal counts in whatever order
 *    answers arrive. Any other outcome counts only if no newer try has
 *    been recorded. For an answer with content to store, it leaves the
 *    store pending: the content is not yet the stored content.
 * 2. `finishStore` completes the pending store. Only then does the answer
 *    count as read, and its hash as the stored content. A store that
 *    failed, or that was begun and never finished (`unfinishedStore`),
 *    leaves the stored content as it was, so any later try of the same
 *    content reads and stores it again, and the maintainer is alerted.
 *
 * Of overlapping answers the newest request's content wins: an answer
 * older than the newest content recorded is stale and stores nothing, and
 * a pending store is superseded by any newer answer with content.
 */
import {
  afterStore,
  afterTry,
  afterTryBackoff,
  isRefusal,
  laterNotBefore,
  type AlertInstruction,
  type AlertState,
  type NewStop,
  type TryOutcome,
} from "./source-state";

const MINUTE = 60_000;

/**
 * A store pending for longer than this was begun and never finished: a
 * job's fetch is limited to 30 seconds and its stores take seconds, and
 * Convex runs an action at most once, never retrying it.
 */
export const UNFINISHED_STORE_MS = 10 * MINUTE;

/** A store begun and not yet finished. */
export interface PendingStore {
  triedAt: number;
  sha256: string;
  startedAt: number;
}

/** The part of a file's state that recording and storing change. */
export interface AttemptState {
  /** When the newest recorded request was started. */
  lastTriedAt: number | null;
  /** When the newest recorded request that gave content (a 2xx) was started. */
  contentTriedAt: number | null;
  lastOutcome: TryOutcome | null;
  /** When an answer last read in full and was stored. */
  lastGoodAt: number | null;
  /** When the stored data was last fetched. */
  storedFetchedAt: number | null;
  /** The request whose content is the stored data, once its store completed. */
  storedVersion: number | null;
  /** The SHA-256 of the stored content; set only by a store that completed. */
  storedSha256: string | null;
  /** The SHA-256 of the newest content recorded. */
  lastAnswerSha256: string | null;
  pendingStore: PendingStore | null;
  /**
   * A store in several steps that began at this try and has not completed,
   * or a one-mutation store whose `finishStore` did not run: the stored
   * records may not match `storedVersion`.
   */
  batchInProgress: number | null;
  lastStaleAt: number | null;
  consecutiveBadTries: number;
  notBefore: number | null;
  alertState: AlertState;
}

export interface Attempt {
  triedAt: number;
  answeredAt: number;
  outcome: TryOutcome;
  /** For a successful answer: its hash, and whether the job holds what it read, to store. */
  content: { sha256: string; haveValue: boolean } | null;
  /**
   * Set when recording the try with its raw body failed and this is the
   * second attempt, without the body: the outcome still counts, and the
   * content is not stored this time.
   */
  recordFailure: string | null;
  subject: string;
  sourceStopped: boolean;
  /**
   * Whether the source counts its rate-limit answers in a row instead of
   * stopping on the first (`afterSourceTry`), as Launch Library 2 does.
   */
  countRateLimits?: boolean;
  /** The longest `Retry-After` honored, if not `MAX_RETRY_AFTER_SECONDS`. */
  maxRetryAfterSeconds?: number;
}

export interface AttemptEffects {
  state: AttemptState;
  alerts: AlertInstruction[];
  stop: NewStop | null;
  /** Whether a newer try had already been recorded. */
  stale: boolean;
  /** Whether the job should now store what it read. */
  store: boolean;
}

export function recordAttempt(
  previous: AttemptState,
  attempt: Attempt,
): AttemptEffects {
  const { triedAt, answeredAt, outcome, content } = attempt;
  const stale = previous.lastTriedAt !== null && triedAt < previous.lastTriedAt;
  const staleContent =
    content !== null &&
    previous.contentTriedAt !== null &&
    triedAt < previous.contentTriedAt;
  const state: AttemptState = { ...previous };
  const alerts: AlertInstruction[] = [];
  let stop: NewStop | null = null;

  // A refusal that stops the source always counts; anything else only if
  // it is the newest.
  const stops =
    isRefusal(outcome) &&
    !(outcome.kind === "rateLimited" && attempt.countRateLimits === true);
  if (!stale || stops) {
    const after = afterTry(
      previous.alertState,
      outcome,
      answeredAt,
      attempt.subject,
      attempt.sourceStopped,
      attempt.countRateLimits,
    );
    state.alertState = after.state;
    alerts.push(...after.alerts);
    stop = after.stop;
  }
  if (stale) {
    state.lastStaleAt = answeredAt;
    // A server's request to wait counts in whatever order it arrives: the
    // later of the two not-before times is kept.
    const asked = afterTryBackoff(
      0,
      outcome,
      answeredAt,
      attempt.maxRetryAfterSeconds,
    ).notBefore;
    if (asked !== null) {
      state.notBefore = laterNotBefore(previous.notBefore, asked, outcome);
    }
  } else {
    const backoff = afterTryBackoff(
      previous.consecutiveBadTries,
      outcome,
      answeredAt,
      attempt.maxRetryAfterSeconds,
    );
    state.lastTriedAt = triedAt;
    state.consecutiveBadTries = backoff.badTries;
    // Only a successful read moves a not-before time earlier.
    state.notBefore = laterNotBefore(
      previous.notBefore,
      backoff.notBefore,
      outcome,
    );
  }

  let store = false;
  let settled = true;
  if (content !== null && !staleContent) {
    state.contentTriedAt = triedAt;
    state.lastAnswerSha256 = content.sha256;
    // Stored content counts only if no store of other content was begun
    // and left unfinished, which may have changed the records since.
    const alreadyStored =
      content.sha256 === previous.storedSha256 &&
      previous.batchInProgress === null;
    const readable = outcome.kind === "read" || outcome.kind === "partlyRead";
    if (readable && alreadyStored) {
      // The same content as the stored data: nothing to store.
      state.pendingStore = null;
      state.storedFetchedAt = answeredAt;
      if (!stale && outcome.kind === "read") state.lastGoodAt = answeredAt;
    } else if (readable && attempt.recordFailure === null) {
      // Stored only once `finishStore` confirms it; supersedes an older
      // pending store. Decided here, against what is stored now: a job that
      // took the content for unchanged, and so did not read it, reads it
      // when told to store it.
      state.pendingStore = {
        triedAt,
        sha256: content.sha256,
        startedAt: answeredAt,
      };
      store = true;
      settled = false;
    } else {
      // Nothing to store: a changed shape, or content not held.
      state.pendingStore = null;
    }
  }

  // Only content that was not stored makes a failed record a failure to store.
  const contentNotStored =
    attempt.recordFailure !== null &&
    content !== null &&
    !staleContent &&
    (outcome.kind === "read" || outcome.kind === "partlyRead") &&
    !(
      content.sha256 === previous.storedSha256 &&
      previous.batchInProgress === null
    );
  if (!stale && settled) {
    state.lastOutcome =
      contentNotStored && attempt.recordFailure !== null
        ? { kind: "notStored", reason: attempt.recordFailure }
        : outcome;
  }
  if (contentNotStored && attempt.recordFailure !== null) {
    const failed = afterStore(
      state.alertState,
      { stored: false, reason: attempt.recordFailure },
      answeredAt,
      attempt.subject,
    );
    state.alertState = failed.state;
    alerts.push(...failed.alerts);
  }
  return { state, alerts, stop, stale, store };
}

/** Whether the store begun by the try at `triedAt` may still write. */
export function storeStillWanted(
  state: Pick<AttemptState, "pendingStore">,
  triedAt: number,
): boolean {
  return state.pendingStore?.triedAt === triedAt;
}

/**
 * Completes, or fails, the store begun by the try at `triedAt`. Returns
 * `null` if that store was superseded.
 */
export function finishStore(
  previous: AttemptState,
  finish: {
    triedAt: number;
    at: number;
    outcome: Extract<TryOutcome, { kind: "read" | "partlyRead" }>;
    result: { stored: true } | { stored: false; reason: string };
    subject: string;
  },
): { state: AttemptState; alerts: AlertInstruction[] } | null {
  const pending = previous.pendingStore;
  if (pending?.triedAt !== finish.triedAt) return null;
  const state: AttemptState = { ...previous, pendingStore: null };
  const after = afterStore(
    previous.alertState,
    finish.result,
    finish.at,
    finish.subject,
  );
  state.alertState = after.state;
  const newest = previous.lastTriedAt === finish.triedAt;
  if (finish.result.stored) {
    state.storedVersion = finish.triedAt;
    state.storedFetchedAt = finish.at;
    // A partly read file is stored, but read again next time.
    // The stored hash always describes what the records hold: after a
    // partly read file they hold no whole answer's content, so it is
    // cleared, and the next readable answer, whatever it is, is stored.
    state.storedSha256 = finish.outcome.kind === "read" ? pending.sha256 : null;
    if (newest && finish.outcome.kind === "read") state.lastGoodAt = finish.at;
    if (newest) state.lastOutcome = finish.outcome;
  } else if (newest) {
    state.lastOutcome = { kind: "notStored", reason: finish.result.reason };
  }
  return { state, alerts: after.alerts };
}

/**
 * A store pending for longer than `UNFINISHED_STORE_MS`: the job that
 * began it was stopped. It is given up, the maintainer is alerted, and the
 * stored content stays as it was, so the next try of the same content
 * stores it. `null` when there is none.
 */
export function unfinishedStore(
  previous: AttemptState,
  nowMs: number,
  subject: string,
): { state: AttemptState; alerts: AlertInstruction[] } | null {
  const pending = previous.pendingStore;
  if (pending === null || nowMs - pending.startedAt <= UNFINISHED_STORE_MS) {
    return null;
  }
  const reason = `a store begun at ${new Date(pending.startedAt).toISOString()} never finished; the job was stopped before it could.`;
  const after = afterStore(
    previous.alertState,
    { stored: false, reason },
    nowMs,
    subject,
  );
  return {
    state: {
      ...previous,
      pendingStore: null,
      alertState: after.state,
      ...(previous.lastTriedAt === pending.triedAt
        ? { lastOutcome: { kind: "notStored" as const, reason } }
        : {}),
    },
    alerts: after.alerts,
  };
}
