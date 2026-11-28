/**
 * What the publisher reads to compose a generated mission's status file:
 * the generation job's record, the countdown file's tries from a lower
 * bound, the matched launch, the sources' states and the settings entry,
 * as `statusComposer:compose` reads them, and a mission's countdown reads
 * kept compact for the scheduled publisher (src/publisher/countdown-reads.ts).
 * Its queries only read; `keepReads` writes only `publisherCountdownReads`.
 */
import type { SourceId } from "@open-launch-tracker/flight-model";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type {
  CountdownSighting,
  MatchedLaunch,
  StoredCountdownEntry,
} from "../src/live-timing";
import {
  changedChunks,
  FOLD_OVERLAP_MS,
  fromChunks,
  keptRead,
  mergeReads,
  readsFrom,
  toChunks,
  type KeptRead,
  type ReadsChunk,
} from "../src/publisher/countdown-reads";
import { countdownEntryValidator } from "../src/spacex/stored-values";
import { readCountdown, type CountdownEntry } from "../src/spacex";
import type {
  GeneratedRecordAnswer,
  SettingsEntry,
} from "../src/status-composer";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type ActionCtx,
  type QueryCtx,
} from "./_generated/server";
import { findState } from "./spacexRecords";

/** Tries read a page at a time. */
const PAGE = 500;

/** What the stores hold for one mission, besides the generated record and the countdown file's tries. */
export interface MissionReads {
  correlationId: string | null;
  countdown: StoredCountdownEntry | null;
  /** When the mission's countdown entry was first stored, for the tries' lower bound; `null` for none. */
  countdownFirstSeenAt: number | null;
  /** The launch the generation job's latest run matched, with when its query last answered. */
  launch: MatchedLaunch | null;
  launchId: string | null;
  /**
   * When the matched launch's stored document was last changed, as read
   * here; `null` when none is stored. A link reads the mission again at
   * the tick after it changes (`tickProbe`).
   */
  launchChangedAt: number | null;
  sources: Partial<Record<SourceId, number | null>>;
}

/** The mission's reads, shared by `missionReads` here and `statusComposer:missionReads`. */
export async function readMission(
  ctx: QueryCtx,
  link: string,
  launchId: string | null,
): Promise<MissionReads> {
  const listed = (
    await ctx.db
      .query("spacexMissionList")
      .withIndex("by_link_and_occurrence", (q) => q.eq("link", link))
      .collect()
  ).find((doc) => doc.listed);
  const correlationId = listed?.entry.correlationId ?? null;
  const countdownDoc =
    correlationId === null
      ? null
      : await ctx.db
          .query("spacexCountdown")
          .withIndex("by_correlation_id", (q) =>
            q.eq("correlationId", correlationId),
          )
          .first();
  const launchDoc =
    launchId === null
      ? null
      : await ctx.db
          .query("launchLibrary2Launches")
          .withIndex("by_launch_id", (q) => q.eq("launchId", launchId))
          .first();
  const queryState =
    launchDoc === null
      ? null
      : await ctx.db
          .query("launchLibrary2QueryStates")
          .withIndex("by_query", (q) => q.eq("query", launchDoc.changedIn))
          .first();
  const lastReadAtMs = queryState?.storedFetchedAt ?? null;
  return {
    correlationId,
    countdown:
      countdownDoc === null
        ? null
        : { entry: countdownDoc.entry, listed: countdownDoc.listed },
    countdownFirstSeenAt: countdownDoc?.firstSeenAt ?? null,
    launch:
      launchDoc === null || lastReadAtMs === null
        ? null
        : { launch: launchDoc.launch, lastReadAtMs },
    launchId,
    launchChangedAt: launchDoc?.changedAt ?? null,
    sources: {
      "spacex-countdown":
        (await findState(ctx, "countdown", null))?.storedFetchedAt ?? null,
      "spacex-mission-list":
        (await findState(ctx, "missionList", null))?.storedFetchedAt ?? null,
      "spacex-mission-detail":
        (await findState(ctx, "missionDetail", link))?.storedFetchedAt ?? null,
      "launch-library-2": lastReadAtMs,
    },
  };
}

