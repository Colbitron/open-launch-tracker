/**
 * The state of a source's file after each try, and the rules that follow
 * from "Rules for every source" in docs/spec/data-sources.md:
 *
 * - What each answer means (`classifyStatus`, `outcomeOfRead`).
 * - Whether a job may make its request (`jobGate`).
 * - Stop on a block, a rate-limit response or a request to stop, and alert
 *   the maintainer: a block or a rate-limit answer stops the whole source until
 *   the maintainer clears it (`afterTry` returns the stop). For a source that
 *   counts its rate-limit answers, Launch Library 2, only the third in a row
 *   across its files does (`afterSourceTry`).
 * - Alerts: once per condition, with conditions of different classes kept
 *   apart, a condition that returns soon after recovering counted on its
 *   earlier alert, and a daily cap per file (`afterTry`, `afterStore`).
 * - Back-off after repeated bad tries, and `Retry-After` (`backoff`,
 *   `afterTryBackoff`).
 * - Soft blocks: three in a row across a source's files stop the source
 *   like a block (`afterSourceTry`), and so do three rate-limit answers in a
 *   row for a source that counts them.
 *
 * Pure: the Convex functions store what these return.
 */
import type { ReadResult, ShapeDifference } from "./read-result";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How many failed tries in a row make a failure worth an alert. */
export const FAILURES_BEFORE_ALERT = 3;
/** At most this many groups of differences are kept with an outcome. */
export const MAX_STORED_DIFFERENCES = 20;
/**
 * A condition that returns within this time of closing reopens its earlier
 * alert, counted, rather than raising a new one.
 */
export const REOPEN_WINDOW_MS = 6 * HOUR;
/**
 * At most this many alert rows are created per subject (a file, one
 * mission's detail, or the source itself) per UTC day; the next creates
 * one "too many" row and the rest that day create none (`capAlert`).
 */
export const MAX_NEW_ALERTS_PER_DAY = 10;
/** A `Retry-After` asking for longer than this is honored only this long. */
export const MAX_RETRY_AFTER_SECONDS = 30 * 60;
const MAX_LOCATION_LENGTH = 200;

/** What one try gave. Stored as a file's last outcome. */
export type TryOutcome =
  /** The answer had the shape we rely on. */
  | { kind: "read" }
  /** Some entries read; the rest are described. */
  | {
      kind: "partlyRead";
      entriesNotRead: number;
      differences: ShapeDifference[];
      differencesNotKept: number;
    }
  /** Something we rely on changed; nothing is stored. */
  | {
      kind: "shapeChanged";
      differences: ShapeDifference[];
      differencesNotKept: number;
    }
  /**
   * A success that cannot be read: not UTF-8, an HTML page (or other
   * markup), not JSON, too large, or not a JSON value.
   */
  | {
      kind: "unusable";
      cause: "notUtf8" | "html" | "notJson" | "tooLarge" | "reader";
      reason: string;
    }
  /** HTTP 404 or 410. */
  | { kind: "notFound"; status: number }
  /** HTTP 3xx. Redirects are never followed. */
  | { kind: "redirected"; status: number; location: string | null }
  /** HTTP 429. */
  | { kind: "rateLimited"; status: number; retryAfterSeconds: number | null }
  /** HTTP 401, 403 or 451: the source refuses us. */
  | { kind: "blocked"; status: number }
  /** HTTP 5xx. */
  | { kind: "serverError"; status: number; retryAfterSeconds: number | null }
  /** Any other answer that is not a success, such as 400. */
  | { kind: "otherStatus"; status: number }
  /** No complete answer: a refused connection, a timeout or a broken body. */
  | { kind: "networkFailure"; reason: string }
  /** The answer read, but storing what it gave failed. */
  | { kind: "notStored"; reason: string };

export type TryOutcomeKind = TryOutcome["kind"];

type StatusOutcome = Extract<
  TryOutcome,
  {
    kind:
      | "notFound"
      | "redirected"
      | "rateLimited"
      | "blocked"
      | "serverError"
      | "otherStatus";
  }
>;

/**
 * What an HTTP status means before any body is read. Only a success (2xx)
 * goes on to a reader. `retryAfter` and `location` are the headers as
 * received; only a bounded number of seconds and a bounded address are kept.
 */
