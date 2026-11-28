/**
 * The status composer, run by hand: reads what the stores hold for a
 * generated mission, runs the countdown interpreter and the composer
 * (`src/status-composer/`), and returns the status file it would give,
 * with how each field was decided. It stores nothing, publishes nothing,
 * schedules nothing, raises no alert and requests nothing of any host:
 * every function here only reads, and nothing calls them. The countdown
 * file's tries are read from each mission's lower bound, a day before its
 * entry was first stored (src/publisher/countdown-reads.ts), not all of
 * them.
 *
 *   pnpm exec convex run statusComposer:compose '{"missionId": "nrol136"}'
 *   pnpm exec convex run statusComposer:compose '{"missionId": "nrol136", "presentMs": 1795264170000}'
 *
 * See "The status composer" in the package README.
 */
import { statusFilePath } from "@open-launch-tracker/flight-model";
import { v } from "convex/values";
import { interpretTiming } from "../src/live-timing";
import {
  composeStatus,
  type ComposerAnswer,
  type GeneratedRecordAnswer,
  type SettingsEntry,
} from "../src/status-composer";
import { internal } from "./_generated/api";
import { internalAction, internalQuery } from "./_generated/server";
import {
  CountdownReader,
  readMission,
  type MissionReads as InputReads,
} from "./publisherInputs";

/** What the stores hold for one mission, besides the countdown file's sightings. */
interface MissionReads extends InputReads {
  /** The status file the publisher's store says R2 last took for the mission, as text. */
  previousText: string | null;
}

/** The links of every mission the generation job has kept a row of. */
export const links = internalQuery({
  args: {},
  handler: async (ctx) =>
    (await ctx.db.query("generatedMissions").collect())
      .map(({ link }) => link)
      .sort(),
});

/** What the stores hold for the mission, except the generated record and the sightings. */
export const missionReads = internalQuery({
  args: { link: v.string(), launchId: v.union(v.string(), v.null()) },
  handler: async (ctx, { link, launchId }): Promise<MissionReads> => {
    const published = await ctx.db
      .query("publishedFiles")
      .withIndex("by_path", (q) => q.eq("path", statusFilePath(link)))
      .first();
    return {
      ...(await readMission(ctx, link, launchId)),
      previousText: published?.confirmed?.status?.text ?? null,
    };
  },
});

/**
 * The status file the composer would give each generated mission now, or
 * at `presentMs`, with how each field was decided, or why it refuses.
 * For one mission (`missionId`, its SpaceX link) or every mission the
 * generation job keeps a row of. It only reads: no mutation, no request,
 * no alert, nothing scheduled.
 */
export const compose = internalAction({
  args: {
    missionId: v.optional(v.string()),
    presentMs: v.optional(v.number()),
  },
  handler: async (
    ctx,
    { missionId, presentMs: given },
  ): Promise<{ presentMs: number; missions: ComposerAnswer[] }> => {
    const presentMs = given ?? Date.now();
    const missionIds =
      missionId === undefined
        ? await ctx.runQuery(internal.statusComposer.links, {})
        : [missionId];

    // Each mission's tries from its lower bound, each raw answer's body
    // read once for all of them.
    const reader = new CountdownReader(ctx);
    const missions: ComposerAnswer[] = [];
    for (const link of missionIds) {
      const generated: GeneratedRecordAnswer | null = await ctx.runQuery(
        internal.generationRecords.record,
        { link },
      );
      const reads: MissionReads = await ctx.runQuery(
        internal.statusComposer.missionReads,
        { link, launchId: generated?.latest.inputs.launch?.launchId ?? null },
      );
      const settings: SettingsEntry | null = await ctx.runQuery(
        internal.missionSettings.current,
        { missionId: link },
      );
      const sightingsOfMission = await reader.sightingsFor(reads);
      const timing = interpretTiming({
        presentMs,
        countdown: { stored: reads.countdown, sightings: sightingsOfMission },
        launchLibrary2: reads.launch,
      });
      missions.push(
        composeStatus({
          missionId: link,
          presentMs,
          generated,
          timing,
          sourcesLastAnsweredMs: reads.sources,
          settings:
            settings === null
              ? null
              : { changeId: settings.changeId, lifecycle: settings.lifecycle },
          previousText: reads.previousText,
        }),
      );
    }
    return { presentMs, missions };
  },
});
