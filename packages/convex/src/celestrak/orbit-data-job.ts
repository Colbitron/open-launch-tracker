/**
 * The CelesTrak job's rules, pure, so the Convex functions only store what
 * these return (convex/celestrak.ts and convex/celestrakRecords.ts):
 *
 * - Which launch to ask about next (`nextLaunchToAsk`): one with a
 *   designator from Launch Library 2, in the window after T-zero (or
 *   older, if the maintainer had it asked again), never asked before or asked
 *   without an answer at least two hours ago, and not one the skip rule
 *   skips as unlikely to have public GP data (`skipReason` in skip-rule.ts).
 * - Whether the deployment may make a request now (`requestGate`).
 * - What an answer is (`readGpAnswer`), and what follows from it
 *   (`afterAnswer`): a 404, "No GP data found", ends only that launch's
 *   query; any other answer but a 200 stops the source until the maintainer
 *   clears it, as CelesTrak's usage policy asks.
 */
import type { ShapeDifference } from "../read-result";
import { outcomeOfRead, toWellFormed, type TryOutcome } from "../source-state";
import { csvRecords } from "./csv";
import { readCelesTrakOrbitData, type OfficialElementSet } from "./orbit-data";
import {
  ERROR_COUNT_WINDOW_MS,
  FIRST_ASK_AFTER_T_ZERO_MS,
  isLaunchDesignator,
  LAST_ASK_AFTER_T_ZERO_MS,
  MAX_ELEMENT_SETS_PER_ANSWER,
  MAX_ERRORS_PER_TWO_HOURS,
  MAX_REQUESTS_PER_HOUR,
  MAX_TRIES_PER_LAUNCH,
  MIN_REPEAT_INTERVAL_MS,
  MIN_REQUEST_INTERVAL_MS,
  queryName,
  REQUEST_COUNT_WINDOW_MS,
} from "./requests";
import { skipReason, type LaunchToJudge, type SkipReason } from "./skip-rule";

// ---- Which launch is asked about ----

/**
 * Where a launch's query stands:
 * - `asking`: not yet answered; asked again no sooner than two hours after
 *   the last try, and given up after `MAX_TRIES_PER_LAUNCH` tries.
 * - `haveData`: answered with element sets, which are stored. Never asked again.
 * - `noData`: answered "No GP data found" (a 404). Never asked again by
 *   the job: CelesTrak's documentation says "if you receive an HTTP 403 or
 *   404 error, the response is not going to change by repeating the
 *   request". Only the maintainer can have it asked again (`celestrakRecords:askAgain`).
 * - `unreadable`: answered with a 200 that did not read. Never asked
 *   again by the job, as repeating it would give the same; the maintainer can.
 * - `gaveUp`: tried `MAX_TRIES_PER_LAUNCH` times with no answer.
 * - `skipped`: never asked, as the skip rule found it unlikely to have
 *   public GP data (skip-rule.ts); the record says why. Never asked by the
 *   job; the maintainer can have it asked (`celestrakRecords:askAgain`).
 */
export type LaunchQueryState =
  "asking" | "haveData" | "noData" | "unreadable" | "gaveUp" | "skipped";

/** A stored launch as the job looks at it: what it asks by, and what the skip rule reads. */
export interface CandidateLaunch extends LaunchToJudge {
  launchId: string;
  scheduledTZeroMs: number;
  launchDesignator: string | null | undefined;
}

/** A launch the skip rule skips, with no record yet: the job records it as `skipped`. */
export interface SkippedLaunch {
  launch: CandidateLaunch & { launchDesignator: string };
  skip: SkipReason;
}

/** What the job keeps of a launch's query, as `nextLaunchToAsk` needs it. */
export interface KnownQuery {
  designator: string;
  state: LaunchQueryState;
  tries: number;
  lastTriedAt: number | null;
  /** When the maintainer last had it asked again (`celestrakRecords:askAgain`), if ever. */
  askedAgainAt?: number | undefined;
}

/** The T-zeros of the launches the job may ask about now, earliest and latest. */
export function askWindow(nowMs: number): { fromMs: number; toMs: number } {
  return {
    fromMs: nowMs - LAST_ASK_AFTER_T_ZERO_MS,
    toMs: nowMs - FIRST_ASK_AFTER_T_ZERO_MS,
  };
}

