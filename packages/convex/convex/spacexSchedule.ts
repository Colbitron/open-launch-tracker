/**
 * The planner the cron job runs once a minute, and the watchdog that runs
 * every five (crons.ts).
 *
 * The planner reads what is stored, asks `planFetches`
 * (src/spacex/cadence.ts) what is due, and schedules the jobs in spacex.ts.
 * Between answers nothing it relies on changes, so after planning it skips
 * runs until the plan's next time, and most runs read and write two small
 * documents. Every run that completes is recorded, in its own document and
 * in its minute's slot (`spacexPlannerRuns`), so the watchdog can tell when
 * runs stop completing.
 *
 * The two cron jobs fire at the same instant, and Convex retries a mutation
 * that read a document a concurrent mutation wrote. So the watchdog reads
 * nothing a planner run that overlaps it writes: not the planner's document,
 * only the slots of minutes that run cannot be in, and it keeps its open
 * stalls in a document of its own, `spacexWatchdog`, which the planner
 * never reads.
 */
import {
  readScheduledFiles,
  readSpaceXFetchSettings,
} from "../src/spacex/fetch-settings";
import {
  MAX_PLANNED_MISSIONS,
  nearestMissions,
  plannerMayWait,
  planFetches,
  plannerRunSlot,
  settledPlannerRuns,
  stalls,
  type CadenceMission,
  type FileCadence,
  type Stall,
} from "../src/spacex/cadence";
import { unfinishedStore } from "../src/attempts";
import { effectiveNotBefore, mayFetch } from "../src/source-state";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { applyAlerts } from "./alerts";
import { currentStop, markPlannerDue } from "./sourceStops";
import {
  attemptStateOf,
  findState,
  stateFor,
  subjectOf,
} from "./spacexRecords";

/** The countdown file holds at most 1,000 entries (its reader's cap). */
const MAX_COUNTDOWN_ENTRIES = 1000;

async function plannerDoc(ctx: MutationCtx): Promise<Doc<"spacexPlanner">> {
  let planner = await ctx.db.query("spacexPlanner").first();
  if (!planner) {
    await markPlannerDue(ctx);
    planner = await ctx.db.query("spacexPlanner").first();
  }
  if (!planner) throw new Error("The planner's document is missing.");
  return planner;
}

/**
 * Records a completed run: in the planner's document, with `more`, and in
 * its minute's slot for the watchdog.
 */
async function recordRun(
  ctx: MutationCtx,
  planner: Doc<"spacexPlanner">,
  run: { lastCompletedAt: number; fetchingOnSince: number | null },
  more: Partial<Doc<"spacexPlanner">> = {},
): Promise<void> {
  await ctx.db.patch(planner._id, { ...run, ...more });
  const slot = plannerRunSlot(run.lastCompletedAt);
  const fields = {
    slot,
    completedAt: run.lastCompletedAt,
    fetchingOnSince: run.fetchingOnSince,
  };
  const existing = await ctx.db
    .query("spacexPlannerRuns")
    .withIndex("by_slot", (q) => q.eq("slot", slot))
    .first();
  if (existing) await ctx.db.patch(existing._id, fields);
  else await ctx.db.insert("spacexPlannerRuns", fields);
}

const cadenceOf = (
  state: Doc<"spacexFileStates"> | null,
  nowMs: number,
): FileCadence => ({
  lastScheduledAt: state?.lastScheduledAt ?? null,
  badTries: state?.consecutiveBadTries ?? 0,
  notBefore: effectiveNotBefore(state?.notBefore ?? null, nowMs),
});

/**
 * Clears a not-before time further ahead than any `Retry-After` honored,
 * which only a clock that jumped back can leave.
 */
async function correctNotBefore(
  ctx: MutationCtx,
  state: Doc<"spacexFileStates"> | null,
  nowMs: number,
): Promise<void> {
  if (
    state?.notBefore != null &&
    effectiveNotBefore(state.notBefore, nowMs) === null
  ) {
    await ctx.db.patch(state._id, { notBefore: null });
  }
}

