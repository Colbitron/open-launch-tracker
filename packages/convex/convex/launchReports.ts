/**
 * The Launch Library 2 launch matched to a mission, for the publisher to
 * draw a vehicle reported not to have got to its planned end only as far
 * as staging (src/publisher/launch-report.ts). The match is the generation
 * job's, kept by the mission's link, which is its mission id; a mission
 * written by hand keeps the match the job made before its record was
 * written. It only reads.
 */
import type { LaunchLibrary2LaunchReport } from "@open-launch-tracker/flight-model";
import { v } from "convex/values";
import { launchReportOf } from "../src/publisher/launch-report";
import { scheduleSwitch } from "../src/publisher/schedule";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";

/** The mission's matched launch, by the generation job's match; `null` for none. */
async function matchedLaunchId(
  ctx: QueryCtx,
  missionId: string,
): Promise<string | null> {
  const generated = await ctx.db
    .query("generatedMissions")
    .withIndex("by_link", (q) => q.eq("link", missionId))
    .first();
  return generated?.latest.inputs.launch?.launchId ?? null;
}

export const matchedLaunch = internalQuery({
  args: { missionId: v.string() },
  handler: async (ctx, { missionId }) => await matchedLaunchId(ctx, missionId),
});

/** The report on a stored launch; `null` for none stored. */
export const launchReport = internalQuery({
  args: { launchId: v.string() },
  handler: async (
    ctx,
    { launchId },
  ): Promise<LaunchLibrary2LaunchReport | null> => {
    const stored = await ctx.db
      .query("launchLibrary2Launches")
      .withIndex("by_launch_id", (q) => q.eq("launchId", launchId))
      .first();
    return launchReportOf(stored?.launch) ?? null;
  },
});

/** Whether a stored launch's change changes its report: its status or a landing's result. */
export function reportChanged(
  before: Doc<"launchLibrary2Launches">["launch"],
  after: Doc<"launchLibrary2Launches">["launch"],
): boolean {
  return (
    JSON.stringify(launchReportOf(before)) !==
    JSON.stringify(launchReportOf(after))
  );
}

/**
 * After a stored launch's report changed, each mission in the scheduled
 * publisher's schedule matched to it is checked again, by a one-off
 * `publisherSchedule:checkNow`: generated or hand-written, and Ended too,
 * since a landing may be reported not successful after the mission's
 * planned end, and the cron checks neither an Ended generated mission nor,
 * for 12 hours, a hand-written one. Only while the schedule is switched
 * on. It reads the schedule and each mission's match, and only when a
 * report changed: a few times a launch.
 */
export async function checkReportedMissions(
  ctx: MutationCtx,
  launchIds: ReadonlySet<string>,
  delayMs: number,
): Promise<void> {
  if (launchIds.size === 0 || !scheduleSwitch(process.env).on) return;
  const schedule = await ctx.db.query("publisherSchedule").first();
  for (const mission of schedule?.missions ?? []) {
    const launchId =
      mission.lastTiming?.launchId ??
      (await matchedLaunchId(ctx, mission.missionId));
    if (launchId !== null && launchIds.has(launchId)) {
      await ctx.scheduler.runAfter(
        delayMs,
        internal.publisherSchedule.checkNow,
        { missionId: mission.missionId, reported: true },
      );
    }
  }
}