/**
 * The launch to ask about next, the latest T-zero first, or `null` and
 * why none is due. `launches` are those whose T-zero is in `askWindow`,
 * and any older the maintainer has had asked again: such a launch is asked
 * whatever its T-zero's age past the window's upper bound of 30 days, which
 * bounds only what the job asks on its own. None is asked sooner than 72
 * hours after T-zero.
 * A designator shared by two stored launches, which would mean Launch
 * Library 2 gave one in error, is asked about for neither.
 *
 * `skipped` lists every launch in the window that has no record and that
 * the skip rule skips, whether or not one is due, for the job to record.
 * The rule is applied only to a launch with no record: one already asked
 * keeps its state, and one the maintainer had asked again
 * (`celestrakRecords:askAgain`) is asked whatever the rule says.
 */
export function nextLaunchToAsk(
  launches: readonly CandidateLaunch[],
  known: ReadonlyMap<string, KnownQuery>,
  nowMs: number,
): (
  | { due: true; launch: CandidateLaunch & { launchDesignator: string } }
  | { due: false; reason: string }
) & { skipped: SkippedLaunch[] } {
  const { fromMs, toMs } = askWindow(nowMs);
  const counts = new Map<string, number>();
  for (const launch of launches) {
    if (isLaunchDesignator(launch.launchDesignator)) {
      counts.set(
        launch.launchDesignator,
        (counts.get(launch.launchDesignator) ?? 0) + 1,
      );
    }
  }
  let waiting = 0;
  let skippedBefore = 0;
  const skipped: SkippedLaunch[] = [];
  let due: (CandidateLaunch & { launchDesignator: string }) | null = null;
  const sorted = [...launches].sort(
    (a, b) => b.scheduledTZeroMs - a.scheduledTZeroMs,
  );
  for (const launch of sorted) {
    const designator = launch.launchDesignator;
    if (!isLaunchDesignator(designator)) continue;
    if (launch.scheduledTZeroMs > toMs) continue;
    if (counts.get(designator) !== 1) continue;
    const query = known.get(designator);
    if (launch.scheduledTZeroMs < fromMs && query?.askedAgainAt === undefined) {
      continue;
    }
    if (query === undefined) {
      const skip = skipReason(launch);
      if (skip !== null) {
        skipped.push({
          launch: { ...launch, launchDesignator: designator },
          skip,
        });
        continue;
      }
      due ??= { ...launch, launchDesignator: designator };
      continue;
    }
    if (due !== null) continue;
    if (query.state === "skipped") {
      skippedBefore += 1;
      continue;
    }
    if (query.state !== "asking" || query.tries >= MAX_TRIES_PER_LAUNCH) {
      continue;
    }
    if (
      query.lastTriedAt !== null &&
      nowMs < query.lastTriedAt + MIN_REPEAT_INTERVAL_MS
    ) {
      waiting += 1;
      continue;
    }
    due = { ...launch, launchDesignator: designator };
  }
  if (due !== null) return { due: true, launch: due, skipped };
  const skippedCount = skippedBefore + skipped.length;
  const skippedText =
    skippedCount > 0
      ? ` ${String(skippedCount)} ${skippedCount === 1 ? "is" : "are"} skipped as unlikely to have public GP data.`
      : "";
  return {
    due: false,
    reason:
      waiting > 0
        ? `No launch is due: ${String(waiting)} asked without an answer may be asked again once two hours have passed since each was last asked.${skippedText}`
        : `No launch is due: every launch stored from Launch Library 2 from 72 hours to 30 days after its T-zero either has no launch designator yet, has been asked about, or is skipped as unlikely to have public GP data.${skippedText}`,
    skipped,
  };
}

/**
 * Whether the launch a mission's own record gives the designator of
 * (`celestrak:fetchForMission`, run by hand) is due to be asked about now,
 * by the job's own rules for a launch: never sooner than 72 hours after
 * the record's T-zero; once, and never again once answered, with data,
 * "No GP data found" or a 200 that did not read, nor once skipped; and,
 * after a try with no answer, no sooner than two hours later and at most
 * `MAX_TRIES_PER_LAUNCH` tries. The maintainer's `celestrakRecords:askAgain`
 * makes an answered one due once more, as for any launch. The T-zero window
 * of 30 days, which bounds what the job asks on its own, does not apply:
 * the maintainer asks for this launch by name.
 */
