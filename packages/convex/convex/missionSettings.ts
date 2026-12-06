/**
 * The table of mission settings: the decision on a mission's lifecycle,
 * to keep it Active or to end it, changed by a command run by hand, with
 * no deploy. Every function is internal, and nothing schedules any of
 * them.
 *
 *   pnpm exec convex run missionSettings:change '{"missionId": "roman", "lifecycle": "end", "endsAt": "2026-12-08T00:00:00Z", "decided": {"by": "maintainer", "on": "2026-12-08", "words": "…"}}'
 *   pnpm exec convex run missionSettings:seedFromFile '{}'
 *   pnpm exec convex run missionSettings:current '{"missionId": "roman"}'
 *   pnpm exec convex run missionSettings:history '{"missionId": "roman"}'
 *   pnpm exec convex run missionSettings:checkFile '{}'
 *
 * Each change is a document of its own, never patched or deleted, so the
 * record the settings file kept in git, of who decided what, when and in
 * what words, is kept here. A mission's latest change is its entry, which
 * the publisher reads at each publish (`settingsEntry` in publisher.ts):
 * a change reaches the published files at the mission's next publish,
 * the scheduled publisher's while `PUBLISHER_SCHEDULED` is on, or a
 * `publisher:publishNow` run by hand.
 */
import {
  MISSION_LIST_PATH,
  readSettings,
} from "@open-launch-tracker/flight-model";
import { v } from "convex/values";
import {
  describeLifecycle,
  lifecycleOverrideOf,
  missionIdsOfDataFolder,
  rawFileEntries,
  readChange,
  sameLifecycle,
  settingsDifferences,
  SETTINGS_FILE,
  tZeroMsOf,
  type TableEntry,
} from "../src/publisher";
import type { LifecycleOverride } from "@open-launch-tracker/flight-model";
import { scheduleSwitch } from "../src/publisher/schedule";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "./_generated/server";
import { confirmedListing } from "./publisherRecords";

const decidedValidator = v.object({
  by: v.string(),
  on: v.string(),
  words: v.string(),
});

/** The mission's latest change, which is its entry; `null` if it has never had one. */
async function latestChange(
  ctx: QueryCtx,
  missionId: string,
): Promise<Doc<"missionSettingsChanges"> | null> {
  return await ctx.db
    .query("missionSettingsChanges")
    .withIndex("by_mission", (q) => q.eq("missionId", missionId))
    .order("desc")
    .first();
}

const publishCommand = (missionId: string) =>
  `pnpm exec convex run publisher:publishNow '{"missionId": "${missionId}"}'`;

const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

/**
 * Whether the mission's files in the bucket now need publishing for its
 * entry to reach them. It errs toward yes: it answers no only when the
 * store shows the entry has reached everything a viewer reads of the
 * mission's lifecycle, the status file and the mission list, each
 * confirmed in the bucket, with nothing owed and nothing that may have
 * landed since. A publish is needed:
 *
 * - while a publish of the mission is under way, or one began and never
 *   finished, which may have read the entry before this change;
 * - when any content of its status file that is or may be in the bucket
 *   was made with another lifecycle, or the store does not say which, or
 *   was made with the same end before that end came;
 * - while a write of its status file may have landed, or its purge is
 *   owed, so a cache may still serve an earlier one;
 * - while the mission list has no confirmed write, a write that may have
 *   landed or a purge owed, or gives the mission another state than its
 *   status file, or the store does not say which. The list is one file for
 *   every mission, so another mission's unsettled write of it counts too.
 *   A write of it R2 refused outright counts only through that state: the
 *   confirmed list is then what the bucket holds;
 * - while the mission has an open publisher alert, whose publish did not
 *   finish clean.
 *
 * Each content of the status file records which change it stands for
 * (`beginWrite`, and `listEntries` for bytes found unchanged), and each of
 * the mission list which state it gives each mission. It does not look at
 * a state that changes with time alone, with no change of settings, such
 * as a status file made before T-zero.
 */
