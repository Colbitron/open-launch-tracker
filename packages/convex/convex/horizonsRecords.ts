/**
 * What the Horizons job does in the database (horizons.ts), by the rules in
 * src/horizons/:
 *
 * 1. `beforeRun` takes the job's lease for one mission, so that two runs
 *    never interleave their requests, and gives what is stored.
 * 2. `beforeRequest` is the gate before each request: the lease, the
 *    source's stop, the hourly limit and the spacing. It records the
 *    request before it is made, and the status of the one before.
 * 3. `finishRun` records what the run gave: the requests' statuses, any
 *    stop and alert, the solution it stored, if any, the Moon's positions
 *    it stored, if any, and the run itself; and gives the lease back.
 *
 * For the maintainer, by hand:
 *
 *   pnpm exec convex run horizonsRecords:status '{}'
 *
 * And for the publisher (publisher.ts), at each build of a mission the job
 * refreshes: `storedSolution`, the stored solution without its states, and
 * `storedStates`, only when that solution is the one in use; and the same
 * for the Moon, `storedMoonInUse`, in one query.
 */
import { v } from "convex/values";
import { readHorizonsFetchSettings } from "../src/horizons/fetch-settings";
import {
  MAX_REQUESTS_PER_HOUR,
  MIN_REQUEST_INTERVAL_MS,
  REFRESHED_MISSIONS,
  REQUEST_COUNT_WINDOW_MS,
  RUN_LEASE_MS,
} from "../src/horizons/requests";
import { scheduleSwitch } from "../src/publisher/schedule";
import { isStopped, mayFetch } from "../src/source-state";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { applyAlerts } from "./alerts";
import { horizonsMoonValidator, horizonsStoredValidator } from "./schema";
import { currentStop } from "./sourceStops";
import { noteSource } from "./sourcesNotes";
import { HORIZONS_RUNS_READ } from "../src/sources-file/rules";

const SOURCE = "horizons";
/** Request rows older than this no longer count for anything. */
const KEEP_REQUESTS_MS = 2 * REQUEST_COUNT_WINDOW_MS;

const requestValidator = v.union(
  v.literal("probe"),
  v.literal("minute"),
  v.literal("tenMinute"),
  v.literal("hourly"),
  v.literal("moon"),
);
const answeredValidator = v.object({
  requestedAt: v.number(),
  answeredAt: v.number(),
  status: v.union(v.number(), v.null()),
  error: v.boolean(),
});

async function missionDoc(
  ctx: QueryCtx,
  missionId: string,
): Promise<Doc<"horizonsMissions"> | null> {
  return await ctx.db
    .query("horizonsMissions")
    .withIndex("by_mission_id", (q) => q.eq("missionId", missionId))
    .first();
}

/** The requests of the last two hours, which cover the hourly count and the spacing. */
async function recentRequests(ctx: QueryCtx, nowMs: number) {
  return await ctx.db
    .query("horizonsRequests")
    .withIndex("by_requested_at", (q) =>
      q.gt("requestedAt", nowMs - KEEP_REQUESTS_MS),
    )
    .take(100);
}

/** Records each answered request's status, and when it was answered, on its row. */
async function recordStatuses(
  ctx: MutationCtx,
  answered: readonly {
    requestedAt: number;
    answeredAt: number;
    status: number | null;
    error: boolean;
  }[],
): Promise<void> {
  for (const { requestedAt, answeredAt, status, error } of answered) {
    const row = await ctx.db
      .query("horizonsRequests")
      .withIndex("by_requested_at", (q) => q.eq("requestedAt", requestedAt))
      .first();
    if (row && row.answeredAt === undefined) {
      await ctx.db.patch(row._id, { status, error, answeredAt });
    }
  }
}

/**
 * Takes the job's lease for the mission, unless the source is stopped or
 * another run holds it, and gives the solution stored, if any. A lease
 * left by a run that died runs out after `RUN_LEASE_MS`.
 */