export function classifyStatus(
  status: number,
  headers: { retryAfter: string | null; location: string | null },
  nowMs: number,
): "success" | StatusOutcome {
  if (status >= 200 && status < 300) return "success";
  if (status >= 300 && status < 400) {
    return {
      kind: "redirected",
      status,
      location: boundedText(headers.location, MAX_LOCATION_LENGTH),
    };
  }
  if (status === 404 || status === 410) return { kind: "notFound", status };
  if (status === 429) {
    return {
      kind: "rateLimited",
      status,
      retryAfterSeconds: parseRetryAfter(headers.retryAfter, nowMs),
    };
  }
  if (status === 401 || status === 403 || status === 451)
    return { kind: "blocked", status };
  if (status >= 500 && status < 600) {
    return {
      kind: "serverError",
      status,
      retryAfterSeconds: parseRetryAfter(headers.retryAfter, nowMs),
    };
  }
  return { kind: "otherStatus", status };
}

const HTTP_DATE =
  /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * A `Retry-After` as whole seconds from now: either form the header allows
 * (a number of seconds, or an HTTP date), or `null` for anything else. At
 * most 30 days, so nothing unbounded is kept.
 */
export function parseRetryAfter(
  header: string | null,
  nowMs: number,
): number | null {
  if (header === null) return null;
  const value = header.trim();
  let seconds: number;
  if (/^\d{1,10}$/.test(value)) seconds = Number(value);
  else if (HTTP_DATE.test(value)) {
    const at = Date.parse(value);
    if (Number.isNaN(at)) return null;
    seconds = Math.ceil((at - nowMs) / SECOND);
  } else return null;
  return Math.min(Math.max(seconds, 0), 30 * 24 * 3600);
}

/** Printable ASCII only, cut to `max` characters, or `null`. */
function boundedText(value: string | null, max: number): string | null {
  if (value === null) return null;
  const printable = value.replace(/[^\x20-\x7E]/g, "?");
  return printable.length > max ? `${printable.slice(0, max)}…` : printable;
}

/** A UTF-16 surrogate without its other half. */
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** `value` with any lone surrogate replaced, so Convex can store it. */
export function toWellFormed(value: string): string {
  return value.replace(LONE_SURROGATE, "�");
}

/** The outcome of a successful answer that a reader looked at. */
export function outcomeOfRead(
  result: ReadResult<unknown>,
): Extract<
  TryOutcome,
  { kind: "read" | "partlyRead" | "shapeChanged" | "unusable" }
> {
  switch (result.outcome) {
    case "read":
      return { kind: "read" };
    case "partlyRead":
      return {
        kind: "partlyRead",
        entriesNotRead: result.entriesNotRead,
        ...keptDifferences(result.differences),
      };
    case "shapeChanged":
      return { kind: "shapeChanged", ...keptDifferences(result.differences) };
    case "unusable":
      return {
        kind: "unusable",
        cause: "reader",
        reason: toWellFormed(result.reason),
      };
  }
}

/** A shape change found before any request, such as a `link` that cannot be fetched. */
export function shapeChangedOutcome(
  differences: readonly ShapeDifference[],
): Extract<TryOutcome, { kind: "shapeChanged" }> {
  return { kind: "shapeChanged", ...keptDifferences(differences) };
}

function keptDifferences(differences: readonly ShapeDifference[]): {
  differences: ShapeDifference[];
  differencesNotKept: number;
} {
  return {
    differences: differences
      .slice(0, MAX_STORED_DIFFERENCES)
      .map((difference) => ({
        pattern: toWellFormed(difference.pattern),
        firstPath: toWellFormed(difference.firstPath),
        occurrences: difference.occurrences,
        expected: toWellFormed(difference.expected),
        found: toWellFormed(difference.found),
        message: toWellFormed(difference.message),
      })),
    differencesNotKept: Math.max(
      0,
      differences.length - MAX_STORED_DIFFERENCES,
    ),
  };
}

// ---- Fetch settings and the gate before a request ----

/** The fetching settings, or why fetching may not happen. */
export type FetchSettings =
  | { enabled: true; baseUrl: string; userAgent: string }
  | { enabled: false; reason: string };

