/**
 * What a publish (convex/publisher.ts) reads and records, each step in a
 * transaction of its own, so that a publish that stops between any two
 * leaves the store saying what may be in the bucket: a write is recorded
 * as begun before its request is sent, and as written, not written or
 * unconfirmed after. The rules are in src/publisher/.
 *
 * Every step after `begin` checks that the publish still holds the lease,
 * so a publish that outlived its lease cannot record over the one after
 * it. A link of the scheduled publisher (convex/publisherSchedule.ts)
 * holds the lease for every mission it publishes, beginning and finishing
 * each with `beginMission` and `finishMission`; a publish run by hand
 * takes it with `begin` and gives it up with `finish`.
 */
import { v } from "convex/values";
import {
  afterPublish,
  clearedPossiblyLanded,
  fileContentValidator,
  keptContent,
  LATE_COMMIT_MS,
  listedMissionValidator,
  missionListEntryValidator,
  NO_PUBLISHER_CONDITIONS,
  partlyDescribed,
  PUBLISH_LEASE_MS,
  publishedFileKindValidator,
  sameListEntry,
  supersededBy,
  vehicleDigestValidator,
  writeBegun,
  writeDecision,
  writeEnded,
  type ListedMission,
  type StoredFile,
  type VehicleDigest,
} from "../src/publisher";
import {
  MISSION_LIST_PATH,
  type MissionListEntry,
} from "@open-launch-tracker/flight-model";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { applyAlerts } from "./alerts";

function storedFile(doc: Doc<"publishedFiles">): StoredFile {
  return {
    path: doc.path,
    kind: doc.kind,
    missionId: doc.missionId,
    latest: doc.latest,
    confirmed: doc.confirmed,
    maybe: doc.maybe,
    firstWrittenAt: doc.firstWrittenAt,
    purgeOwed: doc.purgeOwed,
    vehicleDigests: doc.vehicleDigests,
    dataSha256: doc.dataSha256 ?? null,
    supersededAt: doc.supersededAt,
    removableFrom: doc.removableFrom,
  };
}

async function fileAt(ctx: QueryCtx, path: string) {
  return await ctx.db
    .query("publishedFiles")
    .withIndex("by_path", (q) => q.eq("path", path))
    .unique();
}

async function filesOf(
  ctx: QueryCtx,
  missionId: string,
  kind: Doc<"publishedFiles">["kind"],
) {
  return await ctx.db
    .query("publishedFiles")
    .withIndex("by_mission_and_kind", (q) =>
      q.eq("missionId", missionId).eq("kind", kind),
    )
    .collect();
}

async function missionDoc(ctx: QueryCtx, missionId: string) {
  return await ctx.db
    .query("publishedMissions")
    .withIndex("by_mission", (q) => q.eq("missionId", missionId))
    .unique();
}

async function holdsLease(ctx: QueryCtx, runId: string): Promise<void> {
  const lease = await ctx.db.query("publisherLease").first();
  if (lease?.runId !== runId) {
    throw new Error(
      `this publish (${runId}) no longer holds the publisher's lease, so it records nothing more`,
    );
  }
}

async function listEntryRow(ctx: QueryCtx, missionId: string) {
  return await ctx.db
    .query("publishedListEntries")
    .withIndex("by_mission", (q) => q.eq("missionId", missionId))
    .unique();
}

/**
 * What the mission list R2 last confirmed gives the mission, as far as
 * the store knows: its lifecycle state, `null` for no entry, or not known.
 * A list confirmed before `listedSha256` was kept says it in `listed`;
 * one confirmed since, on the mission's `publishedListEntries` document
 * (`confirmedListState`), where an absent state is not known.
 */
export async function confirmedListing(
  ctx: QueryCtx,
  list: Pick<StoredFile, "confirmed"> | null,
  missionId: string,
): Promise<
  | { known: false }
  | { known: true; lifecycleState: ListedMission["lifecycleState"] | null }