export const beforeRun = internalMutation({
  args: { missionId: v.string() },
  handler: async (ctx, { missionId }) => {
    const nowMs = Date.now();
    const permission = mayFetch(
      // The job has already found fetching on; this checks the stop.
      { enabled: true, baseUrl: "", userAgent: "" },
      await currentStop(ctx, SOURCE),
    );
    if (!permission.may) {
      return { go: false as const, reason: `Horizons is ${permission.reason}` };
    }
    const existing = await missionDoc(ctx, missionId);
    if (existing?.lease && existing.lease.until > nowMs) {
      return {
        go: false as const,
        reason: `Another run, started at ${new Date(existing.lease.runId).toISOString()}, holds the job until ${new Date(existing.lease.until).toISOString()}.`,
      };
    }
    const lease = { runId: nowMs, until: nowMs + RUN_LEASE_MS };
    if (existing) await ctx.db.patch(existing._id, { lease });
    else {
      await ctx.db.insert("horizonsMissions", {
        missionId,
        lease,
        lastRun: null,
        stored: null,
      });
    }
    return {
      go: true as const,
      runId: nowMs,
      stored: existing?.stored ?? null,
      moon: existing?.moon ?? null,
    };
  },
});

/**
 * The gate before each request, checked when it is made: the run still
 * holds the lease, the source is not stopped, fewer than
 * `MAX_REQUESTS_PER_HOUR` were made in the last hour, and none answered
 * in the last `MIN_REQUEST_INTERVAL_MS`, nor started then and still
 * unanswered (`waitUntil` says when one may be). If all
 * hold, the request is recorded before it is made. `answered` gives the
 * statuses of the run's requests before it.
 */
export const beforeRequest = internalMutation({
  args: {
    missionId: v.string(),
    runId: v.number(),
    request: requestValidator,
    answered: v.array(answeredValidator),
  },
  handler: async (ctx, { missionId, runId, request, answered }) => {
    const nowMs = Date.now();
    await recordStatuses(ctx, answered);
    const doc = await missionDoc(ctx, missionId);
    if (doc?.lease?.runId !== runId || doc.lease.until <= nowMs) {
      return {
        go: false as const,
        reason: "The run no longer holds the job's lease.",
      };
    }
    if (isStopped(await currentStop(ctx, SOURCE))) {
      return { go: false as const, reason: "Horizons is stopped." };
    }
    const recent = await recentRequests(ctx, nowMs);
    const lastHour = recent.filter(
      ({ requestedAt }) => requestedAt > nowMs - REQUEST_COUNT_WINDOW_MS,
    );
    if (lastHour.length >= MAX_REQUESTS_PER_HOUR) {
      return {
        go: false as const,
        reason: `${String(lastHour.length)} requests were made to Horizons in the last hour, the most allowed (${String(MAX_REQUESTS_PER_HOUR)}).`,
      };
    }
    // From each request's answer; from its start while it has none.
    const latest = Math.max(
      0,
      ...recent.map(({ requestedAt, answeredAt }) => answeredAt ?? requestedAt),
    );
    if (latest > nowMs - MIN_REQUEST_INTERVAL_MS) {
      return {
        go: false as const,
        reason: `Horizons last answered, or was asked, less than ${String(MIN_REQUEST_INTERVAL_MS / 1000)} s ago.`,
        waitUntil: latest + MIN_REQUEST_INTERVAL_MS,
      };
    }
    await ctx.db.insert("horizonsRequests", {
      requestedAt: nowMs,
      missionId,
      request,
      status: null,
      error: false,
    });
    // Rows that no longer count, a few at a time, so the table stays small.
    const old = await ctx.db
      .query("horizonsRequests")
      .withIndex("by_requested_at", (q) =>
        q.lte("requestedAt", nowMs - KEEP_REQUESTS_MS),
      )
      .take(10);
    for (const row of old) await ctx.db.delete(row._id);
    return { go: true as const, requestedAt: nowMs };
  },
});

const stopValidator = v.object({
  kind: v.union(
    v.literal("blocked"),
    v.literal("rateLimited"),
    v.literal("stoppedOnAnswer"),
  ),
  message: v.string(),
});

/** Stops the source with its urgent alert, unless a stop is in place already. */
async function stopSource(
  ctx: MutationCtx,
  stop: {
    kind: "blocked" | "rateLimited" | "stoppedOnAnswer";
    message: string;
  },
  at: number,
): Promise<boolean> {
  if (isStopped(await currentStop(ctx, SOURCE))) return false;
  await ctx.db.insert("sourceStops", {
    source: SOURCE,
    stoppedAt: at,
    reason: stop.message,
    clearedAt: null,
  });
  await applyAlerts(
    ctx,
    { source: SOURCE, file: null, link: null },
    [
      {
        op: "raise",
        key: `stop:${String(at)}`,
        kind: stop.kind,
        message: stop.message,
      },
    ],
    at,
  );
  return true;
}