async function publishNeeded(
  ctx: QueryCtx,
  missionId: string,
  entry: LifecycleOverride | undefined,
): Promise<{ needed: boolean; reason: string }> {
  const run = `run ${publishCommand(missionId)}`;
  // An end still to come is said whatever the answer: it reaches the files
  // only at a publish at or after it, which `change` schedules while the
  // scheduled publisher is on.
  const toCome =
    entry?.kind === "end" && entry.endsAtMs > Date.now()
      ? ` The end is still to come: it takes effect at the first publish at or after ${iso(entry.endsAtMs)}. While PUBLISHER_SCHEDULED is on, the scheduled publisher publishes the mission then; otherwise someone must run ${publishCommand(missionId)} then.`
      : "";
  const needed = (reason: string) => ({
    needed: true,
    reason: `${reason}.${toCome}`,
  });
  const lease = await ctx.db.query("publisherLease").first();
  if (
    lease !== null &&
    lease.missionId === missionId &&
    !lease.keptAfterUnconfirmedWrite
  ) {
    return needed(
      lease.expiresAt > Date.now()
        ? `a publish of ${missionId} began at ${iso(lease.startedAt)} and has not finished, so it may have read the entry before this change; once it has, ${run}`
        : `a publish of ${missionId} began at ${iso(lease.startedAt)} and never finished; ${run}`,
    );
  }
  const statusRows = await ctx.db
    .query("publishedFiles")
    .withIndex("by_mission_and_kind", (q) =>
      q.eq("missionId", missionId).eq("kind", "statusFile"),
    )
    .collect();
  const contents = statusRows.flatMap((row) => [
    ...(row.confirmed === null
      ? []
      : [{ content: row.confirmed, where: "the status file in the bucket" }]),
    ...row.maybe.map((content) => ({
      content,
      where: `a write of the status file begun at ${iso(content.begunAt)}, which got no answer or did not finish and so may have landed,`,
    })),
  ]);
  if (contents.length === 0) {
    return {
      needed: false,
      reason: `no status file of ${missionId} is in the bucket, or may be; its first publish applies this entry.${toCome}`,
    };
  }
  for (const { content, where } of contents) {
    const changeId = content.status?.settingsChange;
    if (changeId === undefined) {
      return needed(
        `the store does not say which entry ${where} was made with; ${run}`,
      );
    }
    const change = changeId === null ? null : await ctx.db.get(changeId);
    if (changeId !== null && change === null) {
      return needed(
        `the change ${where} was made with is not in the table; ${run}`,
      );
    }
    const used =
      change === null ? undefined : lifecycleOverrideOf(change.lifecycle);
    if (!sameLifecycle(used, entry)) {
      return needed(
        `${where} was made with ${describeLifecycle(used)}; ${run}`,
      );
    }
    // The same end, made before it came: the file says Active still.
    if (
      entry?.kind === "end" &&
      entry.endsAtMs <= Date.now() &&
      lifecycleStateOf(content.status?.text) !== "Ended"
    ) {
      return needed(
        `${where} was made with the same lifecycle, ${describeLifecycle(entry)}, before that end, which has passed since; ${run}`,
      );
    }
  }
  const [status] = statusRows;
  if (status === undefined || status.confirmed === null) {
    return needed(
      `no status file of ${missionId} is confirmed in the bucket, though one may have landed; ${run}`,
    );
  }
  if (status.maybe.length > 0) {
    return needed(
      `a write of the status file may have landed since the one R2 confirmed, so what the bucket holds is not known; ${run}`,
    );
  }
  if (status.purgeOwed) {
    return needed(
      `the status file's purge is owed, so Cloudflare's cache may still serve an earlier one; ${run}`,
    );
  }
  const state = lifecycleStateOf(status.confirmed.status?.text);
  const list = await ctx.db
    .query("publishedFiles")
    .withIndex("by_path", (q) => q.eq("path", MISSION_LIST_PATH))
    .unique();
  if (!list?.confirmed) {
    return needed(
      `no mission list is confirmed in the bucket, so ${missionId} may not be listed; ${run}`,
    );
  }
  if (list.maybe.length > 0) {
    return needed(
      `a write of the mission list may have landed since the one R2 confirmed, so what it gives ${missionId} is not known; ${run}`,
    );
  }
  if (list.purgeOwed) {
    return needed(
      `the mission list's purge is owed, so Cloudflare's cache may still serve an earlier one; ${run}`,
    );
  }
  const listing = await confirmedListing(ctx, list, missionId);
  if (!listing.known) {
    return needed(
      `the store does not say which state the mission list in the bucket gives ${missionId}; ${run}`,
    );
  }
  const inList = listing.lifecycleState;
  // No entry is never the status file's state, even one that cannot be read.
  if (inList === null || inList !== state) {
    return needed(
      `the mission list in the bucket gives ${missionId} ${inList === null ? "no entry" : `as ${inList}`}, its status file as ${state ?? "a state that cannot be read"}; ${run}`,
    );
  }
  const published = await ctx.db
    .query("publishedMissions")
    .withIndex("by_mission", (q) => q.eq("missionId", missionId))
    .unique();
  const open = published?.conditions.open ?? [];
  if (open.length > 0) {
    return needed(
      `an alert of the publisher for ${missionId} is open (${open.map(({ kind }) => kind).join(", ")}), so its last publish did not finish clean; ${run}`,
    );
  }
  return {
    needed: false,
    reason: `the status file and the mission list in the bucket were made with the same lifecycle, ${describeLifecycle(entry)}, both confirmed, with nothing owed and no open alert. This is about the settings alone: a state that changes with time, such as at T-zero, is not looked at.${toCome}`,
  };
}