> {
  const confirmed = list?.confirmed ?? null;
  if (confirmed === null) return { known: false };
  if (confirmed.listed !== undefined) {
    const listed = confirmed.listed.find((one) => one.missionId === missionId);
    return { known: true, lifecycleState: listed?.lifecycleState ?? null };
  }
  if (confirmed.listedSha256 === undefined) return { known: false };
  const state = (await listEntryRow(ctx, missionId))?.confirmedListState;
  return state === undefined
    ? { known: false }
    : { known: true, lifecycleState: state };
}

/**
 * Records on each mission's `publishedListEntries` document the lifecycle
 * state a mission list now confirmed gives it, for the missions whose
 * document did not record it (`listedChanges`).
 */
async function recordConfirmedListing(
  ctx: MutationCtx,
  changes: readonly ListedMission[],
) {
  for (const { missionId, lifecycleState } of changes) {
    const row = await listEntryRow(ctx, missionId);
    if (row !== null && row.confirmedListState !== lifecycleState) {
      await ctx.db.patch(row._id, { confirmedListState: lifecycleState });
    }
  }
}

/** What the store holds of a mission's files and the mission list, for a publish to start from. */
async function storedState(ctx: QueryCtx, missionId: string) {
  const [missionFile] = await filesOf(ctx, missionId, "missionFile");
  const [statusFile] = await filesOf(ctx, missionId, "statusFile");
  const trajectoryFiles = await filesOf(ctx, missionId, "trajectoryFile");
  const missionList = await fileAt(ctx, MISSION_LIST_PATH);
  return {
    missionFile: missionFile === undefined ? null : storedFile(missionFile),
    statusFile: statusFile === undefined ? null : storedFile(statusFile),
    trajectoryFiles: trajectoryFiles.map(storedFile),
    missionList: missionList === null ? null : storedFile(missionList),
  };
}

/**
 * Keeps the scheduled publisher's chain running until `until`, while a
 * request of some path may still commit and differ from what the path now
 * holds (`fencedUntil`), so that each such path is written again at every
 * tick and a late commit is written over. Nothing, while the schedule has
 * never run: the next publish of the path then writes it again.
 */
export async function extendGuard(ctx: MutationCtx, until: number) {
  const schedule = await ctx.db.query("publisherSchedule").first();
  if (schedule !== null && (schedule.guardedUntil ?? 0) < until) {
    await ctx.db.patch(schedule._id, { guardedUntil: until });
  }
}

/** The lease as `begin` and a link find it, when another holds it. */
export interface HeldBy {
  missionId: string;
  startedAt: number;
  expiresAt: number;
  holder: "hand" | "schedule";
}

/**
 * Takes the publisher's lease until `expiresAt`, unless another holder's
 * has not run out. One left by a publish that never finished is taken
 * over: for one run by hand, with a `notWritten` alert for its mission;
 * either way, its writes may still commit, so the chain is kept running
 * until they can no longer (`extendGuard`).
 */
export async function takeLease(
  ctx: MutationCtx,
  lease: {
    runId: string;
    missionId: string;
    at: number;
    expiresAt: number;
    holder: "hand" | "schedule";
  },
): Promise<{ took: true } | { took: false; heldBy: HeldBy }> {
  const held = await ctx.db.query("publisherLease").first();
  if (held !== null && held.expiresAt > lease.at) {
    return {
      took: false,
      heldBy: {
        missionId: held.missionId,
        startedAt: held.startedAt,
        expiresAt: held.expiresAt,
        holder: held.holder ?? "hand",
      },
    };
  }
  if (held !== null) {
    await ctx.db.delete(held._id);
    if (held.keptAfterUnconfirmedWrite !== true) {
      await extendGuard(ctx, held.expiresAt + LATE_COMMIT_MS);
      if ((held.holder ?? "hand") === "hand") {
        await applyAlerts(
          ctx,
          { source: "publisher", file: null, link: held.missionId },
          [
            {
              op: "raise",
              key: `unfinished:${held.runId}`,
              kind: "notWritten",
              message: `A publish of "${held.missionId}" begun at ${new Date(held.startedAt).toISOString()} stopped before it finished. The store says which of its writes may have landed, and the next publish of the mission repairs them.`,
            },
          ],
          lease.at,
        );
      }
    }
  }
  await ctx.db.insert("publisherLease", {
    runId: lease.runId,
    missionId: lease.missionId,
    startedAt: lease.at,
    expiresAt: lease.expiresAt,
    holder: lease.holder,
  });
  return { took: true };
}