/**
 * Records what a run gave and gives the lease back: the statuses of its
 * requests, the stop of the source and its urgent alert, or an alert for
 * the hourly digest, and the solution to store, which replaces the one
 * stored, with its states, and the same for the Moon's positions. When
 * either is stored while the scheduled publisher is on, the mission is
 * checked now (`publisherSchedule:checkNow`), rather than at its next
 * 12-hour check.
 */
export const finishRun = internalMutation({
  args: {
    missionId: v.string(),
    runId: v.number(),
    result: v.union(
      v.literal("unchanged"),
      v.literal("changed"),
      v.literal("stopped"),
      v.literal("noAnswer"),
      v.literal("notStored"),
    ),
    summary: v.string(),
    answered: v.array(answeredValidator),
    stop: v.optional(stopValidator),
    digest: v.optional(
      v.object({
        kind: v.union(v.literal("failing"), v.literal("unusable")),
        message: v.string(),
      }),
    ),
    store: v.optional(
      v.object({
        stored: v.object({
          ...horizonsStoredValidator.fields,
          statesId: v.null(),
        }),
        states: v.bytes(),
      }),
    ),
    moon: v.optional(
      v.object({
        stored: v.object({
          ...horizonsMoonValidator.fields,
          statesId: v.null(),
        }),
        states: v.bytes(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const nowMs = Date.now();
    await recordStatuses(ctx, args.answered);
    const stopped =
      args.stop === undefined ? false : await stopSource(ctx, args.stop, nowMs);
    if (args.digest !== undefined) {
      await applyAlerts(
        ctx,
        { source: SOURCE, file: null, link: null },
        [
          {
            op: "raise",
            key: `${args.digest.kind}:${String(args.runId)}`,
            kind: args.digest.kind,
            message: args.digest.message,
          },
        ],
        nowMs,
      );
    }
    const doc = await missionDoc(ctx, args.missionId);
    if (doc === null) {
      throw new Error(`No run of ${args.missionId} is recorded.`);
    }
    let { stored } = doc;
    let moon = doc.moon ?? null;
    let publishAsked = false;
    if (args.moon !== undefined) {
      const statesId = await ctx.db.insert("horizonsMoonStates", {
        missionId: args.missionId,
        digest: args.moon.stored.digest,
        states: args.moon.states,
        storedAt: nowMs,
      });
      if (moon !== null) await ctx.db.delete(moon.statesId);
      moon = { ...args.moon.stored, statesId };
    }
    if (args.store !== undefined) {
      const statesId = await ctx.db.insert("horizonsTrackedStates", {
        missionId: args.missionId,
        digest: args.store.stored.digest,
        states: args.store.states,
        storedAt: nowMs,
      });
      // Only the latest is kept: the one replaced is deleted, by its id,
      // with no query over the table (Convex may still count the delete
      // as a read of the document, about 19 KB a change).
      if (doc.stored !== null) await ctx.db.delete(doc.stored.statesId);
      stored = { ...args.store.stored, statesId };
    }
    if (
      (args.store !== undefined || args.moon !== undefined) &&
      scheduleSwitch(process.env).on
    ) {
      await ctx.scheduler.runAfter(0, internal.publisherSchedule.checkNow, {
        missionId: args.missionId,
      });
      publishAsked = true;
    }
    await ctx.db.patch(doc._id, {
      // A run whose lease was taken over leaves the newer run's alone.
      ...(doc.lease?.runId === args.runId ? { lease: null } : {}),
      lastRun: {
        startedAt: args.runId,
        endedAt: nowMs,
        result: args.result,
        requests: args.answered.length,
        summary: args.summary,
      },
      stored,
      moon,
    });
    if (HORIZONS_RUNS_READ.has(args.result)) {
      const read = args.answered
        .filter(({ status }) => status === 200)
        .map(({ answeredAt }) => answeredAt);
      await noteSource(ctx, {
        source: "jpl-horizons",
        answeredMs: read.length === 0 ? nowMs : Math.max(...read),
      });
    }
    return {
      stopped,
      stored: args.store !== undefined,
      moonStored: args.moon !== undefined,
      publishAsked,
    };
  },
});

/**
 * A run that threw after it took the lease, before it could record what it
 * gave, such as on a fault in the library or in the job's own code: the
 * statuses of the requests it made, the run recorded as `failed`, an alert
 * for the hourly digest (`failing`), and the lease given back. The stored
 * positions are left as they were, and the source is not stopped: the
 * next run tries again.
 */
export const failRun = internalMutation({
  args: {
    missionId: v.string(),
    runId: v.number(),
    answered: v.array(answeredValidator),
    reason: v.string(),
  },
  handler: async (ctx, { missionId, runId, answered, reason }) => {
    const nowMs = Date.now();
    await recordStatuses(ctx, answered);
    const message = `Horizons' tables of ${missionId}: the run failed (${reason}). The last good positions are kept, nothing was stored, and the next run tries again.`;
    await applyAlerts(
      ctx,
      { source: SOURCE, file: null, link: null },
      [
        {
          op: "raise",
          key: `failing:${String(runId)}`,
          kind: "failing",
          message,
        },
      ],
      nowMs,
    );
    const doc = await missionDoc(ctx, missionId);
    if (doc === null) return { recorded: false };
    await ctx.db.patch(doc._id, {
      ...(doc.lease?.runId === runId ? { lease: null } : {}),
      lastRun: {
        startedAt: runId,
        endedAt: nowMs,
        result: "failed",
        requests: answered.length,
        summary: message,
      },
    });
    return { recorded: true };
  },
});

/**
 * The fallback when a run could not be recorded at all: the source stops,
 * so that a person looks before anything more is asked.
 */
export const recordFailure = internalMutation({
  args: { missionId: v.string(), reason: v.string() },
  handler: async (ctx, { missionId, reason }) => {
    const stopped = await stopSource(
      ctx,
      {
        kind: "stoppedOnAnswer",
        message: `Horizons' tables of ${missionId}: the run could not be recorded (${reason}), so fetching from Horizons has stopped until the maintainer clears the stop. The last good positions are kept.`,
      },
      Date.now(),
    );
    return { stopped };
  },
});

/** For the publisher: the mission's stored solution, without its states, or `null`. */
export const storedSolution = internalQuery({
  args: { missionId: v.string() },
  handler: async (ctx, { missionId }) =>
    (await missionDoc(ctx, missionId))?.stored ?? null,
});

/** For the publisher: the stored solution's states, if they are the ones with this digest. */
export const storedStates = internalQuery({
  args: { missionId: v.string(), digest: v.string() },
  handler: async (ctx, { missionId, digest }) => {
    const row = await ctx.db
      .query("horizonsTrackedStates")
      .withIndex("by_mission_id", (q) => q.eq("missionId", missionId))
      .first();
    return row?.digest === digest ? row.states : null;
  },
});

/**
 * For the publisher: the Moon's stored positions over the mission, where
 * they were fetched after the data folder's file of them, with their
 * states; `null` where they were not, or none are stored. One query, so
 * that the record and its states are of one moment: a run that stores new
 * ones and deletes these cannot come between the two reads. `states` is
 * `null` where the record's states are missing.
 */
export const storedMoonInUse = internalQuery({
  args: { missionId: v.string(), fileFetchedAtMs: v.number() },
  handler: async (ctx, { missionId, fileFetchedAtMs }) => {
    const moon = (await missionDoc(ctx, missionId))?.moon ?? null;
    if (moon === null || moon.fetchedAtMs <= fileFetchedAtMs) return null;
    const row = await ctx.db.get(moon.statesId);
    return {
      digest: moon.digest,
      states: row?.digest === moon.digest ? row.states : null,
    };
  },
});

/**
 * For the maintainer: whether fetching is on and the source stopped, and for
 * each mission the job refreshes, its last run and the solution stored,
 * without its states. It makes no request and changes nothing.
 */
export const status = internalQuery({
  args: {},
  handler: async (ctx) => {
    const stop = await currentStop(ctx, SOURCE);
    const settings = readHorizonsFetchSettings(process.env);
    const missions = [];
    for (const { missionId } of REFRESHED_MISSIONS) {
      const doc = await missionDoc(ctx, missionId);
      missions.push({
        missionId,
        lease: doc?.lease ?? null,
        lastRun: doc?.lastRun ?? null,
        stored: doc?.stored ?? null,
        moon: doc?.moon ?? null,
      });
    }
    return {
      fetching: settings.enabled ? "on" : settings.reason,
      stop,
      missions,
    };
  },
});