/** The lifecycle state a stored status file's text gives, if it can be read. */
function lifecycleStateOf(text: string | undefined): string | null {
  try {
    const parsed: unknown = JSON.parse(text ?? "null");
    const state =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { lifecycleState?: unknown }).lifecycleState
        : undefined;
    return typeof state === "string" ? state : null;
  } catch {
    return null;
  }
}

/** Whether data/settings.json, as pushed, has an entry for the mission; `false` if it cannot be read. */
function fileHasEntry(missionId: string): boolean {
  try {
    return readSettings(SETTINGS_FILE).has(missionId);
  } catch {
    return false;
  }
}

/**
 * Whether data/settings.json, as pushed with the functions, gives the
 * mission the same lifecycle. It fails soft: a pushed file the reader
 * refuses is reported as not agreeing, and does not refuse the change, as
 * the table, not the file, decides what Convex publishes.
 */
function settingsFileAgreement(
  missionId: string,
  entry: LifecycleOverride | undefined,
): { agrees: boolean; says: string; reason: string | null } {
  let inFile: LifecycleOverride | undefined;
  try {
    inFile = readSettings(SETTINGS_FILE).get(missionId)?.lifecycle;
  } catch (error) {
    return {
      agrees: false,
      says: "nothing that can be read",
      reason: `data/settings.json, as pushed with the functions, cannot be read: ${error instanceof Error ? error.message : String(error)}. The change is recorded all the same; mend the file before the site is deployed again`,
    };
  }
  const says = describeLifecycle(inFile);
  return sameLifecycle(inFile, entry)
    ? { agrees: true, says, reason: null }
    : {
        agrees: false,
        says,
        reason: `data/settings.json, as pushed with the functions, says ${says} for ${missionId}. The site's own build applies that file until it stops publishing, so give the file the same entry, with this decision, and deploy the site; missionSettings:checkFile then finds them agreeing`,
      };
}

/**
 * Records a change of a mission's settings: keep it Active (`keep-active`),
 * end it from `endsAt` (`end`), or clear its entry, so that the lifecycle
 * rule alone decides again (`clear`), each with who decided, on what day
 * and in their words, verbatim. It is read with the library's reader of
 * the settings file, so it is refused for anything the file would be
 * refused for, and for what `publishMission` refuses: an `endsAt` before
 * the mission's T-zero. It is refused too for a mission data/missions/
 * has no record of, and for a clear of a mission with no entry. It is not
 * refused while a publish holds the lease: that publish read the entry
 * once, before or after this change, and the result says whether the
 * mission needs publishing again.
 */