export const plan = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const planner = await plannerDoc(ctx);
    const settings = readSpaceXFetchSettings(process.env);
    const ran = {
      lastCompletedAt: nowMs,
      fetchingOnSince: settings.enabled
        ? (planner.fetchingOnSince ?? nowMs)
        : null,
    };
    const permission = mayFetch(settings, await currentStop(ctx, "spacex"));
    if (!permission.may) {
      await recordRun(ctx, planner, ran);
      return { planned: false, reason: permission.reason };
    }
    const scheduled = readScheduledFiles(process.env);
    if (!scheduled.ok) {
      await recordRun(ctx, planner, ran);
      return { planned: false, reason: scheduled.reason };
    }
    if (plannerMayWait(planner.nextPlanAt, nowMs)) {
      await recordRun(ctx, planner, ran);
      return {
        planned: false,
        reason: `Nothing is due before ${new Date(planner.nextPlanAt).toISOString()}.`,
      };
    }

    // Every listed entry is considered; the nearest to their T-zero are kept.
    const listed = await ctx.db
      .query("spacexCountdown")
      .withIndex("by_listed", (q) => q.eq("listed", true))
      .take(MAX_COUNTDOWN_ENTRIES);
    const missions: CadenceMission[] = [];
    for (const { correlationId, entry } of nearestMissions(
      listed.map((doc) => ({ ...doc, tZeroMs: doc.entry.tZeroMs })),
      nowMs,
      MAX_PLANNED_MISSIONS,
    )) {
      const listEntry = await ctx.db
        .query("spacexMissionList")
        .withIndex("by_correlation_id", (q) =>
          q.eq("correlationId", correlationId),
        )
        .first();
      const link = listEntry?.link ?? null;
      const detailState =
        link === null ? null : await findState(ctx, "missionDetail", link);
      await correctNotBefore(ctx, detailState, nowMs);
      missions.push({
        correlationId,
        tZeroMs: entry.tZeroMs,
        tZeroPaused: entry.tZeroPaused,
        link,
        lastPlannedEventSeconds: detailState?.lastPlannedEventSeconds ?? null,
        vehicleTrackerEnabled: detailState?.vehicleTrackerEnabled ?? null,
        detail: cadenceOf(detailState, nowMs),
      });
    }
    const countdownState = await stateFor(ctx, "countdown", null);
    const missionListState = await stateFor(ctx, "missionList", null);
    const trackerState = await stateFor(ctx, "vehicleTracker", null);

    for (const state of [countdownState, missionListState, trackerState]) {
      await correctNotBefore(ctx, state, nowMs);
    }
    const result = planFetches({
      nowMs,
      missions,
      files: {
        countdown: cadenceOf(countdownState, nowMs),
        missionList: cadenceOf(missionListState, nowMs),
        vehicleTracker: cadenceOf(trackerState, nowMs),
      },
      finalReadsScheduledFor: countdownState.finalReadsScheduledFor,
    });

    // Scheduling sets each file's last scheduled time to now, which also
    // corrects one left in the future by a clock that jumped back.
    // Only the files SPACEX_SCHEDULED_FILES allows, if it is set. One left
    // out is never requested, and its last scheduled time stays as it was.
    const fetches = result.fetches.filter((fetch) =>
      scheduled.files.has(fetch.file),
    );
    for (const fetch of fetches) {
      switch (fetch.file) {
        case "countdown":
          await ctx.scheduler.runAt(
            fetch.atMs,
            internal.spacex.fetchCountdown,
            { finalRead: fetch.finalRead },
          );
          if (fetch.finalRead === null) {
            await ctx.db.patch(countdownState._id, { lastScheduledAt: nowMs });
          }
          break;
        case "missionList":
          await ctx.scheduler.runAt(
            fetch.atMs,
            internal.spacex.fetchMissionList,
            {},
          );
          await ctx.db.patch(missionListState._id, { lastScheduledAt: nowMs });
          break;
        case "missionDetail": {
          await ctx.scheduler.runAt(
            fetch.atMs,
            internal.spacex.fetchMissionDetail,
            { link: fetch.link },
          );
          const state = await stateFor(ctx, "missionDetail", fetch.link);
          await ctx.db.patch(state._id, { lastScheduledAt: nowMs });
          break;
        }
        case "vehicleTracker":
          await ctx.scheduler.runAt(
            fetch.atMs,
            internal.spacex.fetchVehicleTracker,
            {},
          );
          await ctx.db.patch(trackerState._id, { lastScheduledAt: nowMs });
          break;
      }
    }
    await ctx.db.patch(countdownState._id, {
      // Final reads are recorded only when they were scheduled, so adding
      // the countdown file back inside the last two minutes still makes them.
      finalReadsScheduledFor: scheduled.files.has("countdown")
        ? result.finalReadsScheduledFor
        : countdownState.finalReadsScheduledFor,
    });
    await recordRun(ctx, planner, ran, { nextPlanAt: result.nextPlanAtMs });
    return {
      planned: true,
      scheduled: fetches.map((fetch) => ({
        ...fetch,
        at: new Date(fetch.atMs).toISOString(),
      })),
      nextPlanAt: new Date(result.nextPlanAtMs).toISOString(),
    };
  },
});