/** A source's stop, as stored. */
export interface SourceStop {
  stoppedAt: number;
  reason: string;
  /** When the maintainer cleared it; `null` while it is in place. */
  clearedAt: number | null;
}

/** Whether a stop is in place. */
export function isStopped(stop: SourceStop | null): boolean {
  return stop !== null && stop.clearedAt === null;
}

/** Whether the planner may schedule, or a job may request, at all. */
export function mayFetch(
  settings: FetchSettings,
  stop: SourceStop | null,
): { may: true } | { may: false; reason: string } {
  if (!settings.enabled) return { may: false, reason: settings.reason };
  if (stop !== null && isStopped(stop)) {
    return {
      may: false,
      reason: `stopped since ${new Date(stop.stoppedAt).toISOString()} until the maintainer clears it: ${stop.reason}`,
    };
  }
  return { may: true };
}

/**
 * Whether a job makes its request now: fetching is on, the source is not
 * stopped, and a read meant for the last three seconds is still wanted.
 * Checked when the job runs, not when it was scheduled.
 */
export function jobGate(
  settings: FetchSettings,
  stop: SourceStop | null,
  finalRead: { wanted: boolean } | null,
  notBefore: number | null,
  nowMs: number,
):
  | { go: true; baseUrl: string; userAgent: string }
  | { go: false; reason: string } {
  const permission = mayFetch(settings, stop);
  if (!permission.may) return { go: false, reason: permission.reason };
  if (!settings.enabled) return { go: false, reason: settings.reason };
  const until = effectiveNotBefore(notBefore, nowMs);
  if (until !== null && nowMs < until) {
    return {
      go: false,
      reason: `The file is not to be requested before ${new Date(until).toISOString()}, as its Retry-After asked.`,
    };
  }
  if (finalRead !== null && !finalRead.wanted) {
    return {
      go: false,
      reason:
        "A read in the last three seconds is no longer wanted: T-zero has changed, a hold began, or the file is failing.",
    };
  }
  return { go: true, baseUrl: settings.baseUrl, userAgent: settings.userAgent };
}

// ---- Back-off ----

/**
 * A file's not-before time as it may be believed: one further ahead than
 * the longest `Retry-After` honored (`maxRetryAfterSeconds`, the same the
 * source's `afterTryBackoff` is given) cannot have come from one, so the
 * clock must have jumped back, and it is ignored (and then corrected).
 */
export function effectiveNotBefore(
  notBefore: number | null,
  nowMs: number,
  maxRetryAfterSeconds = MAX_RETRY_AFTER_SECONDS,
): number | null {
  if (notBefore === null) return null;
  // A minute of leeway, so a value written at the ceiling survives a
  // reader whose clock is a little behind the writer's.
  return notBefore - nowMs > maxRetryAfterSeconds * SECOND + MINUTE
    ? null
    : notBefore;
}

/**
 * The not-before time after a try: a successful read clears it; any other
 * try keeps the later of the stored one and the one it asks for (each
 * already under the ceiling), in whatever order tries are recorded.
 */
export function laterNotBefore(
  stored: number | null,
  asked: number | null,
  outcome: TryOutcome,
): number | null {
  if (outcome.kind === "read" || outcome.kind === "partlyRead") return asked;
  if (stored === null) return asked;
  return asked === null ? stored : Math.max(stored, asked);
}

/**
 * Whether an outcome is the source refusing us: it stops the source, or for
 * a rate-limit answer counted across the source (`afterSourceTry`) counts
 * towards a stop, in whatever order it arrives.
 */
export function isRefusal(outcome: TryOutcome): boolean {
  return outcome.kind === "rateLimited" || outcome.kind === "blocked";
}

// ---- Soft blocks ----

/** Soft blocks in a row, across a source's files, that stop the source. */
export const SOFT_BLOCKS_BEFORE_STOP = 3;
/** Rate-limit answers in a row, across a source's files, that stop a source that counts them. */
export const RATE_LIMITS_BEFORE_STOP = 3;

/**
 * A soft block: a redirect, or an HTML page sent as a success, either of
 * which a site may use to refuse a caller without saying so.
 */
export function isSoftBlock(outcome: TryOutcome): boolean {
  return (
    outcome.kind === "redirected" ||
    (outcome.kind === "unusable" && outcome.cause === "html")
  );
}