export const change = internalMutation({
  args: {
    missionId: v.string(),
    lifecycle: v.union(
      v.literal("keep-active"),
      v.literal("end"),
      v.literal("clear"),
    ),
    endsAt: v.optional(v.string()),
    decided: decidedValidator,
    asked: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { lifecycle, decided } = readChange(args, {
      missionIds: missionIdsOfDataFolder(),
      tZeroMsOf,
    });
    const before = await latestChange(ctx, args.missionId);
    if (lifecycle.kind === "clear" && before === null) {
      // Never seeded: the file's entry, if it has one, goes into the
      // table's history first, so that a clear follows it.
      throw new Error(
        fileHasEntry(args.missionId)
          ? `${args.missionId} has no entry in the table to clear, but data/settings.json, as pushed with the functions, has one, which the table was never seeded with: run missionSettings:seedFromFile first, then clear it`
          : `${args.missionId} has no entry to clear: the lifecycle rule alone decides it already`,
      );
    }
    if (lifecycle.kind === "clear" && before?.lifecycle.kind === "clear") {
      throw new Error(
        `${args.missionId}'s entry is cleared already: the lifecycle rule alone decides it`,
      );
    }
    const recordedAt = Date.now();
    const changeId = await ctx.db.insert("missionSettingsChanges", {
      missionId: args.missionId,
      lifecycle,
      decided,
      ...(args.asked === undefined ? {} : { asked: args.asked }),
      ...(args.note === undefined ? {} : { note: args.note }),
      recordedAt,
      from: "command",
    });
    const entry = lifecycleOverrideOf(lifecycle);
    // "At once": while the schedule is on, the mission is checked now, and
    // again at an end still to come.
    const scheduled = scheduleSwitch(process.env).on;
    if (scheduled) {
      await ctx.scheduler.runAfter(0, internal.publisherSchedule.checkNow, {
        missionId: args.missionId,
      });
      if (entry?.kind === "end" && entry.endsAtMs > recordedAt) {
        await ctx.scheduler.runAt(
          entry.endsAtMs,
          internal.publisherSchedule.checkNow,
          { missionId: args.missionId },
        );
      }
    }
    return {
      missionId: args.missionId,
      changeId,
      /** Whether the scheduled publisher was asked to publish the mission now, and at an end to come. */
      scheduled,
      recordedAt,
      entry: describeLifecycle(entry),
      before:
        before === null
          ? "never in the table"
          : describeLifecycle(lifecycleOverrideOf(before.lifecycle)),
      publish: await publishNeeded(ctx, args.missionId, entry),
      settingsFile: settingsFileAgreement(args.missionId, entry),
    };
  },
});

/**
 * Seeds the table from data/settings.json, as it was pushed with the
 * functions: each entry of a mission the table has never had an entry
 * for is recorded as it is, with its decision, the question its words
 * answer and its note, and the entry itself verbatim, as JSON. Run by hand,
 * once on each deployment; running it again adds nothing. An entry for a
 * mission data/missions/ has no record of is left out and said so, as
 * Convex does not publish that mission.
 */