export function missionLaunchDue(
  query: KnownQuery | undefined,
  tZeroMs: number,
  nowMs: number,
): { due: true } | { due: false; reason: string } {
  const name = query === undefined ? "The launch" : queryName(query.designator);
  if (nowMs < tZeroMs + FIRST_ASK_AFTER_T_ZERO_MS) {
    return {
      due: false,
      reason: `${name} is not asked about sooner than 72 hours after its T-zero, ${new Date(tZeroMs).toISOString()}: official element sets appear 10 to 65 hours after liftoff.`,
    };
  }
  if (query === undefined) return { due: true };
  if (query.state !== "asking") {
    return {
      due: false,
      reason: `${name} has been asked about already (${query.state}); celestrakRecords:askAgain has it asked once more.`,
    };
  }
  if (query.tries >= MAX_TRIES_PER_LAUNCH) {
    return {
      due: false,
      reason: `${name} has been tried ${String(query.tries)} times without an answer, its most.`,
    };
  }
  if (
    query.lastTriedAt !== null &&
    nowMs < query.lastTriedAt + MIN_REPEAT_INTERVAL_MS
  ) {
    return {
      due: false,
      reason: `${name} was tried less than two hours and ten minutes ago without an answer.`,
    };
  }
  return { due: true };
}

// ---- Whether a request may be made now ----

/** One of the deployment's recent requests to CelesTrak. */
export interface RecentRequest {
  requestedAt: number;
  /** Whether it was answered with an HTTP error: any status but 200. */
  error: boolean;
}

/**
 * Whether the deployment may make a request now: fewer than
 * `MAX_REQUESTS_PER_HOUR` in the last hour, none in the last minute, and
 * fewer than `MAX_ERRORS_PER_TWO_HOURS` errors in the last two hours.
 */
export function requestGate(
  recent: readonly RecentRequest[],
  nowMs: number,
): { go: true } | { go: false; reason: string } {
  const lastHour = recent.filter(
    (request) => request.requestedAt > nowMs - REQUEST_COUNT_WINDOW_MS,
  );
  if (lastHour.length >= MAX_REQUESTS_PER_HOUR) {
    return {
      go: false,
      reason: `The deployment has made ${String(lastHour.length)} requests to CelesTrak in the last hour, its most.`,
    };
  }
  const newest = Math.max(...recent.map((request) => request.requestedAt));
  if (recent.length > 0 && nowMs < newest + MIN_REQUEST_INTERVAL_MS) {
    return {
      go: false,
      reason: `The deployment's last request to CelesTrak was less than ${String(MIN_REQUEST_INTERVAL_MS / 1000)} seconds ago.`,
    };
  }
  const errors = recent.filter(
    (request) =>
      request.error && request.requestedAt > nowMs - ERROR_COUNT_WINDOW_MS,
  ).length;
  if (errors >= MAX_ERRORS_PER_TWO_HOURS) {
    return {
      go: false,
      reason: `CelesTrak answered ${String(errors)} of the deployment's requests in the last two hours with an error, its most: CelesTrak blocks an address at 50.`,
    };
  }
  return { go: true };
}

// ---- What an answer is ----

/** A 200's body, read: its outcome and the element sets of the launch asked about. */
export interface ReadAnswer {
  outcome: TryOutcome;
  elementSets: OfficialElementSet[];
}

/**
 * Reads a 200's body as CSV, then as orbit data. `text` is the body
 * decoded as UTF-8, or `null` if it is not UTF-8 (the job decodes it, as
 * src/ has no decoder). An HTML page may be a refusal that does not say so.
 * An element set of another launch than the one asked about is left out
 * and reported, so the answer reads only partly, or, when none is of that
 * launch, is a shape change.
 */
