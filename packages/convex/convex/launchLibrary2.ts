/**
 * The Launch Library 2 fetch job, in the manner of the SpaceX jobs
 * (spacex.ts). The planner (launchLibrary2Schedule.ts) schedules it; the
 * maintainer can also run it by hand:
 *
 *   pnpm exec convex run launchLibrary2:fetchLaunches '{"query": "upcoming"}'
 *
 * It makes at most one request, and none while fetching is off, the source
 * is stopped, the query's not-before time has not come, or the deployment
 * has made its most requests in the last hour, saying so in its result. An
 * answer that is not a success never reaches the reader, and a redirect is
 * never followed. Only the fields the project uses are kept of an answer,
 * before anything is hashed, read or stored (kept-fields.ts).
 */
import { v } from "convex/values";
import {
  readLaunchLibrary2Launches,
  type LaunchLibrary2LaunchesPage,
} from "../src/launch-library-2";
import { readLaunchLibrary2FetchSettings } from "../src/launch-library-2/fetch-settings";
import { keptAnswer } from "../src/launch-library-2/kept-fields";
import {
  launchLibrary2Address,
  launchLibrary2QueryNames,
  MAX_ANSWER_BYTES,
  REQUEST_TIMEOUT_MS,
  type LaunchLibrary2Query,
} from "../src/launch-library-2/requests";
import { launchLibrary2QueryValidator } from "../src/launch-library-2/stored-values";
import type { ReadResult } from "../src/read-result";
import {
  classifyStatus,
  describeOutcome,
  outcomeOfRead,
  toWellFormed,
  type TryOutcome,
} from "../src/source-state";
import { needsReading, storeDecision } from "../src/spacex/storing";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import { fetchAnswer, sha256Hex } from "./fetchAnswer";

type JobResult =
  | { fetched: false; reason: string }
  | { fetched: true; outcome: TryOutcome["kind"]; summary: string };

/**
 * A successful body, parsed, reduced to the fields kept, and written out
 * again (`cleaned`): what is hashed, read and kept. A body that is not
 * JSON has no cleaned form.
 */
type Parsed =
  | { ok: true; value: unknown; cleaned: Uint8Array<ArrayBuffer> }
  | { ok: false; cause: "notUtf8" | "html" | "notJson"; reason: string };