const STALL_MESSAGES: Readonly<Record<Stall, string>> = {
  planner:
    "The SpaceX planner has not completed a run in over 5 minutes while fetching is on, so nothing is being scheduled. Its cron runs may be skipped, or it may fail on every run: see the deployment's logs.",
  tries:
    "No SpaceX file has been tried in over 45 minutes while fetching is on and the source is not stopped. The jobs may be failing before they record anything: see the deployment's logs.",
};

/**
 * The watchdog: alerts once when the planner stops completing runs, or no
 * file is tried, while fetching is on, and once when that ends.
 */
export const watch = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const settled = settledPlannerRuns(nowMs);
    let lastRun: {
      completedAt: number;
      fetchingOnSince: number | null;
    } | null = null;
    for (const slot of settled.slots) {
      const run = await ctx.db
        .query("spacexPlannerRuns")
        .withIndex("by_slot", (q) => q.eq("slot", slot))
        .first();
      if (run && (lastRun === null || run.completedAt > lastRun.completedAt)) {
        lastRun = run;
      }
    }
    const watchdog = await ctx.db.query("spacexWatchdog").first();
    // Just after `spacexPlannerRuns` and `spacexWatchdog` were added, the
    // planner's document is the only record; once both hold one, it is
    // never read.
    const planner =
      lastRun === null || watchdog === null
        ? await ctx.db.query("spacexPlanner").first()
        : null;
    if (lastRun === null && planner && planner.lastCompletedAt > 0) {
      lastRun = {
        completedAt: planner.lastCompletedAt,
        fetchingOnSince: planner.fetchingOnSince,
      };
    }
    const settings = readSpaceXFetchSettings(process.env);
    const permission = mayFetch(settings, await currentStop(ctx, "spacex"));
    const states = await ctx.db.query("spacexFileStates").collect();
    // Stores begun and never finished: the job was stopped between
    // recording its try and storing it.
    const givenUp: string[] = [];
    for (const state of states) {
      const unfinished = unfinishedStore(
        attemptStateOf(state),
        nowMs,
        subjectOf(state.file, state.link),
      );
      if (!unfinished) continue;
      await applyAlerts(
        ctx,
        { file: state.file, link: state.link },
        unfinished.alerts,
        nowMs,
      );
      await ctx.db.patch(state._id, unfinished.state);
      givenUp.push(subjectOf(state.file, state.link));
    }
    let found: Stall[] = [];
    if (permission.may) {
      const tried = states
        .map((state) => state.lastTriedAt)
        .filter((at): at is number => at !== null);
      found = stalls({
        nowMs,
        plannerRunsUpTo: settled.upToMs,
        lastPlannerRunAt: lastRun?.completedAt ?? null,
        lastTriedAt: tried.length === 0 ? null : Math.max(...tried),
        fetchingOnSince: lastRun?.fetchingOnSince ?? null,
      });
    }
    const open = watchdog?.stallsOpen ?? planner?.stallsOpen ?? [];
    const instructions = [
      ...found
        .filter((stall) => !open.includes(stall))
        .map((stall) => ({
          op: "raise" as const,
          key: `stall:${stall}`,
          kind: "stalled" as const,
          message: STALL_MESSAGES[stall],
        })),
      ...open
        .filter((stall) => !found.includes(stall as Stall))
        .map((stall) => ({
          op: "raise" as const,
          key: `stall:${stall}:recovered`,
          kind: "recovered" as const,
          message: `The SpaceX ${stall === "planner" ? "planner completes runs" : "files are tried"} again.`,
        })),
    ];
    await applyAlerts(ctx, { file: null, link: null }, instructions, nowMs);
    if (watchdog) await ctx.db.patch(watchdog._id, { stallsOpen: found });
    else await ctx.db.insert("spacexWatchdog", { stallsOpen: found });
    return {
      stalls: found,
      alerted: instructions.map((i) => i.key),
      unfinishedStores: givenUp,
    };
  },
});