/** What a publish of one mission starts from, under a lease already held. */
async function beginMissionIn(ctx: MutationCtx, missionId: string) {
  let mission = await missionDoc(ctx, missionId);
  if (mission === null) {
    const id = await ctx.db.insert("publishedMissions", {
      missionId,
      listEntry: null,
      conditions: NO_PUBLISHER_CONDITIONS,
      lastPublish: null,
    });
    mission = await ctx.db.get(id);
  }
  const owed = [
    ...(await ctx.db
      .query("publishedFiles")
      .withIndex("by_purge_owed_and_mission", (q) =>
        q.eq("purgeOwed", true).eq("missionId", missionId),
      )
      .collect()),
    ...(await ctx.db
      .query("publishedFiles")
      .withIndex("by_purge_owed_and_mission", (q) =>
        q.eq("purgeOwed", true).eq("missionId", null),
      )
      .collect()),
  ];
  const stored = await storedState(ctx, missionId);
  const listing = await confirmedListing(ctx, stored.missionList, missionId);
  return {
    stored,
    owedPurges: owed.map(({ path }) => path),
    conditions: mission?.conditions ?? NO_PUBLISHER_CONDITIONS,
    // The entry the list in the bucket is known to give: none while a list
    // built with the stored one may not have landed, so that the publish
    // writes the list again rather than skip it.
    listEntry:
      mission?.listPending === false ? (mission.listEntry ?? null) : null,
    // The lifecycle state the confirmed list gives the mission; `null` for
    // none, or where the store does not know.
    listedState: listing.known ? listing.lifecycleState : null,
    // The confirmed list it was read against.
    listedIn: stored.missionList?.confirmed?.sha256 ?? null,
  };
}

/**
 * Begins a publish of the mission run by hand: takes the publisher's
 * lease, for `PUBLISH_LEASE_MS`, unless another holder's has not run out,
 * and returns what the store holds of the mission's files and the mission
 * list, and the paths whose purge is owed.
 */
export const begin = internalMutation({
  args: { runId: v.string(), missionId: v.string(), at: v.number() },
  handler: async (ctx, { runId, missionId, at }) => {
    const took = await takeLease(ctx, {
      runId,
      missionId,
      at,
      expiresAt: at + PUBLISH_LEASE_MS,
      holder: "hand",
    });
    if (!took.took) return { began: false as const, heldBy: took.heldBy };
    return { began: true as const, ...(await beginMissionIn(ctx, missionId)) };
  },
});

/** Begins a publish of the mission by a link that holds the lease (`runId`). */
export const beginMission = internalMutation({
  args: { runId: v.string(), missionId: v.string() },
  handler: async (ctx, { runId, missionId }) => {
    await holdsLease(ctx, runId);
    return { began: true as const, ...(await beginMissionIn(ctx, missionId)) };
  },
});

/**
 * Records that a file's write is about to be sent, before its request, so
 * that a publish that stops after sending it leaves the store saying the
 * bytes may be in the bucket. Refuses, and records nothing, where the
 * rules forbid the write (`writeDecision`). `earlierAttempt` says whether
 * these bytes may already have been sent to this path before.
 */