function parse(bytes: Uint8Array<ArrayBuffer>): Parsed {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      ok: false,
      cause: "notUtf8",
      reason: "the answer is not UTF-8 text.",
    };
  }
  let value: unknown;
  try {
    value = keptAnswer(JSON.parse(text) as unknown);
  } catch {
    // Markup where JSON should be, such as a challenge page sent with
    // status 200: a soft block (isSoftBlock).
    if (/^\uFEFF?\s*</.test(text)) {
      return {
        ok: false,
        cause: "html",
        reason: `the answer is an HTML page, not JSON (${String(bytes.byteLength)} bytes).`,
      };
    }
    return {
      ok: false,
      cause: "notJson",
      reason: `the answer is not JSON (${String(bytes.byteLength)} bytes).`,
    };
  }
  return {
    ok: true,
    value,
    cleaned: new TextEncoder().encode(JSON.stringify(value)),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A message from elsewhere, safe and short enough to store. */
function bounded(message: string): string {
  const safe = toWellFormed(message);
  return safe.length > 500 ? `${safe.slice(0, 500)}…` : safe;
}

async function runJob(
  ctx: ActionCtx,
  query: LaunchLibrary2Query,
  scheduledAt: number | undefined,
): Promise<JobResult> {
  // Fetching off means no request and no database access at all.
  const settings = readLaunchLibrary2FetchSettings(process.env);
  if (!settings.enabled) return { fetched: false, reason: settings.reason };
  const gate = await ctx.runMutation(
    internal.launchLibrary2Records.beforeFetch,
    scheduledAt === undefined ? { query } : { query, scheduledAt },
  );
  if (!gate.go) return { fetched: false, reason: gate.reason };
  const { triedAt } = gate;
  const name = launchLibrary2QueryNames[query];

  const answer = await fetchAnswer(
    launchLibrary2Address(settings.baseUrl, query),
    {
      userAgent: settings.userAgent,
      timeoutMs: REQUEST_TIMEOUT_MS,
      maxBytes: MAX_ANSWER_BYTES,
    },
  );
  const answeredAt = Date.now();

  let outcome: TryOutcome;
  if (answer.kind === "status") {
    const classified = classifyStatus(answer.status, answer, answeredAt);
    outcome =
      classified === "success"
        ? { kind: "otherStatus", status: answer.status }
        : classified;
  } else if (answer.kind === "tooLarge") {
    outcome = {
      kind: "unusable",
      cause: "tooLarge",
      reason: `${name}: the answer is larger than ${String(answer.maxBytes)} bytes, so it was not read.`,
    };
  } else if (answer.kind === "networkFailure") {
    outcome = { kind: "networkFailure", reason: bounded(answer.reason) };
  } else {
    return await recordAnswer(
      ctx,
      query,
      triedAt,
      answeredAt,
      answer.bytes,
      gate,
    );
  }
  await record(ctx, {
    query,
    triedAt,
    answeredAt,
    answer: { kind: "failed", outcome },
  });
  return {
    fetched: true,
    outcome: outcome.kind,
    summary: describeOutcome(outcome),
  };
}

/** A successful answer: cleaned, hashed, read if new, recorded, then stored. */
async function recordAnswer(
  ctx: ActionCtx,
  query: LaunchLibrary2Query,
  triedAt: number,
  answeredAt: number,
  bytes: Uint8Array<ArrayBuffer>,
  before: { storedSha256: string | null; previousSha256: string | null },
): Promise<JobResult> {
  const name = launchLibrary2QueryNames[query];
  const parsed = parse(bytes);
  // A body that is not JSON is hashed as received, and never kept.
  const sha256 = await sha256Hex(parsed.ok ? parsed.cleaned : bytes);
  let outcome: TryOutcome;
  let result: ReadResult<LaunchLibrary2LaunchesPage> | null = null;
  if (!parsed.ok) {
    outcome = {
      kind: "unusable",
      cause: parsed.cause,
      reason: `${name}: ${parsed.reason}`,
    };
  } else if (!needsReading(before.storedSha256, sha256)) {
    outcome = { kind: "read" };
  } else {
    result = readLaunchLibrary2Launches(parsed.value);
    outcome = outcomeOfRead(result);
  }
  let decision = result === null ? null : storeDecision(result);
  const recorded = await record(ctx, {
    query,
    triedAt,
    answeredAt,
    answer: {
      kind: "answered",
      sha256,
      body:
        parsed.ok && sha256 !== before.previousSha256
          ? parsed.cleaned.buffer
          : null,
      bytes: parsed.ok ? parsed.cleaned.byteLength : bytes.byteLength,
      outcome,
      haveValue: decision?.value != null,
    },
  });
  const summary = describeOutcome(outcome);
  if (recorded.stale && !recorded.store) {
    return {
      fetched: true,
      outcome: outcome.kind,
      summary: `${summary}. A newer answer had already been recorded, so this one stored nothing.`,
    };
  }
  if (recorded.store && decision === null && parsed.ok) {
    // Taken for unchanged before the request, but what is stored now
    // differs: read it, to store it.
    decision = storeDecision(readLaunchLibrary2Launches(parsed.value));
  }
  if (
    recorded.store &&
    (outcome.kind === "read" || outcome.kind === "partlyRead")
  ) {
    let stored:
      { stored: true; changed: boolean } | { stored: false; reason: string };
    try {
      if (decision?.value == null) {
        throw new Error("the content no longer reads, so it was not stored.");
      }
      const written = await ctx.runMutation(
        internal.launchLibrary2Records.storeLaunches,
        { query, triedAt, at: answeredAt, launches: decision.value.launches },
      );
      if (written.superseded) {
        return {
          fetched: true,
          outcome: outcome.kind,
          summary: `${summary}. A newer answer was recorded while this one was being stored, so storing stopped.`,
        };
      }
      stored = { stored: true, changed: written.changed };
    } catch (error) {
      stored = { stored: false, reason: bounded(errorMessage(error)) };
    }
    await ctx.runMutation(internal.launchLibrary2Records.finishStore, {
      query,
      triedAt,
      at: answeredAt,
      outcome,
      result: stored,
    });
    if (!stored.stored) {
      return {
        fetched: true,
        outcome: "notStored",
        summary: `${summary}. Storing it failed: ${stored.reason}`,
      };
    }
  }
  const recordedKind = recorded.store ? outcome.kind : recorded.outcomeKind;
  return {
    fetched: true,
    outcome: recordedKind,
    summary:
      recordedKind === outcome.kind
        ? summary
        : `${summary}. Recorded as ${recordedKind}: its content was not stored.`,
  };
}

interface AttemptArgs {
  query: LaunchLibrary2Query;
  triedAt: number;
  answeredAt: number;
  answer:
    | { kind: "failed"; outcome: TryOutcome }
    | {
        kind: "answered";
        sha256: string;
        body: ArrayBuffer | null;
        bytes: number;
        outcome: TryOutcome;
        haveValue: boolean;
      };
}

/**
 * Records a try, as the SpaceX jobs do: if that fails, again without the
 * body; if that fails too, a block, a rate-limit answer or a soft block is
 * still recorded from the outcome alone, before the job fails.
 */
async function record(
  ctx: ActionCtx,
  attempt: AttemptArgs,
): Promise<{
  stale: boolean;
  store: boolean;
  outcomeKind: TryOutcome["kind"];
}> {
  try {
    return await ctx.runMutation(internal.launchLibrary2Records.recordAttempt, {
      attempt: { ...attempt, recordFailure: null },
    });
  } catch (error) {
    const recordFailure = `recording the try with its raw answer failed: ${bounded(errorMessage(error))}`;
    try {
      return await ctx.runMutation(
        internal.launchLibrary2Records.recordAttempt,
        {
          attempt: {
            ...attempt,
            recordFailure,
            answer:
              attempt.answer.kind === "answered"
                ? { ...attempt.answer, body: null, haveValue: false }
                : attempt.answer,
          },
        },
      );
    } catch (secondError) {
      await ctx.runMutation(internal.launchLibrary2Records.recordRefusal, {
        query: attempt.query,
        triedAt: attempt.triedAt,
        at: attempt.answeredAt,
        outcome: attempt.answer.outcome,
      });
      throw secondError;
    }
  }
}

export const fetchLaunches = internalAction({
  args: {
    query: launchLibrary2QueryValidator,
    /** When the planner scheduled it; absent for a run by hand. */
    scheduledAt: v.optional(v.number()),
  },
  returns: v.union(
    v.object({ fetched: v.literal(false), reason: v.string() }),
    v.object({
      fetched: v.literal(true),
      outcome: v.string(),
      summary: v.string(),
    }),
  ),
  handler: (ctx, { query, scheduledAt }): Promise<JobResult> =>
    runJob(ctx, query, scheduledAt),
});
