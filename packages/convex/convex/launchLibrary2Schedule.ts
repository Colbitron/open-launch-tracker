/**
 * The Launch Library 2 planner, which a cron job runs every five minutes
 * (crons.ts). While fetching is off it returns at once, touching nothing.
 * While it is on and the source is not stopped, it gives up any store
 * begun and never finished, then asks `planLaunchLibrary2Fetches`
 * (src/launch-library-2/cadence.ts) which queries are due, within the
 * hourly limit, and schedules the job in launchLibrary2.ts for each.
 * Whether it is inside a live window comes from the scheduled T-zeros of
 * the launches the job has stored, so it makes no request of its own.
 *
 * And the stall watch, `watch`, which a cron job runs every 5 minutes
 * (crons.ts).
 */
import { unfinishedStore } from "../src/attempts";
import {
  LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
  liveWindowTZeroRange,
  planLaunchLibrary2Fetches,
  type NearLaunch,
} from "../src/launch-library-2/cadence";
import { isFinalStatus } from "../src/live-timing";
import { readLaunchLibrary2FetchSettings } from "../src/launch-library-2/fetch-settings";
import {
  LAUNCH_LIBRARY_2_QUERIES,
  type LaunchLibrary2Query,
} from "../src/launch-library-2/requests";
import {
  findStall,
  liveWindowOpenedAt,
  watchStep,
  watchTimeAfter,
  type QueryTries,
} from "../src/launch-library-2/stall";
import { effectiveNotBefore, isStopped, mayFetch } from "../src/source-state";
import { internal } from "./_generated/api";
import { internalMutation, type QueryCtx } from "./_generated/server";
import { applyAlerts } from "./alerts";
import {
  attemptStateOf,
  findState,
  recentRequestTimes,
  stateFor,
  subjectOf,
} from "./launchLibrary2Records";
import { currentStop } from "./sourceStops";

/** At most this many stored launches are read to tell how often to ask. */
const NEAR_LAUNCHES_READ = 10;

/**
 * The stored launches whose T-zero can pace the queries now, from a day
 * back to an hour ahead, each with whether its status is final. A few are
 * enough: SpaceX launches are about two days apart.
 */
async function nearLaunches(
  ctx: QueryCtx,
  nowMs: number,
  /** Only the live window's range, 3 hours back, as the stall watch needs: half the planner's reads on most days. */
  liveOnly = false,
): Promise<NearLaunch[]> {
  const range = liveWindowTZeroRange(nowMs, liveOnly);
  const near = await ctx.db
    .query("launchLibrary2Launches")
    .withIndex("by_scheduled_t_zero", (q) =>
      q
        .gt("launch.scheduledTZeroMs", range.afterMs)
        .lte("launch.scheduledTZeroMs", range.untilMs),
    )
    .take(NEAR_LAUNCHES_READ);
  return near.map(({ launch }) => ({
    tZeroMs: launch.scheduledTZeroMs,
    final: isFinalStatus(launch.status),
    landingDue: launch.stages.some(
      ({ landing }) =>
        landing?.attempted === true && landing.succeeded === null,
    ),
  }));
}

export const plan = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const settings = readLaunchLibrary2FetchSettings(process.env);
    if (!settings.enabled) return { planned: false, reason: settings.reason };
    const permission = mayFetch(
      settings,
      await currentStop(ctx, "launchLibrary2"),
    );
    if (!permission.may) return { planned: false, reason: permission.reason };

    const states = {
      upcoming: await stateFor(ctx, "upcoming"),
      previous: await stateFor(ctx, "previous"),
    };
    const givenUp: string[] = [];
    for (const query of LAUNCH_LIBRARY_2_QUERIES) {
      const state = states[query];
      // A store begun and never finished: the job was stopped between
      // recording its try and storing it.
      const unfinished = unfinishedStore(
        attemptStateOf(state),
        nowMs,
        subjectOf(query),
      );
      if (unfinished) {
        await applyAlerts(
          ctx,
          { source: "launchLibrary2", file: query, link: null },
          unfinished.alerts,
          nowMs,
        );
        await ctx.db.patch(state._id, unfinished.state);
        givenUp.push(subjectOf(query));
      }
      // A not-before time further ahead than any Retry-After honored is
      // left only by a clock that jumped back.
      if (
        state.notBefore !== null &&
        effectiveNotBefore(
          state.notBefore,
          nowMs,
          LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
        ) === null
      ) {
        await ctx.db.patch(state._id, { notBefore: null });
      }
    }

    const fetches = planLaunchLibrary2Fetches({
      nowMs,
      queries: {
        upcoming: states.upcoming,
        previous: states.previous,
      },
      requestTimes: await recentRequestTimes(ctx),
      launches: await nearLaunches(ctx, nowMs),
    });
    for (const fetch of fetches) {
      await ctx.scheduler.runAt(
        fetch.atMs,
        internal.launchLibrary2.fetchLaunches,
        { query: fetch.query, scheduledAt: nowMs },
      );
      await ctx.db.patch(states[fetch.query]._id, { lastScheduledAt: nowMs });
    }
    return {
      planned: true,
      scheduled: fetches.map((fetch) => ({
        query: fetch.query,
        at: new Date(fetch.atMs).toISOString(),
      })),
      unfinishedStores: givenUp,
    };
  },
});

