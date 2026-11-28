/**
 * What the generation job's scheduled tick (`generation:tick`) reads to
 * decide, and keeps, in its one document, `generationTrigger`: a few small
 * documents a tick, and two writes for each run it starts. See "On a
 * schedule: the trigger" under "The generation job" in the package README.
 *
 *   pnpm exec convex run generationSchedule:state '{}'
 */
import { v } from "convex/values";
import { seenInputsValidator } from "../src/generation/stored-values";
import type { SeenInputs, TriggerState } from "../src/generation/trigger";
import { LAUNCH_LIBRARY_2_QUERIES } from "../src/launch-library-2/requests";
import { internalMutation, internalQuery } from "./_generated/server";
import { findState as findQueryState } from "./launchLibrary2Records";
import { isComplete } from "./spacexData";
import { findState } from "./spacexRecords";

/**
 * The trigger's state and what a tick compares with it: whether the
 * mission list is completely stored, when the countdown file was last
 * fetched, and the stored versions of the mission list, the countdown
 * file, the details of the last run's candidates and Launch Library 2's two
 * queries, each `null` while not completely stored, and when the newest
 * measured orbit document was written. Reads the trigger's document, three
 * or more files' states, two queries' states and the newest measured orbit
 * document: nothing else.
 */
export const view = internalQuery({
  args: {},
  handler: async (ctx) => {
    const doc = await ctx.db.query("generationTrigger").first();
    const list = await findState(ctx, "missionList", null);
    const countdown = await findState(ctx, "countdown", null);
    const versionOf = (state: Parameters<typeof isComplete>[0]) =>
      state !== null && isComplete(state) ? state.storedVersion : null;
    const details: SeenInputs["details"] = [];
    for (const { link } of doc?.seen?.details ?? []) {
      details.push({
        link,
        version: versionOf(await findState(ctx, "missionDetail", link)),
      });
    }
    const launchLibrary2: SeenInputs["launchLibrary2"] = {
      upcoming: null,
      previous: null,
    };
    for (const query of LAUNCH_LIBRARY_2_QUERIES) {
      launchLibrary2[query] =
        (await findQueryState(ctx, query))?.storedVersion ?? null;
    }
    const newestOrbit = await ctx.db
      .query("celestrakMeasuredOrbits")
      .withIndex("by_made_at")
      .order("desc")
      .first();
    const state: TriggerState | null =
      doc === null
        ? null
        : {
            lastStartedAt: doc.lastStartedAt,
            lastFinishedAt: doc.lastFinishedAt,
            seen: doc.seen,
            clockDue: doc.clockDue,
            liftoffDue: doc.liftoffDue,
          };
    return {
      state,
      missionListComplete: list !== null && isComplete(list),
      countdownFetchedAt: countdown?.storedFetchedAt ?? null,
      seen: {
        missionList: versionOf(list),
        countdown: versionOf(countdown),
        details,
        launchLibrary2: {
          upcoming: launchLibrary2.upcoming,
          previous: launchLibrary2.previous,
        },
        measuredOrbits: newestOrbit?.madeAt ?? null,
      },
    };
  },
});

/** A tick starts a run: kept first, so that a run that fails is not started again before the gap. */
export const begin = internalMutation({
  args: {
    startedAt: v.number(),
    reason: v.string(),
    changed: v.array(v.string()),
  },
  handler: async (ctx, { startedAt, reason, changed }) => {
    const doc = await ctx.db.query("generationTrigger").first();
    const fields = {
      lastStartedAt: startedAt,
      lastReason: reason,
      lastChanged: changed.slice(0, 50),
    };
    if (doc === null) {
      await ctx.db.insert("generationTrigger", {
        ...fields,
        lastFinishedAt: null,
        seen: null,
        clockDue: [],
        liftoffDue: [],
        lastRunId: null,
      });
    } else {
      await ctx.db.patch(doc._id, fields);
    }
  },
});

/**
 * The run a tick started at `startedAt` finished: what it read, and the
 * moments it leaves due. Kept only if no later tick has started a run
 * since, so that an older run never overwrites a newer one's.
 */
export const finish = internalMutation({
  args: {
    startedAt: v.number(),
    runId: v.string(),
    seen: seenInputsValidator,
    clockDue: v.array(v.number()),
    liftoffDue: v.array(v.number()),
  },
  handler: async (ctx, { startedAt, runId, seen, clockDue, liftoffDue }) => {
    const doc = await ctx.db.query("generationTrigger").first();
    if (doc?.lastStartedAt !== startedAt) return { kept: false };
    await ctx.db.patch(doc._id, {
      lastFinishedAt: Date.now(),
      lastRunId: runId,
      seen,
      clockDue: clockDue.slice(0, 200),
      liftoffDue: liftoffDue.slice(0, 200),
    });
    return { kept: true };
  },
});

/** The trigger's document, its times also as UTC, for a person; `null` before the first run. */
export const state = internalQuery({
  args: {},
  handler: async (ctx) => {
    const doc = await ctx.db.query("generationTrigger").first();
    if (doc === null) return null;
    const utc = (ms: number) => new Date(ms).toISOString();
    return {
      ...doc,
      lastStartedAtUtc: utc(doc.lastStartedAt),
      lastFinishedAtUtc:
        doc.lastFinishedAt === null ? null : utc(doc.lastFinishedAt),
      clockDueUtc: doc.clockDue.map(utc),
      liftoffDueUtc: doc.liftoffDue.map(utc),
    };
  },
});
