/**
 * What later changes read: one internal query per kind of record, each
 * returning only a completely stored record, or `{ complete: false }`.
 *
 * The rule they apply, to every kind alike: a record is complete when a
 * store of it has finished (`storedVersion` is set), no store is pending
 * (`pendingStore` is `null`), and no store has written rows that its
 * `finishStore` has not confirmed (`batchInProgress` is `null`). Every
 * store step sets `batchInProgress` before it writes, and only a store
 * that finishes clears it, so the rows returned always belong to the
 * `version` stated. While a store is under way, or after one failed or
 * was stopped part-way, the record reads as incomplete until a later
 * store of that file finishes; the next answer, even with the content
 * already stored, stores it again. A caller reading the mission list page
 * by page checks that `version` is the same on every page.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { joinMissionDetail } from "../src/spacex/storing";
import type { Doc } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { findState } from "./spacexRecords";

type FileState = Doc<"spacexFileStates"> | null;

/** Whether a file's stored record reads as complete, by the rule above. */
export const isComplete = (state: FileState) =>
  state !== null &&
  state.storedVersion !== null &&
  state.batchInProgress === null &&
  state.pendingStore === null;

async function stateOf(
  ctx: QueryCtx,
  file: "missionList" | "vehicleTracker",
): Promise<FileState> {
  return await findState(ctx, file, null);
}

/** The listed countdown entries. Stored in one mutation: always complete once stored. */
export const countdown = internalQuery({
  args: {},
  handler: async (ctx) => {
    const state = await findState(ctx, "countdown", null);
    if (!isComplete(state) || state === null) {
      return { complete: false as const };
    }
    const entries = await ctx.db
      .query("spacexCountdown")
      .withIndex("by_listed", (q) => q.eq("listed", true))
      .take(1000);
    return {
      complete: true as const,
      version: state.storedVersion,
      /** When the stored file was last fetched. */
      fetchedAt: state.storedFetchedAt,
      entries: entries.map((doc) => doc.entry),
    };
  },
});

/** One page of the listed missions, or nothing while the list is being stored. */
export const missionList = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const state = await stateOf(ctx, "missionList");
    if (!isComplete(state) || state === null) {
      return { complete: false as const };
    }
    const page = await ctx.db
      .query("spacexMissionList")
      .withIndex("by_listed_and_last_listed_in", (q) => q.eq("listed", true))
      .paginate(paginationOpts);
    return {
      complete: true as const,
      version: state.storedVersion,
      entries: page.page.map(({ link, occurrence, entry }) => ({
        link,
        occurrence,
        entry,
      })),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * One page of the whole stored mission list, unlisted entries too, for the
 * launch matching, which must be given every mission a launch could name
 * ("Matching a launch to a SpaceX mission" in the package README).
 * `readInFull` is false when the store whose content this is was of an
 * answer read only partly (its `storedSha256` is set only for one read in
 * full), so that entries left out of it may be missing.
 */
export const wholeMissionList = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const state = await stateOf(ctx, "missionList");
    if (!isComplete(state) || state === null) {
      return { complete: false as const };
    }
    const page = await ctx.db
      .query("spacexMissionList")
      .withIndex("by_link_and_occurrence")
      .paginate(paginationOpts);
    return {
      complete: true as const,
      version: state.storedVersion,
      readInFull: state.storedSha256 !== null,
      fetchedAt: state.storedFetchedAt,
      entries: page.page.map(({ link, occurrence, listed, entry }) => ({
        link,
        occurrence,
        listed,
        entry,
      })),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** One mission's detail, timelines joined. Stored in one mutation: always complete once stored. */
export const missionDetail = internalQuery({
  args: { link: v.string() },
  handler: async (ctx, { link }) => {
    const state = await findState(ctx, "missionDetail", link);
    const head = await ctx.db
      .query("spacexMissionDetails")
      .withIndex("by_link", (q) => q.eq("link", link))
      .first();
    if (!isComplete(state) || state === null || !head) {
      return { complete: false as const };
    }
    const timelineChunks = await ctx.db
      .query("spacexMissionDetailTimelines")
      .withIndex("by_link", (q) => q.eq("link", link))
      .collect();
    return {
      complete: true as const,
      version: state.storedVersion,
      changedAt: head.changedAt,
      detail: joinMissionDetail({
        head: head.head,
        timelineChunks: timelineChunks.map(
          ({ timeline, chunkIndex, entries }) => ({
            timeline,
            chunkIndex,
            entries,
          }),
        ),
      }),
    };
  },
});

/** The tracker's state and its listed vehicles' current samples, or nothing while it is being stored. */
export const vehicleTracker = internalQuery({
  args: {},
  handler: async (ctx) => {
    const state = await stateOf(ctx, "vehicleTracker");
    const tracker = await ctx.db.query("spacexVehicleTracker").first();
    if (!isComplete(state) || state === null || tracker === null) {
      return { complete: false as const };
    }
    const vehicles = (await ctx.db.query("spacexTrackerVehicles").collect())
      .filter((doc) => doc.listed)
      .map(({ key, current, trajectoryLength }) => ({
        key,
        current,
        trajectoryLength,
      }));
    return {
      complete: true as const,
      version: state.storedVersion,
      header: tracker.header,
      vehicles,
    };
  },
});

/** One vehicle's whole stored trajectory, or nothing while the tracker is being stored. */
export const trackerTrajectory = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const state = await stateOf(ctx, "vehicleTracker");
    const vehicle = (
      await ctx.db.query("spacexTrackerVehicles").collect()
    ).find((doc) => doc.key === key);
    if (!isComplete(state) || state === null || !vehicle) {
      return { complete: false as const };
    }
    const chunks = await ctx.db
      .query("spacexTrackerSampleChunks")
      .withIndex("by_key_generation_and_chunk", (q) =>
        q
          .eq("key", key)
          .eq("generation", vehicle.generation)
          .lt("chunkIndex", vehicle.nextChunkIndex),
      )
      .collect();
    return {
      complete: true as const,
      version: state.storedVersion,
      samples: chunks.flatMap((chunk) => chunk.samples),
    };
  },
});