export function readGpAnswer(
  text: string | null,
  byteLength: number,
  designator: string,
): ReadAnswer {
  const name = queryName(designator);
  if (text === null) {
    return unusable("notUtf8", `${name}: the answer is not UTF-8 text.`);
  }
  if (/^\uFEFF?\s*</.test(text)) {
    return unusable(
      "html",
      `${name}: the answer is an HTML page, not CSV (${String(byteLength)} bytes).`,
    );
  }
  const csv = csvRecords(text);
  if (!csv.ok) {
    return unusable("reader", `${name}: the answer is not CSV: ${csv.reason}`);
  }
  if (csv.records.length > MAX_ELEMENT_SETS_PER_ANSWER) {
    return unusable(
      "reader",
      `${name}: the answer has ${String(csv.records.length)} element sets, more than the ${String(MAX_ELEMENT_SETS_PER_ANSWER)} stored from one answer, so none was stored.`,
    );
  }
  const result = readCelesTrakOrbitData(csv.records, "orbitData");
  const outcome = outcomeOfRead(result);
  if (result.outcome !== "read" && result.outcome !== "partlyRead") {
    return { outcome, elementSets: [] };
  }
  const ofLaunch = (elementSet: OfficialElementSet) =>
    elementSet.internationalDesignator.startsWith(designator) &&
    /^[A-Z]{1,3}$/.test(
      elementSet.internationalDesignator.slice(designator.length),
    );
  const ours = result.value.filter(ofLaunch);
  const others = result.value.length - ours.length;
  if (others === 0) return { outcome, elementSets: ours };
  const firstOther = result.value.findIndex(
    (elementSet) => !ofLaunch(elementSet),
  );
  const difference: ShapeDifference = {
    pattern: "[*].OBJECT_ID",
    firstPath: `[${String(firstOther)}].OBJECT_ID`,
    occurrences: others,
    expected: `a piece of launch ${designator}, such as ${designator}A`,
    found: toWellFormed(
      JSON.stringify(result.value[firstOther]?.internationalDesignator ?? ""),
    ),
    message: `${name}: ${String(others)} element sets are of another launch than the one asked about, and were left out.`,
  };
  if (ours.length === 0) {
    return {
      outcome: {
        kind: "shapeChanged",
        differences: [difference],
        differencesNotKept: 0,
      },
      elementSets: [],
    };
  }
  const earlier =
    outcome.kind === "partlyRead"
      ? outcome
      : { entriesNotRead: 0, differences: [], differencesNotKept: 0 };
  return {
    outcome: {
      kind: "partlyRead",
      entriesNotRead: earlier.entriesNotRead + others,
      differences: [...earlier.differences, difference],
      differencesNotKept: earlier.differencesNotKept,
    },
    elementSets: ours,
  };
}

function unusable(
  cause: "notUtf8" | "html" | "reader",
  reason: string,
): ReadAnswer {
  return { outcome: { kind: "unusable", cause, reason }, elementSets: [] };
}

// ---- What follows from an answer ----

/** A stop of the source, and the urgent alert that says so. */
export interface StopInstruction {
  kind: "blocked" | "rateLimited" | "stoppedOnAnswer";
  message: string;
}

/** What one try changes. */
export interface AfterAnswer {
  /** The launch's query's state after the try. */
  state: LaunchQueryState;
  /** Set when the try stops the source, unless it is stopped already. */
  stop: StopInstruction | null;
  /** An alert for the digest about this launch's query, if any. */
  digest: {
    kind: "partlyRead" | "shapeChanged" | "unusable" | "failing" | "noData";
    key: string;
    message: string;
  } | null;
  /** Whether CelesTrak answered with an HTTP error: any status but 200. */
  error: boolean;
}

/**
 * What a try's outcome changes, for a launch's query tried `tries` times
 * before. The usage policy: "M2M (machine-to-machine) software should
 * immediately stop querying when it receives any non-HTTP 200 responses
 * and report the results to a human for investigation." So every status
 * but 200 and 404 stops the source, as do an HTML page sent as a success, which
 * may be a refusal that does not say so, and a 2xx other than 200. A
 * network failure, which is no answer from CelesTrak, does not stop it:
 * it counts as a try, the run ends, and the digest says so.
 *
 * A 404 is the exception, the maintainer's decision: it says only that
 * this launch has no data. Of a 404 the policy says "You can have your
 * software delete that URL from future requests, but re-requesting the old
 * URL will not change the result." So the launch is not asked about again,
 * the digest tells the maintainer, and other launches are still asked
 * about. It counts as an error (`requestGate`).
 */
