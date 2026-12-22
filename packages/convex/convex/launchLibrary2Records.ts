/**
 * What the Launch Library 2 job does in the database before its request
 * and after it, in the manner of the SpaceX jobs' spacexRecords.ts, with
 * the same rules for recording a try and storing what it gave
 * (src/attempts.ts) and the same alerts, stops and soft-block count
 * (src/source-state.ts), for Launch Library 2 as a source of its own,
 * except that a rate-limit answer stops it only as the third in a row
 * across its queries (`COUNT_RATE_LIMITS`):
 *
 * 1. `beforeFetch` is the gate: the source's stop, the query's not-before
 *    time, a request still unrecorded (`inFlightGate`), and the hourly
 *    limit. It records the request before it is made,
 *    in the same transaction as the count, so two jobs at once cannot both
 *    pass the limit.
 * 2. `recordAttempt` records the try: its outcome, alerts, back-off and any
 *    stop, and the raw answer, already reduced to the fields kept. Content
 *    to store is left pending.
 * 3. `storeLaunches` writes the launches, and `finishStore` completes the
 *    store or records its failure.
 */
import { v, type Infer } from "convex/values";
import {
  finishStore as finishStoreState,
  recordAttempt as recordAttemptState,
  storeStillWanted,
  type AttemptState,
} from "../src/attempts";
import {
  hourlyRequestGate,
  IN_FLIGHT_MS,
  inFlightGate,
  LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
  MAX_REQUESTS_PER_HOUR,
  REQUEST_COUNT_WINDOW_MS,
} from "../src/launch-library-2/cadence";
import {
  launchLibrary2QueryNames,
  type LaunchLibrary2Query,
} from "../src/launch-library-2/requests";
import {
  launchLibrary2LaunchValidator,
  launchLibrary2QueryValidator,
} from "../src/launch-library-2/stored-values";
import {
  afterTryBackoff,
  describeOutcome,
  effectiveNotBefore,
  isRefusal,
  isSoftBlock,
  isStopped,
  laterNotBefore,
  mayFetch,
  NO_ALERT_STATE,
} from "../src/source-state";
import { tryOutcomeValidator } from "../src/spacex/stored-values";
import { sameValue } from "../src/spacex/storing";
import { scheduleSwitch } from "../src/publisher/schedule";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { applyAlerts } from "./alerts";
import { checkReportedMissions, reportChanged } from "./launchReports";
import { countSoftBlock, currentStop } from "./sourceStops";
import { noteSourceAfterTry } from "./sourcesNotes";
import { shapeOfTry } from "../src/sources-file/rules";

const SOURCE = "launchLibrary2";
/**
 * A rate-limit answer stops the source only as the third in a row across
 * its queries, with no successful read between them; until then the
 * planner asks the query again at its next run, once the answer's
 * Retry-After has passed (src/launch-library-2/cadence.ts).
 */
const COUNT_RATE_LIMITS = true;
const nullableString = v.union(v.string(), v.null());

/** How each query is named in alerts. */
export function subjectOf(query: LaunchLibrary2Query): string {
  return launchLibrary2QueryNames[query];
}

export async function findState(
  ctx: QueryCtx,
  query: LaunchLibrary2Query,
): Promise<Doc<"launchLibrary2QueryStates"> | null> {
  return await ctx.db
    .query("launchLibrary2QueryStates")
    .withIndex("by_query", (q) => q.eq("query", query))
    .first();
}

export async function stateFor(
  ctx: MutationCtx,
  query: LaunchLibrary2Query,
): Promise<Doc<"launchLibrary2QueryStates">> {
  const existing = await findState(ctx, query);
  if (existing) return existing;
  const id = await ctx.db.insert("launchLibrary2QueryStates", {
    query,
    lastScheduledAt: null,
    lastTriedAt: null,
    contentTriedAt: null,
    lastOutcome: null,
    lastGoodAt: null,
    storedFetchedAt: null,
    storedChangedAt: null,
    storedVersion: null,
    storedSha256: null,
    pendingStore: null,
    batchInProgress: null,
    lastStaleAt: null,
    lastReadTriedAt: null,
    lastAnswerSha256: null,
    consecutiveBadTries: 0,
    notBefore: null,
    alertState: NO_ALERT_STATE,
  });
  const created = await ctx.db.get(id);
  if (!created) throw new Error("A query state just inserted is missing.");
  return created;
}