export const seedFromFile = internalMutation({
  args: {},
  handler: async (ctx) => {
    const file = readSettings(SETTINGS_FILE);
    const missionIds = missionIdsOfDataFolder();
    const seeded: { missionId: string; entry: string }[] = [];
    const skipped: { missionId: string; reason: string }[] = [];
    for (const { missionId, entry } of rawFileEntries(SETTINGS_FILE)) {
      const read = file.get(missionId);
      if (read === undefined) continue;
      if (!missionIds.includes(missionId)) {
        skipped.push({
          missionId,
          reason:
            "data/missions/ has no record of it, so Convex does not publish it",
        });
        continue;
      }
      const before = await latestChange(ctx, missionId);
      if (before !== null) {
        skipped.push({
          missionId,
          reason: `the table already has its entry, ${describeLifecycle(lifecycleOverrideOf(before.lifecycle))}, recorded at ${iso(before.recordedAt)}; the table is the truth for it`,
        });
        continue;
      }
      const { lifecycle, decided } = readChange(
        {
          missionId,
          lifecycle: read.lifecycle.kind,
          endsAt: typeof entry.endsAt === "string" ? entry.endsAt : undefined,
          decided: read.decided,
        },
        { missionIds, tZeroMsOf },
      );
      const fileDecided = entry.decided as Record<string, unknown>;
      await ctx.db.insert("missionSettingsChanges", {
        missionId,
        lifecycle,
        decided,
        ...(typeof fileDecided.asked === "string"
          ? { asked: fileDecided.asked }
          : {}),
        ...(typeof entry.note === "string" ? { note: entry.note } : {}),
        recordedAt: Date.now(),
        from: "settingsFile",
        settingsFileEntry: JSON.stringify(entry),
      });
      seeded.push({
        missionId,
        entry: describeLifecycle(lifecycleOverrideOf(lifecycle)),
      });
    }
    return { seeded, skipped };
  },
});

/** The mission's entry: its latest change, or `null` if it has never had one. */
export const current = internalQuery({
  args: { missionId: v.string() },
  handler: async (ctx, { missionId }) => {
    const latest = await latestChange(ctx, missionId);
    if (latest === null) return null;
    return {
      changeId: latest._id,
      lifecycle: latest.lifecycle,
      decided: latest.decided,
      recordedAt: latest.recordedAt,
      from: latest.from,
    };
  },
});

/** Every change of the mission's settings, oldest first. */
export const history = internalQuery({
  args: { missionId: v.string() },
  handler: async (ctx, { missionId }) =>
    (
      await ctx.db
        .query("missionSettingsChanges")
        .withIndex("by_mission", (q) => q.eq("missionId", missionId))
        .collect()
    ).map((change) => ({
      changeId: change._id,
      lifecycle: change.lifecycle,
      decided: change.decided,
      asked: change.asked ?? null,
      note: change.note ?? null,
      recordedAt: change.recordedAt,
      from: change.from,
      settingsFileEntry: change.settingsFileEntry ?? null,
    })),
});

/**
 * Fails when the table and a settings file give any mission of
 * data/missions/ a different lifecycle, naming each: `file` if given, such
 * as the repository's data/settings.json as it is now, or else the file as
 * pushed with the functions. Until the site reads the published files
 * from the data host, its own build applies the file and Convex's
 * publisher the table, so the two must say the same. An entry of the file
 * for a mission data/missions/ does not have is listed, not compared.
 */
export const checkFile = internalQuery({
  args: { file: v.optional(v.any()) },
  handler: async (ctx, args) => {
    const json: unknown = args.file ?? SETTINGS_FILE;
    const named =
      args.file === undefined
        ? "data/settings.json, as pushed with the functions,"
        : "the settings file given";
    let file;
    try {
      file = readSettings(json);
    } catch (error) {
      throw new Error(
        `${named} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    const missionIds = missionIdsOfDataFolder();
    const table = new Map<string, TableEntry>();
    for (const missionId of missionIds) {
      const latest = await latestChange(ctx, missionId);
      table.set(missionId, {
        ever: latest !== null,
        lifecycle:
          latest === null ? undefined : lifecycleOverrideOf(latest.lifecycle),
      });
    }
    const differences = settingsDifferences(table, file, missionIds);
    if (differences.length > 0) {
      throw new Error(
        `The table of mission settings and ${named} differ: ${differences
          .map(
            (one) =>
              `${one.missionId}: the table says ${one.table}${one.neverInTable ? " (it has never had an entry for it; run missionSettings:seedFromFile)" : ""}, the file says ${one.file}`,
          )
          .join(
            "; ",
          )}. Convex publishes with the table; give the file the same entries before the site is deployed.`,
      );
    }
    return {
      agree: true,
      compared: missionIds,
      notInDataFolder: [...file.keys()].filter(
        (missionId) => !missionIds.includes(missionId),
      ),
    };
  },
});