export const beginWrite = internalMutation({
  args: {
    runId: v.string(),
    path: v.string(),
    kind: publishedFileKindValidator,
    missionId: v.union(v.string(), v.null()),
    content: fileContentValidator,
    vehicleDigests: v.union(v.array(vehicleDigestValidator), v.null()),
    /** A trajectory file's: the SHA-256 of the data it was built from. */
    dataSha256: v.optional(v.string()),
    at: v.number(),
  },
  handler: async (ctx, args) => {
    await holdsLease(ctx, args.runId);
    const doc = await fileAt(ctx, args.path);
    const stored = doc === null ? null : storedFile(doc);
    const decision = writeDecision(stored, args.kind, args.content.sha256);
    if (decision.kind === "refused") {
      return { begun: false as const, reason: decision.reason };
    }
    const begun = writeBegun(stored, args.content, args.at);
    if (!begun.ok) return { begun: false as const, reason: begun.reason };
    const { latest, maybe } = begun;
    if (doc === null) {
      await ctx.db.insert("publishedFiles", {
        path: args.path,
        kind: args.kind,
        missionId: args.missionId,
        latest,
        confirmed: null,
        maybe,
        firstWrittenAt: null,
        purgeOwed: false,
        vehicleDigests: args.vehicleDigests,
        ...(args.dataSha256 === undefined
          ? {}
          : { dataSha256: args.dataSha256 }),
        supersededAt: null,
        removableFrom: null,
      });
    } else {
      await ctx.db.patch(doc._id, {
        latest,
        maybe,
        ...(args.dataSha256 === undefined
          ? {}
          : { dataSha256: args.dataSha256 }),
      });
    }
    // "Never remove the revision the current status file names": a status
    // file that may land names its trajectory file, which is then not
    // superseded, whatever came before.
    const named = args.content.status?.names.trajectoryFile;
    if (named) {
      const trajectory = await fileAt(ctx, named.path);
      if (trajectory !== null && trajectory.supersededAt !== null) {
        await ctx.db.patch(trajectory._id, {
          supersededAt: null,
          removableFrom: null,
        });
      }
    }
    return { begun: true as const, earlierAttempt: latest.earlierAttempt };
  },
});

/**
 * Records what became of a file's write (`writeEnded`): `unconfirmed`
 * where any of its requests in this publish got no answer and none was
 * taken, since it may then have landed; `purged`, for a written file,
 * whether Cloudflare took the purge of its address. A status file now in
 * the bucket supersedes every other trajectory file of its mission.
 */
export const recordWrite = internalMutation({
  args: {
    runId: v.string(),
    path: v.string(),
    result: v.union(
      v.literal("written"),
      v.literal("notWritten"),
      v.literal("unconfirmed"),
    ),
    purged: v.boolean(),
    /** Whether every request of the write got an answer; absent for yes. */
    answeredAll: v.optional(v.boolean()),
    at: v.number(),
  },
  handler: async (ctx, { runId, path, result, purged, answeredAll, at }) => {
    await holdsLease(ctx, runId);
    const doc = await fileAt(ctx, path);
    if (doc === null) throw new Error(`no write of ${path} was begun`);
    const ended = writeEnded(storedFile(doc), result, at, answeredAll ?? true);
    // A request with no answer may still commit: the chain keeps running,
    // writing the path again, until it can no longer.
    if (answeredAll === false) await extendGuard(ctx, at + LATE_COMMIT_MS);
    if (result !== "written") {
      await ctx.db.patch(doc._id, ended);
      return;
    }
    const status = doc.latest.status;
    await ctx.db.patch(doc._id, { ...ended, purgeOwed: !purged });
    // The list R2 now holds gives each mission what its document records,
    // but for those it changed.
    if (doc.kind === "missionList") {
      // A write begun before `listedChanges` were kept gives all in `listed`.
      const { listed, listedSha256, listedChanges } = doc.latest;
      await recordConfirmedListing(
        ctx,
        listedChanges ?? (listedSha256 === undefined ? (listed ?? []) : []),
      );
    }
    if (doc.kind === "statusFile" && doc.missionId !== null) {
      const trajectories = (
        await filesOf(ctx, doc.missionId, "trajectoryFile")
      ).map(storedFile);
      for (const superseded of supersededBy(
        trajectories,
        status?.names.trajectoryFile?.path ?? null,
        at,
      )) {
        const trajectory = await fileAt(ctx, superseded.path);
        if (trajectory !== null) {
          await ctx.db.patch(trajectory._id, {
            supersededAt: superseded.supersededAt,
            removableFrom: superseded.removableFrom,
          });
        }
      }
    }
  },
});