/** The part of a query's state that recording and storing change. */
export function attemptStateOf(
  state: Doc<"launchLibrary2QueryStates">,
): AttemptState {
  return {
    lastTriedAt: state.lastTriedAt,
    contentTriedAt: state.contentTriedAt,
    lastOutcome: state.lastOutcome,
    lastGoodAt: state.lastGoodAt,
    storedFetchedAt: state.storedFetchedAt,
    storedVersion: state.storedVersion,
    storedSha256: state.storedSha256,
    lastAnswerSha256: state.lastAnswerSha256,
    pendingStore: state.pendingStore,
    batchInProgress: state.batchInProgress,
    lastStaleAt: state.lastStaleAt,
    consecutiveBadTries: state.consecutiveBadTries,
    notBefore: state.notBefore,
    alertState: state.alertState,
  };
}

/** When each of the deployment's requests in the last hour was started. */
export async function recentRequestTimes(ctx: QueryCtx): Promise<number[]> {
  const recent = await ctx.db
    .query("launchLibrary2Requests")
    .withIndex("by_requested_at", (q) =>
      q.gt("requestedAt", Date.now() - REQUEST_COUNT_WINDOW_MS),
    )
    .take(MAX_REQUESTS_PER_HOUR + 1);
  return recent.map((request) => request.requestedAt);
}

/**
 * The gate, checked when the job runs: the source is not stopped, the
 * query's not-before time has come, no other request is still unrecorded
 * (`inFlightGate`), and the deployment has made fewer than
 * `MAX_REQUESTS_PER_HOUR` requests in the last hour. If all hold, the
 * request is recorded here, before it is made, and counts whatever it
 * gives. A request the planner scheduled and the gate refuses for any
 * reason but a stop leaves its query due at the planner's next run, so it
 * does not wait for its next turn: only the job of the query's latest
 * schedule does, so an older job refused cannot release a newer one's. The job reads the settings itself and
 * calls this only when fetching is on.
 */
export const beforeFetch = internalMutation({
  args: {
    query: launchLibrary2QueryValidator,
    scheduledAt: v.optional(v.number()),
  },
  handler: async (ctx, { query, scheduledAt }) => {
    const nowMs = Date.now();
    const permission = mayFetch(
      // The job has already found fetching on; this checks the stop.
      { enabled: true, baseUrl: "", userAgent: "" },
      await currentStop(ctx, SOURCE),
    );
    if (!permission.may) {
      return { go: false as const, reason: permission.reason };
    }
    const state = await findState(ctx, query);
    // A job the planner has since scheduled again, as after taking it for
    // dead, asks nothing: the later job asks.
    if (
      scheduledAt !== undefined &&
      state?.lastScheduledAt !== undefined &&
      state.lastScheduledAt !== scheduledAt
    ) {
      return {
        go: false as const,
        reason: `This job for ${subjectOf(query)}, scheduled at ${new Date(scheduledAt).toISOString()}, has been superseded by a later schedule.`,
      };
    }
    const refuse = async (reason: string) => {
      // Only the job of the latest schedule releases it.
      if (scheduledAt !== undefined && state?.lastScheduledAt === scheduledAt) {
        await ctx.db.patch(state._id, { lastScheduledAt: null });
      }
      return { go: false as const, reason };
    };
    const until = effectiveNotBefore(
      state?.notBefore ?? null,
      nowMs,
      LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
    );
    if (until !== null && nowMs < until) {
      return await refuse(
        `${subjectOf(query)} is not to be requested before ${new Date(until).toISOString()}, as its Retry-After asked.`,
      );
    }
    const inFlight = inFlightGate(
      await ctx.db
        .query("launchLibrary2Requests")
        .withIndex("by_requested_at", (q) =>
          q.gt("requestedAt", nowMs - IN_FLIGHT_MS),
        )
        .take(MAX_REQUESTS_PER_HOUR + 1),
      {
        upcoming: (await findState(ctx, "upcoming"))?.lastTriedAt ?? null,
        previous: (await findState(ctx, "previous"))?.lastTriedAt ?? null,
      },
    );
    if (!inFlight.go) return await refuse(inFlight.reason);
    const hourly = hourlyRequestGate(await recentRequestTimes(ctx), nowMs);
    if (!hourly.go) return await refuse(hourly.reason);
    await ctx.db.insert("launchLibrary2Requests", {
      requestedAt: nowMs,
      query,
    });
    // Rows that no longer count, a few at a time, so the table stays small.
    const old = await ctx.db
      .query("launchLibrary2Requests")
      .withIndex("by_requested_at", (q) =>
        q.lte("requestedAt", nowMs - REQUEST_COUNT_WINDOW_MS),
      )
      .take(20);
    for (const row of old) await ctx.db.delete(row._id);
    return {
      go: true as const,
      triedAt: nowMs,
      storedSha256: state?.storedSha256 ?? null,
      previousSha256: state?.lastAnswerSha256 ?? null,
    };
  },
});