/**
 * What a source keeps to count its soft blocks in a row, and its rate-limit
 * answers in a row if it counts them, by when each request was started, so
 * that the count is the same in whatever order answers are recorded.
 */
export interface SoftBlockCount {
  /**
   * Answers requested at or before this do not count: the maintainer's
   * latest clear of a stop, or the start of the newest request that read
   * (`read` or `partlyRead`) as last seen when an answer was counted.
   */
  countFrom: number | null;
  /**
   * When each of the newest soft blocks requested after `countFrom` was
   * started, oldest first; at most `SOFT_BLOCKS_BEFORE_STOP`.
   */
  softBlocks: number[];
  /**
   * Likewise for rate-limit answers, at most `RATE_LIMITS_BEFORE_STOP`;
   * absent until one is counted.
   */
  rateLimits?: number[];
}

export const NO_SOFT_BLOCKS: SoftBlockCount = {
  countFrom: null,
  softBlocks: [],
};

/** The count from `from` on: nothing requested at or before it counts. */
export function softBlocksFrom(
  previous: SoftBlockCount,
  from: number,
): SoftBlockCount {
  const countFrom =
    previous.countFrom === null ? from : Math.max(previous.countFrom, from);
  const after = (at: number) => at > countFrom;
  return {
    countFrom,
    softBlocks: previous.softBlocks.filter(after),
    ...(previous.rateLimits && {
      rateLimits: previous.rateLimits.filter(after),
    }),
  };
}

/**
 * Applies one try of any of a source's files to its soft-block count and,
 * with `countRateLimits`, its rate-limit count. `newestReadAt` is the start
 * of the newest request of any of its files that read (`read` or
 * `partlyRead`): answers requested at or before it do not count, so a
 * successful read resets both counts without writing them. A soft block
 * counts, and a rate-limit answer when the source counts them; anything
 * else, a network failure or a 5xx included, neither counts nor resets,
 * and leaves the count unchanged (the same object). The third soft block,
 * or the third rate-limit answer, requested after the newest successful
 * read stops the source, as a block does, with one alert, unless it is
 * already stopped. Because the count is by request time, an answer recorded
 * late counts as if it had arrived in order: an old read does not reset a
 * count of newer answers, and an old answer does not count after a newer
 * read.
 */
export function afterSourceTry(
  previous: SoftBlockCount,
  newestReadAt: number | null,
  outcome: TryOutcome,
  triedAt: number,
  subject: string,
  sourceStopped: boolean,
  countRateLimits = false,
): {
  count: SoftBlockCount;
  stop: NewStop | null;
  alert: AlertInstruction | null;
} {
  const unchanged = { count: previous, stop: null, alert: null };
  const counted = isSoftBlock(outcome)
    ? "softBlocks"
    : countRateLimits && outcome.kind === "rateLimited"
      ? "rateLimits"
      : null;
  if (counted === null) return unchanged;
  const from =
    newestReadAt === null ? previous : softBlocksFrom(previous, newestReadAt);
  if (from.countFrom !== null && triedAt <= from.countFrom) {
    return unchanged;
  }
  const limit =
    counted === "softBlocks"
      ? SOFT_BLOCKS_BEFORE_STOP
      : RATE_LIMITS_BEFORE_STOP;
  const inARow = [...(from[counted] ?? []), triedAt]
    .sort((a, b) => a - b)
    .slice(-limit);
  const rateLimits = counted === "rateLimits" ? inARow : from.rateLimits;
  const count: SoftBlockCount = {
    countFrom: from.countFrom,
    softBlocks: counted === "softBlocks" ? inARow : from.softBlocks,
    ...(rateLimits && { rateLimits }),
  };
  if (inARow.length < limit || sourceStopped) {
    return { ...unchanged, count };
  }
  const [kind, what] =
    counted === "softBlocks"
      ? ([
          "softBlocked",
          "soft blocks in a row (a redirect, or an HTML page sent as a success)",
        ] as const)
      : (["rateLimited", "rate-limit answers in a row"] as const);
  const message = `${subject}: ${describeOutcome(outcome).replace(/\.$/, "")}. That is ${String(limit)} ${what} across this source's files, with no successful read between them. Fetching from this source has stopped until the maintainer clears the stop.`;
  return {
    count,
    stop: { reason: message },
    alert: { op: "raise", key: `${kind}:${String(triedAt)}`, kind, message },
  };
}