/** Records a purge retried alone, for a file whose purge was owed. */
export const recordPurge = internalMutation({
  args: {
    runId: v.string(),
    path: v.string(),
    purged: v.boolean(),
  },
  handler: async (ctx, { runId, path, purged }) => {
    await holdsLease(ctx, runId);
    const doc = await fileAt(ctx, path);
    if (doc?.confirmed && doc.purgeOwed === purged) {
      await ctx.db.patch(doc._id, { purgeOwed: !purged });
    }
  },
});

/** A document of `publishedListEntries` as the entry it holds, without its system fields. */
const listEntryOf = (row: Doc<"publishedListEntries">): MissionListEntry => ({
  missionId: row.missionId,
  name: row.name,
  lifecycleState: row.lifecycleState,
  ...(row.tZeroMs === undefined ? {} : { tZeroMs: row.tZeroMs }),
  ...(row.liveWindowEndMissionClockSeconds === undefined
    ? {}
    : {
        liveWindowEndMissionClockSeconds: row.liveWindowEndMissionClockSeconds,
      }),
  missionFile: row.missionFile,
  ...(row.rocket === undefined ? {} : { rocket: { name: row.rocket.name } }),
  ...(row.launchSite === undefined
    ? {}
    : { launchSite: { name: row.launchSite.name } }),
  ...(row.reviewed === undefined ? {} : { reviewed: row.reviewed }),
});

/**
 * Every mission's entry, from `publishedListEntries`, with `entry`, where
 * given, put in its mission's place, and the table kept in step: that
 * mission's document written only when it changes. Where the table is
 * empty, as on a deployment that published before it existed, it is built
 * once from every `publishedMissions` document, in which `entry` was just
 * stored. With them, each mission whose lifecycle state in them is not
 * the one its document records as the confirmed list's (`listedChanges`).
 */
async function entriesWith(
  ctx: MutationCtx,
  entry: MissionListEntry | null,
): Promise<{ entries: MissionListEntry[]; changes: ListedMission[] }> {
  const rows = await ctx.db.query("publishedListEntries").collect();
  if (rows.length === 0) {
    const entries = (await ctx.db.query("publishedMissions").collect())
      .map(({ listEntry }) => listEntry)
      .filter((listed) => listed !== null);
    for (const listed of entries) {
      await ctx.db.insert("publishedListEntries", listed);
    }
    return { entries, changes: entries.map(listedMissionOf) };
  }
  const entries = rows.map(listEntryOf);
  const at =
    entry === null
      ? -1
      : entries.findIndex(({ missionId }) => missionId === entry.missionId);
  const row = rows[at];
  if (entry !== null && row === undefined) {
    await ctx.db.insert("publishedListEntries", { ...entry });
  } else if (entry !== null && row !== undefined) {
    if (!sameListEntry(row, entry)) {
      await ctx.db.replace(row._id, {
        ...entry,
        ...(row.confirmedListState === undefined
          ? {}
          : { confirmedListState: row.confirmedListState }),
      });
    }
  }
  const confirmed = rows.map((one) => one.confirmedListState);
  const all =
    entry === null
      ? entries
      : at < 0
        ? [...entries, entry]
        : entries.with(at, entry);
  return {
    entries: all,
    changes: all
      .filter((one, index) => one.lifecycleState !== confirmed[index])
      .map(listedMissionOf),
  };
}

const listedMissionOf = ({
  missionId,
  lifecycleState,
}: MissionListEntry): ListedMission => ({ missionId, lifecycleState });

/**
 * Sets the mission's entry in the mission list, but only while the status
 * file it was built with is the one in the bucket, so that the list never
 * runs ahead of a mission's own files, and records on that status file the
 * change of the settings it was built from; and returns every mission's entry
 * and what the store holds of the mission list.
 */