const attemptValidator = v.object({
  query: launchLibrary2QueryValidator,
  triedAt: v.number(),
  answeredAt: v.number(),
  /** Set on the second attempt to record a try, after the first failed. */
  recordFailure: nullableString,
  answer: v.union(
    /** No successful answer, or one too large to read. */
    v.object({ kind: v.literal("failed"), outcome: tryOutcomeValidator }),
    /** A successful answer. */
    v.object({
      kind: v.literal("answered"),
      /** Of the answer reduced to the fields kept, or of the body as received if it was not JSON. */
      sha256: v.string(),
      /**
       * The answer reduced to the fields kept, when it differs from the
       * previous answer; kept in file storage. Never the body as received.
       */
      body: v.union(v.bytes(), v.null()),
      bytes: v.number(),
      outcome: tryOutcomeValidator,
      haveValue: v.boolean(),
    }),
  ),
});
type Attempt = Infer<typeof attemptValidator>;
type Answered = Extract<Attempt["answer"], { kind: "answered" }>;

/** The start of the newest request of either query that read. */
async function newestReadAt(ctx: QueryCtx): Promise<number | null> {
  const newest = await ctx.db
    .query("launchLibrary2QueryStates")
    .withIndex("by_last_read_tried_at")
    .order("desc")
    .first();
  return newest?.lastReadTriedAt ?? null;
}

function lastReadAfter(
  state: Doc<"launchLibrary2QueryStates">,
  outcome: { kind: string },
  triedAt: number,
): number | null {
  const previous = state.lastReadTriedAt;
  if (outcome.kind !== "read" && outcome.kind !== "partlyRead") return previous;
  return previous === null ? triedAt : Math.max(previous, triedAt);
}

const softBlockSubject = (query: LaunchLibrary2Query) => ({
  file: query,
  link: null,
  name: subjectOf(query),
});

/**
 * The fallback when a try could not be recorded at all, as for SpaceX
 * (`spacexRecords:recordRefusal`), kept small so that it commits: a block
 * stops the source and alerts, a soft block or a rate-limit answer counts
 * towards the source's in a row, and a successful read is noted, all from
 * the outcome alone. For the newest try of the query it also keeps what
 * the planner reads to ask again early, or not: the outcome, when the try
 * was started, and a rate-limit answer's Retry-After.
 */