/** What the stores hold for the mission, except the generated record and the tries. */
export const missionReads = internalQuery({
  args: { link: v.string(), launchId: v.union(v.string(), v.null()) },
  handler: async (ctx, { link, launchId }): Promise<MissionReads> =>
    await readMission(ctx, link, launchId),
});

/**
 * The countdown file's part of a mission's reads, for a link at each new
 * try of the file: its entry, when that was first stored, and when the
 * file was last fetched. The rest of `missionReads` changes more rarely.
 */
export const countdownReads = internalQuery({
  args: { correlationId: v.union(v.string(), v.null()) },
  handler: async (ctx, { correlationId }) => {
    const doc =
      correlationId === null
        ? null
        : await ctx.db
            .query("spacexCountdown")
            .withIndex("by_correlation_id", (q) =>
              q.eq("correlationId", correlationId),
            )
            .first();
    return {
      countdown: doc === null ? null : { entry: doc.entry, listed: doc.listed },
      countdownFirstSeenAt: doc?.firstSeenAt ?? null,
      storedFetchedAt:
        (await findState(ctx, "countdown", null))?.storedFetchedAt ?? null,
    };
  },
});

const sightingRow = (doc: {
  _id: Id<"spacexCountdownSightings">;
  triedAt: number;
  outcomeKind: string;
  rawAnswerId: Id<"spacexRawAnswers"> | null;
}) => ({
  id: doc._id,
  triedAt: doc.triedAt,
  outcomeKind: doc.outcomeKind,
  rawAnswerId: doc.rawAnswerId,
});