export const listEntries = internalMutation({
  args: {
    runId: v.string(),
    missionId: v.string(),
    entry: missionListEntryValidator,
    statusFileSha256: v.string(),
    /**
     * The change of the mission's settings the status file was built
     * from, or `null` for none: recorded on the confirmed status file,
     * which holds these very bytes, when they were found there unchanged.
     */
    settingsChange: v.union(v.id("missionSettingsChanges"), v.null()),
  },
  handler: async (
    ctx,
    { runId, missionId, entry, statusFileSha256, settingsChange },
  ) => {
    const partly = partlyDescribed(entry);
    if (partly !== null) throw new Error(partly);
    await holdsLease(ctx, runId);
    const [status] = await filesOf(ctx, missionId, "statusFile");
    const inBucket =
      status !== undefined &&
      writeDecision(storedFile(status), "statusFile", statusFileSha256).kind ===
        "unchanged";
    const mission = await missionDoc(ctx, missionId);
    const storeEntry = inBucket && mission !== null;
    if (storeEntry) {
      await ctx.db.patch(mission._id, { listEntry: entry, listPending: true });
    }
    // Bytes the bucket already held, built again from another change: the
    // confirmed content now stands for this change too, as the latest
    // publish to build exactly these bytes built them from it.
    if (inBucket) {
      const { confirmed } = status;
      if (
        confirmed?.status &&
        confirmed.status.settingsChange !== settingsChange
      ) {
        await ctx.db.patch(status._id, {
          confirmed: {
            ...confirmed,
            status: { ...confirmed.status, settingsChange },
          },
        });
      }
    }
    const { entries, changes } = await entriesWith(
      ctx,
      storeEntry ? entry : null,
    );
    const list = await fileAt(ctx, MISSION_LIST_PATH);
    return {
      entryStored: inBucket,
      entries,
      listedChanges: changes,
      missionList: list === null ? null : storedFile(list),
    };
  },
});

/**
 * Records what the confirmed mission list lists, when a publish found it
 * unchanged, only while the confirmed content is these very bytes: on
 * each mission's document its `listedChanges`, as the list gives each
 * mission the state the entries do; and, on a list confirmed before
 * `listedSha256` was kept, `listedSha256` in place of `listed`, or of
 * nothing, on the confirmed content and on the latest where it is the
 * same.
 */
export const recordListed = internalMutation({
  args: {
    runId: v.string(),
    sha256: v.string(),
    listedSha256: v.string(),
    listedChanges: v.array(listedMissionValidator),
  },
  handler: async (ctx, { runId, sha256, listedSha256, listedChanges }) => {
    await holdsLease(ctx, runId);
    const list = await fileAt(ctx, MISSION_LIST_PATH);
    if (list?.confirmed?.sha256 !== sha256) return { recorded: false };
    await recordConfirmedListing(ctx, listedChanges);
    if (list.confirmed.listedSha256 === undefined) {
      const confirmed = { ...list.confirmed, listedSha256 };
      delete confirmed.listed;
      const latest = { ...list.latest, listedSha256 };
      delete latest.listed;
      await ctx.db.patch(list._id, {
        confirmed,
        ...(list.latest.sha256 === sha256 ? { latest } : {}),
      });
    }
    return { recorded: true };
  },
});