export function afterAnswer(
  outcome: TryOutcome,
  status: number | null,
  designator: string,
  tries: number,
): AfterAnswer {
  const name = queryName(designator);
  const triesNow = tries + 1;
  const tryAgain: LaunchQueryState =
    triesNow >= MAX_TRIES_PER_LAUNCH ? "gaveUp" : "asking";
  const stopMessage = (what: string, then: string) =>
    `${name}: ${what} CelesTrak's usage policy asks a program to stop on an answer that is not a 200 and report it to a person, so fetching from CelesTrak has stopped until the maintainer clears the stop. ${then}`;
  switch (outcome.kind) {
    case "read":
    case "partlyRead":
      return {
        state: "haveData",
        stop: null,
        digest:
          outcome.kind === "partlyRead"
            ? {
                kind: "partlyRead",
                key: "partlyRead",
                message: `${name}: the answer read only partly; the element sets that read are stored. ${outcome.differences.map((difference) => difference.message).join(" ")}`,
              }
            : null,
        error: false,
      };
    case "shapeChanged":
      return {
        state: "unreadable",
        stop: null,
        digest: {
          kind: "shapeChanged",
          key: "shapeChanged",
          message: `${name}: the answer changed shape, so no element set was stored, and the launch is not asked about again. The raw answer is kept. ${outcome.differences.map((difference) => difference.message).join(" ")}`,
        },
        error: false,
      };
    case "unusable":
      if (outcome.cause === "html") {
        return {
          state: tryAgain,
          stop: {
            kind: "stoppedOnAnswer",
            message: stopMessage(
              `${outcome.reason} An HTML page sent as a success may be a refusal that does not say so.`,
              "The launch may be asked again after the stop is cleared.",
            ),
          },
          digest: null,
          error: false,
        };
      }
      return {
        state: "unreadable",
        stop: null,
        digest: {
          kind: "unusable",
          key: "unusable",
          message: `${outcome.reason} No element set was stored, and the launch is not asked about again.`,
        },
        error: false,
      };
    case "networkFailure":
      return {
        state: tryAgain,
        stop: null,
        digest: {
          kind: "failing",
          key: "failing",
          message: `${name}: no complete answer (${outcome.reason}). ${tryAgain === "gaveUp" ? `That was its ${String(MAX_TRIES_PER_LAUNCH)}th try without an answer, so the launch is not asked about again.` : "It may be asked again two hours after this try."}`,
        },
        error: false,
      };
    case "notStored":
      // Recorded only by the job's own store, never as an answer.
      return { state: "asking", stop: null, digest: null, error: false };
    default: {
      // A status: anything but 200, a redirect included.
      const statusText =
        outcome.kind === "redirected" && outcome.location !== null
          ? `HTTP ${String(outcome.status)}, to ${outcome.location}`
          : `HTTP ${String(status ?? outcome.status)}`;
      if (outcome.kind === "notFound" && outcome.status === 404) {
        return {
          state: "noData",
          stop: null,
          digest: {
            kind: "noData",
            key: "noData",
            message: `${name}: CelesTrak answered ${statusText}, which for a launch is its "No GP data found": it has no element sets for the launch now, as for a classified payload, or one whose objects have all come down. The launch is not asked about again unless you ask for it (celestrakRecords:askAgain); other launches still are.`,
          },
          error: true,
        };
      }
      const kind =
        outcome.kind === "blocked"
          ? "blocked"
          : outcome.kind === "rateLimited"
            ? "rateLimited"
            : "stoppedOnAnswer";
      const advice =
        outcome.kind === "serverError"
          ? " CelesTrak asks that all requests stop for at least 15 minutes after a 500 or 503."
          : outcome.kind === "redirected"
            ? " A redirect is never followed: CelesTrak says one means a wrong domain or a legacy query."
            : outcome.kind === "blocked"
              ? " CelesTrak sends a 403 for abusive behavior or to enforce its usage policy; opening the same address in a browser from the same address shows why."
              : "";
      return {
        state: tryAgain,
        stop: {
          kind,
          message: stopMessage(
            `CelesTrak answered ${statusText}.${advice}`,
            tryAgain === "gaveUp"
              ? `That was the launch's ${String(MAX_TRIES_PER_LAUNCH)}th try, so it is not asked about again.`
              : "The launch may be asked again, no sooner than two hours after this try, once the stop is cleared.",
          ),
        },
        digest: null,
        error: true,
      };
    }
  }
}