/** The outcomes that leave a file's cadence alone. */
const GOOD_KINDS = new Set<TryOutcomeKind>(["read", "partlyRead", "notStored"]);

/**
 * The back-off after `badTries` tries in a row that gave no usable answer:
 * none for the first two, then 2, 4 and 8 minutes, at most 10 minutes; at
 * most 2 minutes inside a live window, where the countdown file is the
 * timing source and a minute of a hold matters.
 */
export function backoff(badTries: number, inLiveWindow: boolean): number {
  if (badTries < FAILURES_BEFORE_ALERT) return 0;
  const ceiling = inLiveWindow ? 2 * MINUTE : 10 * MINUTE;
  return Math.min(2 ** (badTries - 2) * MINUTE, ceiling);
}

/**
 * The bad tries in a row and the time before which the file is not tried
 * again, after one try. A good answer clears both; a `Retry-After` is
 * honored up to `maxRetryAfterSeconds`, `MAX_RETRY_AFTER_SECONDS` unless
 * the source says otherwise.
 */
export function afterTryBackoff(
  badTries: number,
  outcome: TryOutcome,
  atMs: number,
  maxRetryAfterSeconds = MAX_RETRY_AFTER_SECONDS,
): { badTries: number; notBefore: number | null } {
  if (GOOD_KINDS.has(outcome.kind)) return { badTries: 0, notBefore: null };
  const retryAfter =
    "retryAfterSeconds" in outcome ? outcome.retryAfterSeconds : null;
  return {
    badTries: badTries + 1,
    notBefore:
      retryAfter === null || retryAfter === 0
        ? null
        : atMs + Math.min(retryAfter, maxRetryAfterSeconds) * SECOND,
  };
}

// ---- Alerts ----

export type AlertKind =
  | "failing"
  | "rateLimited"
  | "blocked"
  | "shapeChanged"
  | "partlyRead"
  | "unusable"
  | "notStored"
  | "recovered"
  | "tooMany"
  /** Three soft blocks in a row stopped the source (`afterSourceTry`). */
  | "softBlocked";

/**
 * Conditions of different classes are open at the same time and alerted
 * apart: a file can be failing while its last answer's shape change is
 * still open.
 */
export type ConditionClass = "failure" | "refusal" | "answer" | "store";

/** A condition the maintainer has been alerted to and not yet told is over. */
export interface OpenCondition {
  conditionClass: ConditionClass;
  kind: Exclude<AlertKind, "recovered" | "tooMany" | "softBlocked">;
  /** Identifies the condition: what kind, and what differs. Nothing volatile. */
  signature: string;
  since: number;
  /** Whether it returned within the reopen window; its recovery is then counted too. */
  reopened: boolean;
}

/** A condition closed recently, which reopens its alert if it returns. */
export interface ClosedCondition {
  key: string;
  closedAt: number;
}

/** What a file's state carries from one try to the next for alerting. */
export interface AlertState {
  consecutiveFailures: number;
  open: OpenCondition[];
  recentlyClosed: ClosedCondition[];
}

export const NO_ALERT_STATE: AlertState = {
  consecutiveFailures: 0,
  open: [],
  recentlyClosed: [],
};

/**
 * An alert to store. `raise` adds one; `repeat` counts another occurrence
 * on the latest alert with the same `key` (adding one if there is none) and
 * offers it for delivery again.
 */
export interface AlertInstruction {
  op: "raise" | "repeat";
  /** Identifies the condition within its file. */
  key: string;
  kind: AlertKind;
  message: string;
}

/** A stop to store for the source. */
export interface NewStop {
  reason: string;
}

const conditionKey = (condition: OpenCondition) =>
  `${condition.conditionClass}:${condition.signature}`;

/** Builds up one try's changes to an alert state. */
class Alerting {
  readonly alerts: AlertInstruction[] = [];
  state: AlertState;

  constructor(
    previous: AlertState,
    readonly at: number,
    readonly subject: string,
  ) {
    this.state = {
      ...previous,
      open: [...previous.open],
      recentlyClosed: previous.recentlyClosed.filter(
        (closed) => at - closed.closedAt < REOPEN_WINDOW_MS,
      ),
    };
  }