export const recordRefusal = internalMutation({
  args: {
    query: launchLibrary2QueryValidator,
    triedAt: v.number(),
    at: v.number(),
    outcome: tryOutcomeValidator,
  },
  handler: async (ctx, { query, triedAt, at, outcome }) => {
    if (outcome.kind === "read" || outcome.kind === "partlyRead") {
      const state = await stateFor(ctx, query);
      const newest = state.lastTriedAt === null || triedAt >= state.lastTriedAt;
      await ctx.db.patch(state._id, {
        lastReadTriedAt: lastReadAfter(state, outcome, triedAt),
        ...(newest && { lastTriedAt: triedAt }),
        // Only a rate limit is replaced, so the planner stops asking early;
        // any other last outcome stays, so the next try recorded in full
        // still sees, for instance, the end of a changed shape.
        ...(newest &&
          state.lastOutcome?.kind === "rateLimited" && {
            lastOutcome: outcome,
          }),
      });
      return { stopped: false };
    }
    const countStopped = await countSoftBlock(
      ctx,
      SOURCE,
      softBlockSubject(query),
      outcome,
      triedAt,
      at,
      () => newestReadAt(ctx),
      COUNT_RATE_LIMITS,
    );
    if (!isRefusal(outcome) && !isSoftBlock(outcome)) {
      return { stopped: false };
    }
    const state = await stateFor(ctx, query);
    const backoff = afterTryBackoff(
      state.consecutiveBadTries,
      outcome,
      at,
      LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
    );
    const newest = state.lastTriedAt === null || triedAt >= state.lastTriedAt;
    await ctx.db.patch(state._id, {
      lastTriedAt: newest ? triedAt : state.lastTriedAt,
      consecutiveBadTries: backoff.badTries,
      notBefore: laterNotBefore(state.notBefore, backoff.notBefore, outcome),
      ...(newest && outcome.kind === "rateLimited" && { lastOutcome: outcome }),
    });
    // A rate-limit answer stops the source only through the count.
    if (outcome.kind !== "blocked") return { stopped: countStopped };
    if (isStopped(await currentStop(ctx, SOURCE))) return { stopped: false };
    const message = `${subjectOf(query)}: ${describeOutcome(outcome)}. Fetching from this source has stopped until the maintainer clears the stop. The try itself could not be recorded.`;
    await ctx.db.insert("sourceStops", {
      source: SOURCE,
      stoppedAt: at,
      reason: message,
      clearedAt: null,
    });
    await applyAlerts(
      ctx,
      { source: SOURCE, file: query, link: null },
      [
        {
          op: "raise",
          key: `refusal:${outcome.kind}`,
          kind: "blocked",
          message,
        },
      ],
      at,
    );
    return { stopped: true };
  },
});

/** Records a try. Returns whether the job should store what it read. */
export const recordAttempt = internalMutation({
  args: { attempt: attemptValidator },
  handler: async (ctx, { attempt }) => {
    const { query, triedAt, answeredAt, answer } = attempt;
    const state = await stateFor(ctx, query);
    // Counted first, so that the try which stops the source alerts only for
    // the stop, not also as a failing query.
    await countSoftBlock(
      ctx,
      SOURCE,
      softBlockSubject(query),
      answer.outcome,
      triedAt,
      answeredAt,
      () => newestReadAt(ctx),
      COUNT_RATE_LIMITS,
    );
    const effects = recordAttemptState(attemptStateOf(state), {
      triedAt,
      answeredAt,
      outcome: answer.outcome,
      content:
        answer.kind === "answered"
          ? { sha256: answer.sha256, haveValue: answer.haveValue }
          : null,
      recordFailure: attempt.recordFailure,
      subject: subjectOf(query),
      sourceStopped: isStopped(await currentStop(ctx, SOURCE)),
      countRateLimits: COUNT_RATE_LIMITS,
      maxRetryAfterSeconds: LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
    });
    // Only the latest answer is kept, so one requested before a try
    // already recorded does not replace it.
    if (answer.kind === "answered" && !effects.stale) {
      await recordRawAnswer(ctx, attempt, answer);
    }
    if (effects.stop) {
      await ctx.db.insert("sourceStops", {
        source: SOURCE,
        stoppedAt: answeredAt,
        reason: effects.stop.reason,
        clearedAt: null,
      });
    }
    await applyAlerts(
      ctx,
      { source: SOURCE, file: query, link: null },
      effects.alerts,
      answeredAt,
    );
    await ctx.db.patch(state._id, {
      ...effects.state,
      lastReadTriedAt: lastReadAfter(state, answer.outcome, triedAt),
    });
    await noteSourceAfterTry(ctx, "launch-library-2", state, effects.state, {
      shapeChanged: effects.stale ? undefined : shapeOfTry(answer.outcome.kind),
    });
    return {
      stale: effects.stale,
      store: effects.store,
      outcomeKind: effects.state.lastOutcome?.kind ?? answer.outcome.kind,
    };
  },
});