/** One page of the countdown file's tries started at or after `fromTriedAt`, oldest first. */
export const sightingsFrom = internalQuery({
  args: { fromTriedAt: v.number(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { fromTriedAt, paginationOpts }) => {
    const page = await ctx.db
      .query("spacexCountdownSightings")
      .withIndex("by_tried_at", (q) => q.gte("triedAt", fromTriedAt))
      .paginate(paginationOpts);
    return {
      sightings: page.page.map(sightingRow),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/** The newest tries of the countdown file, newest first, for a mission with no entry yet and for the schedule's inputs stamp. */
export const newestSightings = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) =>
    (
      await ctx.db
        .query("spacexCountdownSightings")
        .withIndex("by_tried_at")
        .order("desc")
        .take(Math.min(Math.max(Math.trunc(limit), 1), 100))
    ).map(sightingRow),
});

/**
 * A link's look at each tick: whether the schedule is still switched on,
 * as the deployment's settings say now; the countdown file's tries
 * started after `afterTriedAt`, oldest first, usually none; and which of
 * `launches`, each a live mission's matched launch with when the link's
 * copy of it was last changed, have changed since, usually none. Each
 * launch is an index range that is empty while it has not changed, so a
 * quiet tick reads no document of it.
 */
export const tickProbe = internalQuery({
  args: {
    afterTriedAt: v.number(),
    launches: v.optional(
      v.array(
        v.object({
          launchId: v.string(),
          /** `null` where none was stored when the link read it. */
          changedAt: v.union(v.number(), v.null()),
        }),
      ),
    ),
  },
  handler: async (ctx, { afterTriedAt, launches }) => {
    const launchesChanged: string[] = [];
    for (const { launchId, changedAt } of (launches ?? []).slice(0, 20)) {
      const changed = await ctx.db
        .query("launchLibrary2Launches")
        .withIndex("by_launch_id_and_changed_at", (q) =>
          changedAt === null
            ? q.eq("launchId", launchId)
            : q.eq("launchId", launchId).gt("changedAt", changedAt),
        )
        .first();
      if (changed !== null) launchesChanged.push(launchId);
    }
    return {
      on: process.env.PUBLISHER_SCHEDULED === "on",
      rows: (
        await ctx.db
          .query("spacexCountdownSightings")
          .withIndex("by_tried_at", (q) => q.gt("triedAt", afterTriedAt))
          .take(100)
      ).map(sightingRow),
      launchesChanged,
    };
  },
});

/** Where each raw answer's body is kept, if it is. */
export const rawAnswerBodies = internalQuery({
  args: { rawAnswerIds: v.array(v.id("spacexRawAnswers")) },
  handler: async (ctx, { rawAnswerIds }) =>
    await Promise.all(
      rawAnswerIds.map(async (id) => (await ctx.db.get(id))?.storageId ?? null),
    ),
});

/** The mission's kept reads, every chunk. */
export const keptReads = internalQuery({
  args: { link: v.string() },
  handler: async (ctx, { link }) =>
    (
      await ctx.db
        .query("publisherCountdownReads")
        .withIndex("by_link_and_chunk", (q) => q.eq("link", link))
        .collect()
    ).map(
      ({
        correlationId,
        fromTriedAt,
        chunk,
        reads,
        entries,
        throughTriedAt,
      }) => ({
        correlationId,
        fromTriedAt,
        chunk,
        reads,
        entries,
        throughTriedAt,
      }),
    ),
});

/**
 * Keeps the mission's reads: writes the chunks given, which are those
 * that changed, and deletes the chunks from `chunkCount` on. With
 * `replace`, as for another correlation id or lower bound, every chunk
 * kept before is deleted first.
 */
export const keepReads = internalMutation({
  args: {
    link: v.string(),
    correlationId: v.string(),
    fromTriedAt: v.number(),
    chunks: v.array(
      v.object({
        chunk: v.number(),
        reads: v.string(),
        entries: v.array(countdownEntryValidator),
        throughTriedAt: v.number(),
      }),
    ),
    chunkCount: v.number(),
    replace: v.boolean(),
  },
  handler: async (
    ctx,
    { link, correlationId, fromTriedAt, chunks, chunkCount, replace },
  ) => {
    const stale = await ctx.db
      .query("publisherCountdownReads")
      .withIndex("by_link_and_chunk", (q) =>
        replace
          ? q.eq("link", link)
          : q.eq("link", link).gte("chunk", chunkCount),
      )
      .collect();
    for (const doc of stale) await ctx.db.delete(doc._id);
    for (const chunk of chunks) {
      const value = { link, correlationId, fromTriedAt, ...chunk };
      const doc = replace
        ? null
        : await ctx.db
            .query("publisherCountdownReads")
            .withIndex("by_link_and_chunk", (q) =>
              q.eq("link", link).eq("chunk", chunk.chunk),
            )
            .unique();
      if (doc === null) await ctx.db.insert("publisherCountdownReads", value);
      else await ctx.db.patch(doc._id, value);
    }
    return { written: chunks.length, deleted: stale.length };
  },
});

/** One try, as the queries here return it. */
interface Row {
  id: Id<"spacexCountdownSightings">;
  triedAt: number;
  outcomeKind: string;
  rawAnswerId: Id<"spacexRawAnswers"> | null;
}

/** A kept countdown file's entries, by correlation id, and whether it read in full. */
type Body = { complete: boolean; entries: Map<string, CountdownEntry> } | null;

/**
 * Reads the countdown file's tries for missions, each raw answer's body
 * once, and resolves each try's entry for a mission as
 * `statusComposer:compose` does: the entry, `null` for an answer read in
 * full that holds none, and unresolved where no body is kept, the answer
 * did not read, or one read only partly lacks the entry.
 */
export class CountdownReader {
  private readonly bodies = new Map<string, Body>();

  constructor(private readonly ctx: ActionCtx) {}

  private async bodiesOf(ids: readonly Id<"spacexRawAnswers">[]) {
    const wanted = [...new Set(ids)].filter((id) => !this.bodies.has(id));
    if (wanted.length === 0) return;
    const storageIds = await this.ctx.runQuery(
      internal.publisherInputs.rawAnswerBodies,
      { rawAnswerIds: wanted },
    );
    for (const [index, id] of wanted.entries()) {
      const storageId = storageIds[index] ?? null;
      this.bodies.set(
        id,
        storageId === null ? null : await this.body(storageId),
      );
    }
  }

  private async body(storageId: Id<"_storage">): Promise<Body> {
    const blob = await this.ctx.storage.get(storageId);
    if (blob === null) return null;
    let json: unknown;
    try {
      json = JSON.parse(await blob.text());
    } catch {
      return null;
    }
    const read = readCountdown(json);
    if (read.outcome !== "read" && read.outcome !== "partlyRead") return null;
    return {
      complete: read.outcome === "read",
      entries: new Map(read.value.map((entry) => [entry.correlationId, entry])),
    };
  }

  /** The tries as the interpreter takes them for the mission with `correlationId`. */
  async resolve(
    rows: readonly {
      triedAt: number;
      outcomeKind: string;
      rawAnswerId: Id<"spacexRawAnswers"> | null;
    }[],
    correlationId: string | null,
  ): Promise<CountdownSighting[]> {
    await this.bodiesOf(rows.flatMap(({ rawAnswerId }) => rawAnswerId ?? []));
    return rows.map((row) => {
      const base = { triedAt: row.triedAt, outcomeKind: row.outcomeKind };
      const body =
        row.rawAnswerId === null ? undefined : this.bodies.get(row.rawAnswerId);
      if (body == null || correlationId === null) return base;
      const entry = body.entries.get(correlationId);
      // An answer read only partly that lacks the entry may have left it
      // out, so it is not resolved as having none.
      if (entry === undefined && !body.complete) return base;
      return { ...base, entry: entry ?? null };
    });
  }

  /** Every try started at or after `fromTriedAt`, oldest first. */
  async rowsFrom(fromTriedAt: number) {
    const rows: {
      id: Id<"spacexCountdownSightings">;
      triedAt: number;
      outcomeKind: string;
      rawAnswerId: Id<"spacexRawAnswers"> | null;
    }[] = [];
    for (let cursor: string | null = null; ;) {
      const page: {
        sightings: typeof rows;
        isDone: boolean;
        continueCursor: string;
      } = await this.ctx.runQuery(internal.publisherInputs.sightingsFrom, {
        fromTriedAt,
        paginationOpts: { numItems: PAGE, cursor },
      });
      rows.push(...page.sightings);
      if (page.isDone) return rows;
      cursor = page.continueCursor;
    }
  }

  /**
   * The tries the interpreter needs for a mission, read from its lower
   * bound: from a day before its entry was first stored; for a mission
   * with no entry stored, the newest read alone, which is all the
   * interpreter takes of tries that give it none.
   */
  async sightingsFor(reads: MissionReads): Promise<CountdownSighting[]> {
    if (reads.countdownFirstSeenAt === null || reads.correlationId === null) {
      const newest: Row[] = await this.ctx.runQuery(
        internal.publisherInputs.newestSightings,
        { limit: 100 },
      );
      const read = newest.find((row) => row.outcomeKind === "read");
      return await this.resolve(read === undefined ? [] : [read], null);
    }
    return await this.resolve(
      await this.rowsFrom(readsFrom(reads.countdownFirstSeenAt)),
      reads.correlationId,
    );
  }

  /**
   * The mission's kept reads brought up to date with the tries recorded
   * since, from `FOLD_OVERLAP_MS` before the newest kept; or read again
   * from the lower bound when nothing is kept for its correlation id and
   * bound. Written back, unless `keep` is false. `null` for a mission with
   * no entry stored, whose tries `sightingsFor` reads instead.
   */
  async keptReadsFor(
    link: string,
    reads: MissionReads,
    keep: boolean,
  ): Promise<KeptReads | null> {
    const { correlationId, countdownFirstSeenAt } = reads;
    if (correlationId === null || countdownFirstSeenAt === null) return null;
    const from = readsFrom(countdownFirstSeenAt);
    const stored: (ReadsChunk & {
      correlationId: string;
      fromTriedAt: number;
    })[] = await this.ctx.runQuery(internal.publisherInputs.keptReads, {
      link,
    });
    const usable = stored.filter(
      (chunk) =>
        chunk.correlationId === correlationId && chunk.fromTriedAt === from,
    );
    const kept = usable.length === 0 ? [] : fromChunks(usable);
    // Read again from the bound when nothing usable is kept.
    const through =
      usable.length === 0
        ? null
        : Math.max(...usable.map((c) => c.throughTriedAt));
    const rows = await this.rowsFrom(
      through === null ? from : Math.max(from, through - FOLD_OVERLAP_MS),
    );
    const fresh = (await this.resolve(rows, correlationId)).flatMap(
      (sighting) => keptRead(sighting) ?? [],
    );
    const merged = mergeReads(kept, fresh);
    const throughTriedAt = Math.max(
      through ?? from,
      ...rows.map(({ triedAt }) => triedAt),
    );
    const kept2: KeptReads = {
      reads: merged,
      throughTriedAt,
      fromTriedAt: from,
      correlationId,
      stored: usable.length === stored.length ? usable : null,
    };
    if (keep) await this.store(link, kept2);
    return kept2;
  }

  /** The kept reads with the tries in `rows` folded in. */
  async fold(
    kept: KeptReads,
    rows: readonly {
      triedAt: number;
      outcomeKind: string;
      rawAnswerId: Id<"spacexRawAnswers"> | null;
    }[],
  ): Promise<KeptReads> {
    const fresh = (await this.resolve(rows, kept.correlationId)).flatMap(
      (sighting) =>
        sighting.triedAt >= kept.fromTriedAt ? (keptRead(sighting) ?? []) : [],
    );
    return {
      ...kept,
      reads: mergeReads(kept.reads, fresh),
      throughTriedAt: Math.max(
        kept.throughTriedAt,
        ...rows.map(({ triedAt }) => triedAt),
      ),
    };
  }

  /**
   * Writes the kept reads back: only the chunks that changed, or every
   * chunk where what was kept before was for another correlation id or
   * bound. Returns the reads as now stored.
   */
  async store(link: string, kept: KeptReads): Promise<KeptReads> {
    const next = toChunks(kept.reads, kept.throughTriedAt);
    const replace = kept.stored === null;
    const chunks = replace ? next : changedChunks(kept.stored ?? [], next);
    if (
      !replace &&
      chunks.length === 0 &&
      (kept.stored ?? []).length === next.length
    ) {
      return kept;
    }
    await this.ctx.runMutation(internal.publisherInputs.keepReads, {
      link,
      correlationId: kept.correlationId,
      fromTriedAt: kept.fromTriedAt,
      chunks,
      chunkCount: next.length,
      replace,
    });
    return { ...kept, stored: next };
  }
}

/** A mission's kept countdown reads, as a link holds them. */
export interface KeptReads {
  reads: KeptRead[];
  throughTriedAt: number;
  fromTriedAt: number;
  correlationId: string;
  /** The chunks as stored, to write only those that change; `null` where every stored chunk is to be replaced. */
  stored: ReadsChunk[] | null;
}

/** Everything the composer is given for one generated mission, but the present and what was published. */
export interface GeneratedInputs {
  generated: GeneratedRecordAnswer | null;
  reads: MissionReads;
  sightings: CountdownSighting[];
  settings: SettingsEntry | null;
}

/** A generated mission's record, as the generation job keeps it, and its settings entry. */
export async function recordAndSettings(
  ctx: ActionCtx,
  link: string,
): Promise<Pick<GeneratedInputs, "generated" | "settings">> {
  const generated: GeneratedRecordAnswer | null = await ctx.runQuery(
    internal.generationRecords.record,
    { link },
  );
  const settings = await ctx.runQuery(internal.missionSettings.current, {
    missionId: link,
  });
  return {
    generated,
    settings:
      settings === null
        ? null
        : { changeId: settings.changeId, lifecycle: settings.lifecycle },
  };
}

/** Reads a generated mission's inputs once, the tries from its lower bound, keeping nothing. */
export async function generatedInputs(
  ctx: ActionCtx,
  reader: CountdownReader,
  link: string,
): Promise<GeneratedInputs> {
  const { generated, settings } = await recordAndSettings(ctx, link);
  const reads: MissionReads = await ctx.runQuery(
    internal.publisherInputs.missionReads,
    { link, launchId: generated?.latest.inputs.launch?.launchId ?? null },
  );
  return {
    generated,
    reads,
    sightings: await reader.sightingsFor(reads),
    settings,
  };
}