  openOf(conditionClass: ConditionClass): OpenCondition | undefined {
    return this.state.open.find(
      (condition) => condition.conditionClass === conditionClass,
    );
  }

  /** Opens a condition, raising its alert or counting it on the earlier one. */
  open(
    condition: Omit<OpenCondition, "since" | "reopened">,
    message: string,
  ): void {
    const key = conditionKey({ ...condition, since: 0, reopened: false });
    const recent = this.state.recentlyClosed.some(
      (closed) => closed.key === key,
    );
    this.state.open = [
      ...this.state.open.filter(
        (open) => open.conditionClass !== condition.conditionClass,
      ),
      { ...condition, since: this.at, reopened: recent },
    ];
    this.state.recentlyClosed = this.state.recentlyClosed.filter(
      (closed) => closed.key !== key,
    );
    this.alerts.push({
      op: recent ? "repeat" : "raise",
      key,
      kind: condition.kind,
      message,
    });
  }

  /** Closes the open condition of a class; `recovery` says so to the maintainer. */
  close(conditionClass: ConditionClass, recovery: string | null): void {
    const condition = this.openOf(conditionClass);
    if (!condition) return;
    this.state.open = this.state.open.filter((open) => open !== condition);
    const key = conditionKey(condition);
    this.state.recentlyClosed = [
      ...this.state.recentlyClosed.filter((closed) => closed.key !== key),
      { key, closedAt: this.at },
    ].slice(-10);
    if (recovery === null) return;
    this.alerts.push({
      op: condition.reopened ? "repeat" : "raise",
      key: `${key}:recovered`,
      kind: "recovered",
      message: `${this.subject}: ${recovery}, after ${describeCondition(condition.kind)} since ${new Date(condition.since).toISOString()}.`,
    });
  }
}

/**
 * Applies one try's outcome to a file's alert state.
 *
 * `subject` names the file for the maintainer, such as "SpaceX countdown file".
 * `sourceStopped` says whether the source was already stopped when this
 * outcome was recorded (a try that was under way when another file was
 * refused): a second refusal then neither stops nor alerts again. With
 * `countRateLimits` (Launch Library 2's rules), a rate-limit answer stops
 * nothing here, as the source's count of them in a row decides
 * (`afterSourceTry`); it counts as a failed try of the file instead, so a
 * file refused again and again while another reads is still alerted as
 * failing. With it, no failure raises that alert while the source is
 * stopped, the try that stopped it included: the stop has its own.
 *
 * A `notStored` outcome is not handled here but by `afterStore`, which is
 * called after the attempt is recorded.
 */
export function afterTry(
  previous: AlertState,
  outcome: TryOutcome,
  at: number,
  subject: string,
  sourceStopped: boolean,
  countRateLimits = false,
): { state: AlertState; alerts: AlertInstruction[]; stop: NewStop | null } {
  const alerting = new Alerting(previous, at, subject);
  let stop: NewStop | null = null;
  const alertFailing = !(countRateLimits && sourceStopped);
  const failed = (alert: boolean) => {
    const failures = previous.consecutiveFailures + 1;
    alerting.state.consecutiveFailures = failures;
    if (
      alert &&
      failures >= FAILURES_BEFORE_ALERT &&
      !alerting.openOf("failure")
    ) {
      alerting.open(
        { conditionClass: "failure", kind: "failing", signature: "failing" },
        `${subject}: ${String(failures)} tries in a row failed; the last gave ${describeOutcome(outcome)}. The last good data is kept.`,
      );
    }
  };
  switch (outcome.kind) {
    case "read":
      alerting.state.consecutiveFailures = 0;
      for (const conditionClass of ["failure", "refusal", "answer"] as const) {
        alerting.close(conditionClass, "read again in the shape we rely on");
      }
      break;
    case "rateLimited":
    case "blocked": {
      if (outcome.kind === "rateLimited" && countRateLimits) {
        failed(alertFailing);
        break;
      }
      if (sourceStopped) break;
      const message = `${subject}: ${describeOutcome(outcome)}. Fetching from this source has stopped until the maintainer clears the stop.`;
      alerting.open(
        {
          conditionClass: "refusal",
          kind: outcome.kind,
          signature: outcome.kind,
        },
        message,
      );
      stop = { reason: message };
      break;
    }
    case "notFound":
    case "redirected":
    case "serverError":
    case "otherStatus":
    case "networkFailure":
      failed(alertFailing);
      break;
    case "partlyRead":
    case "shapeChanged":
    case "unusable": {
      alerting.state.consecutiveFailures = 0;
      alerting.close("failure", "answers again");
      const signature = shapeSignature(outcome);
      const open = alerting.openOf("answer");
      if (open?.signature === signature) break;
      // A different change replaces the open one without a recovery.
      alerting.close("answer", null);
      alerting.open(
        { conditionClass: "answer", kind: outcome.kind, signature },
        `${subject}: ${describeOutcome(outcome)}`,
      );
      break;
    }
    case "notStored":
      break;
  }
  return { state: alerting.state, alerts: alerting.alerts, stop };
}