/**
 * The stall watch, run every 5 minutes by a cron job, and by hand:
 *
 *   pnpm exec convex run launchLibrary2Schedule:watch '{}'
 *
 * It raises `stalled` once when a query has not been tried for longer than
 * its limit (`findStall` in src/launch-library-2/stall.ts) while fetching
 * is on and the source is not stopped, and `recovered` once when every
 * query it named has been tried again. While fetching is off it returns at
 * once, touching nothing, and while the source is stopped it writes
 * nothing. It keeps its state in a document of its own,
 * `launchLibrary2Watchdog`, which the planner and the job never read.
 */
export const watch = internalMutation({
  args: {},
  handler: async (ctx) => {
    const nowMs = Date.now();
    const settings = readLaunchLibrary2FetchSettings(process.env);
    if (!settings.enabled) return { watched: false, reason: settings.reason };
    const stop = await currentStop(ctx, "launchLibrary2");
    const lastCleared = await ctx.db
      .query("sourceStops")
      .withIndex("by_source_and_cleared_at", (q) =>
        q.eq("source", "launchLibrary2"),
      )
      .order("desc")
      .first();
    const watchdog = await ctx.db.query("launchLibrary2Watchdog").first();
    const queries = {} as Record<LaunchLibrary2Query, QueryTries>;
    for (const query of LAUNCH_LIBRARY_2_QUERIES) {
      const state = await findState(ctx, query);
      queries[query] = {
        lastTriedAt: state?.lastTriedAt ?? null,
        notBefore: state?.notBefore ?? null,
      };
    }
    const openedAt = liveWindowOpenedAt(
      await nearLaunches(ctx, nowMs, true),
      nowMs,
    );
    const time = watchTimeAfter(watchdog, nowMs, openedAt !== null);
    const clearedAt = lastCleared?.clearedAt ?? null;
    const finding = findStall({
      nowMs,
      fetchingOn: settings.enabled,
      stopped: isStopped(stop),
      liveWindow:
        openedAt === null
          ? null
          : { openedAt, seenSince: time.liveWindowSeenSince ?? nowMs },
      onSince:
        clearedAt !== null && clearedAt <= nowMs
          ? Math.max(time.watchingSince, clearedAt)
          : time.watchingSince,
      queries,
    });
    if (finding.kind === "notWatched") {
      return { watched: false, reason: finding.reason };
    }
    const step = watchStep(watchdog?.stall ?? null, finding, queries, nowMs);
    if (step.alert) {
      await applyAlerts(
        ctx,
        { source: "launchLibrary2", file: null, link: null },
        [
          {
            op: "raise",
            key:
              step.alert.kind === "stalled"
                ? "stall:tries"
                : "stall:tries:recovered",
            kind: step.alert.kind,
            message: step.alert.message,
          },
        ],
        nowMs,
      );
    }
    const next = { ...time, stall: step.open };
    // Between missions the patch removes `liveWindowSeenSince`.
    if (watchdog) {
      await ctx.db.patch(watchdog._id, {
        liveWindowSeenSince: undefined,
        ...next,
      });
    } else await ctx.db.insert("launchLibrary2Watchdog", next);
    return {
      watched: true,
      finding: finding.kind,
      reason: finding.reason,
      stallOpen: step.open !== null,
      alerted: step.alert?.kind ?? null,
    };
  },
});