const finishArgs = {
  runId: v.string(),
  missionId: v.string(),
  startedAt: v.number(),
  found: v.array(
    v.object({
      kind: v.union(
        v.literal("publishRefused"),
        v.literal("notWritten"),
        v.literal("notPurged"),
        v.literal("statusNotice"),
      ),
      message: v.string(),
      key: v.optional(v.string()),
      signature: v.optional(v.string()),
    }),
  ),
  clean: v.boolean(),
  /**
   * The trajectory file the publish built, and the SHA-256 of the data
   * it built it from: recorded on the file, if the store has it, as the
   * latest data known to give those bytes, though they were not written
   * again; and each trajectory's digest, with what it was built from,
   * recorded for each the store has the same digest of and no basis
   * (`withBasis`).
   */
  trajectoryFile: v.optional(
    v.object({
      path: v.string(),
      dataSha256: v.string(),
      vehicleDigests: v.optional(v.array(vehicleDigestValidator)),
    }),
  ),
  /**
   * Whether the mission list in the bucket is as built from the mission's
   * stored entry, written, unchanged or skipped as unchanged: its
   * `listPending` is then cleared.
   */
  listInBucket: v.optional(v.boolean()),
  outcome: v.string(),
  at: v.number(),
};

/**
 * A trajectory file's stored digests, each with what its trajectory was
 * built from where the store had no basis for it and the publish built
 * that very trajectory, the same digest: the file stored before bases were
 * recorded, so that its next change can be told upgraded or not
 * (`decideRevisions`). `null` where nothing is to be recorded.
 */
function withBasis(
  stored: VehicleDigest[] | null,
  built: VehicleDigest[] | undefined,
): VehicleDigest[] | null {
  if (stored === null || built === undefined) return null;
  const digests = stored.map((digest) => {
    if (digest.basis !== undefined) return digest;
    const same = built.find(
      ({ vehicleId, sha256 }) =>
        vehicleId === digest.vehicleId && sha256 === digest.sha256,
    );
    return same?.basis === undefined
      ? digest
      : { ...digest, basis: same.basis };
  });
  return digests.some((digest, at) => digest !== stored[at]) ? digests : null;
}

/** Raises and closes the mission's alerts from what a publish found, and notes it. */
async function finishMissionIn(
  ctx: MutationCtx,
  args: {
    runId: string;
    missionId: string;
    startedAt: number;
    found: Parameters<typeof afterPublish>[1];
    clean: boolean;
    trajectoryFile?: {
      path: string;
      dataSha256: string;
      vehicleDigests?: VehicleDigest[];
    };
    listInBucket?: boolean;
    outcome: string;
    at: number;
  },
) {
  const mission = await missionDoc(ctx, args.missionId);
  let conditions = mission?.conditions ?? NO_PUBLISHER_CONDITIONS;
  if (mission !== null) {
    const after = afterPublish(
      mission.conditions,
      args.found,
      args.clean,
      args.at,
    );
    await applyAlerts(
      ctx,
      { source: "publisher", file: null, link: args.missionId },
      after.alerts,
      args.at,
    );
    conditions = after.state;
    await ctx.db.patch(mission._id, {
      ...(args.listInBucket === true ? { listPending: false } : {}),
      conditions: after.state,
      lastPublish: {
        runId: args.runId,
        startedAt: args.startedAt,
        finishedAt: args.at,
        outcome: args.outcome,
      },
    });
  }
  if (args.trajectoryFile !== undefined) {
    const trajectory = await fileAt(ctx, args.trajectoryFile.path);
    if (trajectory !== null && trajectory.kind === "trajectoryFile") {
      const digests = withBasis(
        trajectory.vehicleDigests,
        args.trajectoryFile.vehicleDigests,
      );
      if (
        trajectory.dataSha256 !== args.trajectoryFile.dataSha256 ||
        digests !== null
      ) {
        await ctx.db.patch(trajectory._id, {
          dataSha256: args.trajectoryFile.dataSha256,
          ...(digests === null ? {} : { vehicleDigests: digests }),
        });
      }
    }
  }
  return { conditions };
}

/**
 * Ends a publish run by hand: raises and closes the mission's alerts
 * from what it found (`afterPublish`), notes what it did, and gives up
 * the lease. A write that got no answer is the fence's to guard, not the
 * lease's: its content stays among those that may be in the bucket until
 * it can no longer commit (`writeEnded`).
 */
export const finish = internalMutation({
  args: finishArgs,
  handler: async (ctx, args) => {
    await holdsLease(ctx, args.runId);
    await finishMissionIn(ctx, args);
    const lease = await ctx.db.query("publisherLease").first();
    if (lease !== null) await ctx.db.delete(lease._id);
  },
});