/** Applies the result of storing what an answer gave. */
export function afterStore(
  previous: AlertState,
  result: { stored: true } | { stored: false; reason: string },
  at: number,
  subject: string,
): { state: AlertState; alerts: AlertInstruction[] } {
  const alerting = new Alerting(previous, at, subject);
  if (result.stored) {
    alerting.close("store", "stored again");
  } else if (!alerting.openOf("store")) {
    alerting.open(
      { conditionClass: "store", kind: "notStored", signature: "notStored" },
      `${subject}: the answer read, but storing it failed, so the last good data is kept: ${result.reason}`,
    );
  }
  return { state: alerting.state, alerts: alerting.alerts };
}

/**
 * Two answers with the same signature describe the same condition. Counts,
 * sizes and what a field held are left out, so a repeated change is one
 * condition however its details vary.
 */
function shapeSignature(
  outcome: Extract<
    TryOutcome,
    { kind: "partlyRead" | "shapeChanged" | "unusable" }
  >,
): string {
  if (outcome.kind === "unusable") return `unusable ${outcome.cause}`;
  return [
    outcome.kind,
    ...outcome.differences
      .map((difference) => `${difference.pattern} ${difference.expected}`)
      .sort(),
  ].join("\n");
}

function describeCondition(kind: OpenCondition["kind"]): string {
  switch (kind) {
    case "failing":
      return "failing repeatedly";
    case "rateLimited":
      return "a rate-limit answer";
    case "blocked":
      return "a block";
    case "shapeChanged":
      return "a changed shape";
    case "partlyRead":
      return "reading only partly";
    case "unusable":
      return "unusable answers";
    case "notStored":
      return "failing to store";
  }
}

/** One line for the maintainer describing an outcome. */
export function describeOutcome(outcome: TryOutcome): string {
  switch (outcome.kind) {
    case "read":
      return "read";
    case "partlyRead":
      return `partly read: ${String(outcome.entriesNotRead)} entries left out. ${differenceLines(outcome)}`;
    case "shapeChanged":
      return `changed shape; the last good data is kept. ${differenceLines(outcome)}`;
    case "unusable":
      return `unusable; the last good data is kept. ${outcome.reason}`;
    case "notFound":
      return `not found (HTTP ${String(outcome.status)})`;
    case "redirected":
      return `a redirect, not followed (HTTP ${String(outcome.status)}${outcome.location === null ? "" : ` to ${outcome.location}`})`;
    case "rateLimited":
      return `rate-limited (HTTP ${String(outcome.status)}${retryAfterText(outcome.retryAfterSeconds)})`;
    case "blocked":
      return `blocked (HTTP ${String(outcome.status)})`;
    case "serverError":
      return `a server error (HTTP ${String(outcome.status)}${retryAfterText(outcome.retryAfterSeconds)})`;
    case "otherStatus":
      return `an answer that is not a success (HTTP ${String(outcome.status)})`;
    case "networkFailure":
      return `no complete answer: ${outcome.reason}`;
    case "notStored":
      return `read, but not stored: ${outcome.reason}`;
  }
}

function retryAfterText(seconds: number | null): string {
  return seconds === null ? "" : `, Retry-After ${String(seconds)} s`;
}

