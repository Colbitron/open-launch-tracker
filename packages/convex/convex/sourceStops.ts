/**
 * Stopping a source and clearing the stop. A block or a rate-limit answer
 * stops the source when its answer is recorded (spacexRecords.ts and
 * launchLibrary2Records.ts; for Launch Library 2, the third rate-limit
 * answer in a row), and for CelesTrak any answer but a 200 or
 * a launch's 404, "No GP data found", does (celestrakRecords.ts); the
 * maintainer can also stop it, such as on a request to stop that arrives by
 * email, and only the maintainer clears a stop:
 *
 *   pnpm exec convex run sourceStops:clear '{"source": "spacex"}'
 *   pnpm exec convex run sourceStops:clear '{"source": "celestrak"}'
 *   pnpm exec convex run sourceStops:clear '{"source": "horizons"}'
 */
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  afterSourceTry,
  isSoftBlock,
  NO_SOFT_BLOCKS,
  softBlocksFrom,
  type TryOutcome,
} from "../src/source-state";
import { applyAlerts, type AlertSubject } from "./alerts";
import { sourceValidator } from "./schema";

type Source = Doc<"sourceStops">["source"];

/** The stop in place for a source, if any. */
export async function currentStop(
  ctx: QueryCtx,
  source: Source,
): Promise<Doc<"sourceStops"> | null> {
  return await ctx.db
    .query("sourceStops")
    .withIndex("by_source_and_cleared_at", (q) =>
      q.eq("source", source).eq("clearedAt", null),
    )
    .first();
}

/**
 * Applies one try of a source's file to the source's soft-block count, and
 * with `countRateLimits` to its rate-limit count, and stops the source,
 * with one alert, at the third of either in a row (`afterSourceTry`).
 * `newestReadAt` gives the start of the newest request of the source's
 * files that read; it is asked only for an answer that may count. Only a
 * counted answer writes the count. Returns whether it stopped the source.
 */
export async function countSoftBlock(
  ctx: MutationCtx,
  source: Source,
  subject: { file: AlertSubject["file"]; link: string | null; name: string },
  outcome: TryOutcome,
  triedAt: number,
  at: number,
  newestReadAt: () => Promise<number | null>,
  countRateLimits = false,
): Promise<boolean> {
  if (
    !isSoftBlock(outcome) &&
    !(countRateLimits && outcome.kind === "rateLimited")
  ) {
    return false;
  }
  const existing = await ctx.db
    .query("sourceSoftBlocks")
    .withIndex("by_source", (q) => q.eq("source", source))
    .first();
  const after = afterSourceTry(
    existing ?? NO_SOFT_BLOCKS,
    await newestReadAt(),
    outcome,
    triedAt,
    subject.name,
    (await currentStop(ctx, source)) !== null,
    countRateLimits,
  );
  if (after.count !== (existing ?? NO_SOFT_BLOCKS)) {
    if (existing) await ctx.db.patch(existing._id, after.count);
    else await ctx.db.insert("sourceSoftBlocks", { source, ...after.count });
  }
  if (after.stop === null || after.alert === null) return false;
  await ctx.db.insert("sourceStops", {
    source,
    stoppedAt: at,
    reason: after.stop.reason,
    clearedAt: null,
  });
  await applyAlerts(ctx, alertSubject(source, subject), [after.alert], at);
  return true;
}

/** The subject of an alert about a source's file, or about the source itself. */
function alertSubject(
  source: Source,
  { file, link }: { file: AlertSubject["file"]; link: string | null },
): AlertSubject {
  if (source === "spacex") {
    if (file === "upcoming" || file === "previous") {
      throw new Error(`${file} is not one of SpaceX's files.`);
    }
    return { file, link };
  }
  if (source === "celestrak") {
    if (file !== null) throw new Error(`${file} is not a CelesTrak query.`);
    return { source, file, link };
  }
  if (source === "horizons") {
    if (file !== null) throw new Error(`${file} is not a Horizons request.`);
    return { source, file, link: null };
  }
  if (file !== null && file !== "upcoming" && file !== "previous") {
    throw new Error(`${file} is not a Launch Library 2 query.`);
  }
  return { source, file, link: null };
}

/** Makes the planner look again at its next run, as something it relies on changed. */
export async function markPlannerDue(ctx: MutationCtx): Promise<void> {
  const planner = await ctx.db.query("spacexPlanner").first();
  if (planner === null) {
    await ctx.db.insert("spacexPlanner", {
      nextPlanAt: 0,
      lastCompletedAt: 0,
      fetchingOnSince: null,
      stallsOpen: [],
    });
  } else if (planner.nextPlanAt !== 0) {
    await ctx.db.patch(planner._id, { nextPlanAt: 0 });
  }
}

/** The stop in place for a source, or `null`. */
export const current = internalQuery({
  args: { source: sourceValidator },
  handler: async (ctx, { source }) => await currentStop(ctx, source),
});

/** Stops a source until the maintainer clears it, such as on a request to stop. */
export const stop = internalMutation({
  args: { source: sourceValidator, reason: v.string() },
  handler: async (ctx, { source, reason }) => {
    const existing = await currentStop(ctx, source);
    if (existing)
      return { stopped: false, alreadyStoppedSince: existing.stoppedAt };
    const now = Date.now();
    await ctx.db.insert("sourceStops", {
      source,
      stoppedAt: now,
      reason,
      clearedAt: null,
    });
    await applyAlerts(
      ctx,
      alertSubject(source, { file: null, link: null }),
      [
        {
          op: "raise",
          key: `stopped:${String(now)}`,
          kind: "stopped",
          message: `The maintainer stopped fetching from this source: ${reason}`,
        },
      ],
      now,
    );
    return { stopped: true };
  },
});

/** Clears a source's stop, so its files are fetched again from the next planning run. */
export const clear = internalMutation({
  args: { source: sourceValidator },
  handler: async (ctx, { source }) => {
    const existing = await currentStop(ctx, source);
    if (!existing) return { cleared: false, reason: "No stop is in place." };
    const now = Date.now();
    await ctx.db.patch(existing._id, { clearedAt: now });
    // Soft blocks and rate-limit answers requested before the clear no
    // longer count.
    const softBlocks = await ctx.db
      .query("sourceSoftBlocks")
      .withIndex("by_source", (q) => q.eq("source", source))
      .first();
    if (softBlocks) {
      await ctx.db.patch(softBlocks._id, softBlocksFrom(softBlocks, now));
    } else if (source === "launchLibrary2") {
      // Launch Library 2's rate-limit answers count from the clear too.
      await ctx.db.insert("sourceSoftBlocks", {
        source,
        ...softBlocksFrom(NO_SOFT_BLOCKS, now),
      });
    }
    await applyAlerts(
      ctx,
      alertSubject(source, { file: null, link: null }),
      [
        {
          op: "raise",
          key: `stopCleared:${String(now)}`,
          kind: "stopCleared",
          message: `The stop of ${new Date(existing.stoppedAt).toISOString()} was cleared: ${existing.reason}`,
        },
      ],
      now,
    );
    // The Launch Library 2 planner keeps no next time, and CelesTrak's and
    // Horizons' runs come at fixed times or by hand, so only SpaceX's needs
    // telling.
    if (source === "spacex") await markPlannerDue(ctx);
    return { cleared: true, stoppedAt: existing.stoppedAt };
  },
});