/** Ends one mission's publish in a link of the chain, which keeps the lease. */
export const finishMission = internalMutation({
  args: finishArgs,
  handler: async (ctx, args) => {
    await holdsLease(ctx, args.runId);
    return await finishMissionIn(ctx, args);
  },
});

/**
 * Run by hand only, after looking at the bucket: clears one path's writes
 * that may have landed, as when it has reached `MAX_POSSIBLY_LANDED` and
 * no new content of it can begin. `bucketHolds` is the SHA-256 of the
 * object at its key, read from R2, or `"nothing"`; it must be the
 * confirmed content or one of those that may have landed, and that one
 * becomes the confirmed content, its purge owed to the next publish.
 * Records who ran it and why, in `publisherRepairs`. Refused while a
 * publish holds the lease, that is, while a lease has not run out: one
 * that has, left by a publish that died or waited out a write with no
 * answer, is left for the next publish to take over, and refuses nothing.
 * Refused for a trajectory file (`clearedPossiblyLanded`).
 */
export const clearPossiblyLanded = internalMutation({
  args: {
    path: v.string(),
    bucketHolds: v.string(),
    by: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, { path, bucketHolds, by, reason }) => {
    const at = Date.now();
    const lease = await ctx.db.query("publisherLease").first();
    if (lease !== null && lease.expiresAt > at) {
      throw new Error(
        `a publish of "${lease.missionId}" holds the publisher's lease until ${new Date(lease.expiresAt).toISOString()}; clear nothing until it has run out`,
      );
    }
    if (by.trim() === "" || reason.trim() === "") {
      throw new Error("say who is clearing it (by) and why (reason)");
    }
    const doc = await fileAt(ctx, path);
    if (doc === null) throw new Error(`the store holds nothing for ${path}`);
    const cleared = clearedPossiblyLanded(
      storedFile(doc),
      bucketHolds.toLowerCase(),
      at,
    );
    if (!cleared.ok) throw new Error(cleared.reason);
    await ctx.db.insert("publisherRepairs", {
      path,
      at,
      by,
      reason,
      bucketHolds: bucketHolds.toLowerCase(),
      confirmedBefore: doc.confirmed?.sha256 ?? null,
      cleared: doc.maybe.map(({ sha256, revision }) => ({ sha256, revision })),
    });
    // A mission list now confirmed that lists other states than the one
    // before: no mission's document is known to record what it gives, so
    // the next list write records every mission's again.
    const before = doc.confirmed;
    const after = cleared.patch.confirmed;
    if (
      doc.kind === "missionList" &&
      after !== null &&
      after.sha256 !== before?.sha256 &&
      (after.listedSha256 === undefined ||
        after.listedSha256 !== before?.listedSha256)
    ) {
      for (const row of await ctx.db.query("publishedListEntries").collect()) {
        if (row.confirmedListState !== undefined) {
          await ctx.db.patch(row._id, { confirmedListState: undefined });
        }
      }
    }
    await ctx.db.patch(doc._id, {
      ...cleared.patch,
      // A list's `listedChanges` are not needed: the list now confirmed
      // lists what the one before did, as each document records, or every
      // document's state was just forgotten.
      latest: {
        ...keptContent(doc.latest),
        begunAt: doc.latest.begunAt,
        earlierAttempt: doc.latest.earlierAttempt,
        state:
          doc.latest.sha256 === cleared.patch.confirmed?.sha256
            ? "written"
            : "notWritten",
      },
      firstWrittenAt:
        doc.firstWrittenAt ?? (cleared.patch.confirmed === null ? null : at),
    });
    return { cleared: doc.maybe.length };
  },
});

/** For a test or the maintainer: what the store holds of a mission's files. */
export const stored = internalQuery({
  args: { missionId: v.string() },
  handler: async (ctx, { missionId }) => await storedState(ctx, missionId),
});