function differenceLines(outcome: {
  differences: readonly ShapeDifference[];
  differencesNotKept: number;
}): string {
  const lines = outcome.differences.map((difference) => difference.message);
  if (outcome.differencesNotKept > 0) {
    lines.push(`${String(outcome.differencesNotKept)} more differences.`);
  }
  return lines.join(" ");
}

// ---- Creating alert rows ----

/** Every kind of alert row, a file's and the source's own. */
export type AlertRowKind =
  | AlertKind
  | "stopped"
  | "stopCleared"
  | "liveWindowClamped"
  | "rawBudget"
  | "stalled"
  /** The publisher's: the library refused the mission's files, or they did not agree. */
  | "publishRefused"
  /** The publisher's: a file was not written, or not confirmed written. */
  | "notWritten"
  /** The publisher's: a file was written but Cloudflare did not take its purge. */
  | "notPurged"
  /** The publisher's: the status composer told of something the maintainer should know, such as timing it did not recognize. */
  | "statusNotice"
  /** The generation job's: a timeline description data/event-names.json does not map. */
  | "unmappedWording"
  /** The generation job's: a launch that cannot be matched to a mission without a person. */
  | "matchNeedsAPerson"
  /** The generation job's, per mission: it became refused, or its refusal's reasons changed. */
  | "missionRefused"
  /** The generation job's, per mission: one it considered, with a record kept, that SpaceX no longer lists. */
  | "missionNotListed"
  /**
   * CelesTrak's: an answer other than a 200, or an HTML page sent as one,
   * that is neither a block, a rate limit nor a launch's "no data",
   * stopped the source, as its usage policy asks
   * (src/celestrak/orbit-data-job.ts).
   */
  | "stoppedOnAnswer"
  /** CelesTrak's: a launch it has no data for (a 404), not asked about again. */
  | "noData";

/**
 * How urgent an alert is: 0 for the source refusing us (a block, a rate
 * limit or three soft blocks in a row) or stalling, 1 for
 * anything the maintainer should look at, 2 for news that something is over.
 * The maintainer's list shows the most urgent first.
 */
export function alertSeverity(kind: AlertRowKind): 0 | 1 | 2 {
  switch (kind) {
    case "blocked":
    case "rateLimited":
    case "softBlocked":
    case "stalled":
    case "stoppedOnAnswer":
      return 0;
    case "recovered":
    case "stopCleared":
      return 2;
    default:
      return 1;
  }
}

/**
 * The kinds the daily cap never holds back. Each stop (a block, a rate
 * limit, three soft blocks in a row, CelesTrak's stop on an answer other
 * than a 200, or the maintainer's own) and each clear
 * needs the maintainer before it can happen again, so they are bounded by the
 * maintainer. A stall means nothing is being read, so it is never hidden; it
 * stays bounded, as the watchdog runs every 5 minutes and raises one only
 * when a stall starts.
 */
export const UNCAPPED_ALERT_KINDS: ReadonlySet<AlertRowKind> = new Set([
  "blocked",
  "rateLimited",
  "softBlocked",
  "stalled",
  "stopped",
  "stopCleared",
  "stoppedOnAnswer",
]);

/** How many alert rows a subject has created today. */
export interface AlertDay {
  /** The UTC day, in days since 1970. */
  day: number;
  created: number;
  tooManyCreated: boolean;
}

/**
 * Whether a new alert row may be created for a subject today. Every way a
 * row is created counts, a first occurrence of a repeat included. The
 * `UNCAPPED_ALERT_KINDS` are always created, and counted. Past the cap, one
 * "too many" row is created and nothing else that day.
 */
export function capAlert(
  previous: AlertDay | null,
  kind: AlertRowKind,
  atMs: number,
): { create: "alert" | "tooMany" | "nothing"; day: AlertDay } {
  const today = Math.floor(atMs / DAY);
  const day =
    previous?.day === today
      ? previous
      : { day: today, created: 0, tooManyCreated: false };
  if (UNCAPPED_ALERT_KINDS.has(kind) || day.created < MAX_NEW_ALERTS_PER_DAY) {
    return { create: "alert", day: { ...day, created: day.created + 1 } };
  }
  if (day.tooManyCreated) return { create: "nothing", day };
  return { create: "tooMany", day: { ...day, tooManyCreated: true } };
}