/**
 * Keeps the query's latest distinct answer, as the SpaceX mission list's
 * is kept: one row per content, the body in file storage, and every older
 * content of the query deleted once a new one is kept. An answer that was
 * not JSON has no body here (`body` is `null`), since nothing could be
 * removed from it, so only its hash, size and times are kept.
 */
async function recordRawAnswer(
  ctx: MutationCtx,
  { query, answeredAt }: Attempt,
  answer: Answered,
): Promise<void> {
  const existing = await ctx.db
    .query("launchLibrary2RawAnswers")
    .withIndex("by_query_and_sha256", (q) =>
      q.eq("query", query).eq("sha256", answer.sha256),
    )
    .first();
  if (existing) {
    await ctx.db.patch(existing._id, {
      lastSeenAt: answeredAt,
      timesSeen: existing.timesSeen + 1,
    });
    return;
  }
  const older = await ctx.db
    .query("launchLibrary2RawAnswers")
    .withIndex("by_query_and_sha256", (q) => q.eq("query", query))
    .collect();
  for (const raw of older) {
    if (raw.storageId !== null) await ctx.storage.delete(raw.storageId);
    await ctx.db.delete(raw._id);
  }
  const storageId =
    answer.body === null
      ? null
      : await ctx.storage.store(
          new Blob([answer.body], { type: "application/json" }),
        );
  await ctx.db.insert("launchLibrary2RawAnswers", {
    query,
    sha256: answer.sha256,
    storageId,
    bytes: answer.bytes,
    outcomeKind: answer.outcome.kind,
    firstSeenAt: answeredAt,
    lastSeenAt: answeredAt,
    timesSeen: 1,
  });
}

const SUPERSEDED = { superseded: true, changed: false } as const;

/**
 * Stores the launches an answer gave, one document per launch, in one
 * mutation. A launch the answer does not have is kept as it was: a page
 * is not the whole database. One that is unchanged is not written.
 */
export const storeLaunches = internalMutation({
  args: {
    query: launchLibrary2QueryValidator,
    triedAt: v.number(),
    at: v.number(),
    launches: v.array(launchLibrary2LaunchValidator),
  },
  handler: async (ctx, { query, triedAt, at, launches }) => {
    const state = await findState(ctx, query);
    if (state === null || !storeStillWanted(state, triedAt)) return SUPERSEDED;
    // In progress until finishStore confirms it.
    if (state.batchInProgress !== triedAt) {
      await ctx.db.patch(state._id, { batchInProgress: triedAt });
    }
    let changed = false;
    const timingChanged = new Set<string>();
    const reportsChanged = new Set<string>();
    for (const launch of launches) {
      const doc = await ctx.db
        .query("launchLibrary2Launches")
        .withIndex("by_launch_id", (q) => q.eq("launchId", launch.id))
        .first();
      const from = { changedIn: query, changedByTriedAt: triedAt };
      if (!doc) {
        await ctx.db.insert("launchLibrary2Launches", {
          launchId: launch.id,
          launch,
          ...from,
          firstSeenAt: at,
          changedAt: at,
        });
        changed = true;
      } else if (
        triedAt > doc.changedByTriedAt &&
        !sameValue(doc.launch, launch)
      ) {
        // Written only when it changed, and never by an answer requested
        // before the one that last changed it.
        await ctx.db.patch(doc._id, { launch, ...from, changedAt: at });
        changed = true;
        if (reportChanged(doc.launch, launch)) {
          reportsChanged.add(launch.id);
        } else if (timingFieldsChanged(doc.launch, launch)) {
          timingChanged.add(launch.id);
        }
      }
    }
    // A changed report checks every mission matched to it, Ended or not
    // (launchReports.ts); a status change is one, so it is not checked twice.
    await checkReportedMissions(ctx, reportsChanged, CHECK_AFTER_STORE_MS);
    if (timingChanged.size > 0) {
      await checkScheduledMissions(ctx, timingChanged);
    }
    return { superseded: false, changed };
  },
});

/**
 * Whether a stored launch's change can change a matched mission's timing
 * or liftoff: its status, its `net` or its window. The liftoff rule reads
 * all three (`launchReportedAt`), so a `net` or window corrected after the
 * status changed is checked too.
 */
const timingFieldsChanged = (
  before: Doc<"launchLibrary2Launches">["launch"],
  after: Doc<"launchLibrary2Launches">["launch"],
) =>
  !sameValue(before.status, after.status) ||
  before.scheduledTZeroMs !== after.scheduledTZeroMs ||
  !sameValue(before.launchWindow, after.launchWindow);

/** How long after a store its checks run: after `finishStore`, which follows it within the same try. */
const CHECK_AFTER_STORE_MS = 10_000;

/**
 * After a stored launch's status, `net` or window changed, as from "Go for
 * Launch" to "Launch in Flight": each generated mission in the scheduled
 * publisher's schedule, not Ended, whose last full check matched that
 * launch is checked again, by a one-off `publisherSchedule:checkNow`, so
 * that a liftoff Launch Library 2 reports reaches the page without waiting
 * for the cron's next check of a mission whose window has closed. Only while
 * the schedule is switched on. It reads the schedule's one document, and
 * only when one of those changed: a few times a launch, and once for each
 * slip of a matched launch's `net` before it.
 */
async function checkScheduledMissions(
  ctx: MutationCtx,
  launchIds: ReadonlySet<string>,
): Promise<void> {
  if (!scheduleSwitch(process.env).on) return;
  const schedule = await ctx.db.query("publisherSchedule").first();
  for (const mission of schedule?.missions ?? []) {
    const launchId = mission.lastTiming?.launchId ?? null;
    if (
      mission.kind === "generated" &&
      !mission.ended &&
      launchId !== null &&
      launchIds.has(launchId)
    ) {
      await ctx.scheduler.runAfter(
        CHECK_AFTER_STORE_MS,
        internal.publisherSchedule.checkNow,
        { missionId: mission.missionId },
      );
    }
  }
}

/** Completes the store begun by a try, or records that it failed. */
export const finishStore = internalMutation({
  args: {
    query: launchLibrary2QueryValidator,
    triedAt: v.number(),
    at: v.number(),
    outcome: tryOutcomeValidator,
    result: v.union(
      v.object({ stored: v.literal(true), changed: v.boolean() }),
      v.object({ stored: v.literal(false), reason: v.string() }),
    ),
  },
  handler: async (ctx, { query, triedAt, at, outcome, result }) => {
    const state = await findState(ctx, query);
    if (
      state === null ||
      (outcome.kind !== "read" && outcome.kind !== "partlyRead")
    ) {
      return SUPERSEDED;
    }
    const finished = finishStoreState(attemptStateOf(state), {
      triedAt,
      at,
      outcome,
      result: result.stored ? { stored: true } : result,
      subject: subjectOf(query),
    });
    if (!finished) return SUPERSEDED;
    await applyAlerts(
      ctx,
      { source: SOURCE, file: query, link: null },
      finished.alerts,
      at,
    );
    await ctx.db.patch(state._id, {
      ...finished.state,
      ...(result.stored
        ? {
            batchInProgress: null,
            ...(result.changed ? { storedChangedAt: at } : {}),
          }
        : {}),
    });
    await noteSourceAfterTry(ctx, "launch-library-2", state, finished.state, {
      shapeChanged: result.stored ? false : undefined,
    });
    return { superseded: false, changed: result.stored && result.changed };
  },
});
