/**
 * What each fetch job notes of its source for the sources file, in the
 * mutation that records its try (README.md, "The sources file"). It
 * defines no function; convex/sourcesFile.ts writes the file.
 *
 * With `SOURCES_FILE_PUBLISHING` not `on`, a note returns before reading
 * anything, so a job's mutation reads and writes what it did before. With
 * it on, a note reads its source's small record, and only when the note
 * changes it writes the record and reads the file's state, asking for a
 * write unless one is asked for already.
 */
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { SourceId } from "@open-launch-tracker/flight-model";
import {
  GATHER_MS,
  shapeOfTry,
  sourcesFileSwitch,
  type SourceNote,
  type StoredRecord,
  withNote,
  worthNoting,
  writeWanted,
} from "../src/sources-file/rules";

/** The state of the file's writes, if there is one yet. */
export async function fileState(
  ctx: QueryCtx,
): Promise<Doc<"sourcesFileState"> | null> {
  return await ctx.db.query("sourcesFileState").first();
}

/** A source's record, if it has one. */
export async function recordOf(
  ctx: QueryCtx,
  source: SourceId,
): Promise<Doc<"sourceRecords"> | null> {
  return await ctx.db
    .query("sourceRecords")
    .withIndex("by_source", (q) => q.eq("source", source))
    .first();
}

/** The fields of a record as stored, from the rules' record. */
export function storedFields(record: StoredRecord) {
  const { source, lastAnsweredMs, lastNothingToAskMs, shapeChanged } = record;
  return {
    source,
    ...(lastAnsweredMs === undefined ? {} : { lastAnsweredMs }),
    ...(lastNothingToAskMs === undefined ? {} : { lastNothingToAskMs }),
    ...(shapeChanged === true ? { shapeChanged } : {}),
  };
}

/** Writes a source's record, new or changed. */
export async function keepRecord(
  ctx: MutationCtx,
  doc: Doc<"sourceRecords"> | null,
  record: StoredRecord,
): Promise<void> {
  if (doc === null) {
    await ctx.db.insert("sourceRecords", storedFields(record));
    return;
  }
  // A field set to undefined is removed, as a shape no longer changed is.
  await ctx.db.patch(doc._id, {
    lastAnsweredMs: record.lastAnsweredMs,
    lastNothingToAskMs: record.lastNothingToAskMs,
    shapeChanged: record.shapeChanged === true ? true : undefined,
  });
}

/** Takes in what a job says of its source after a try; see the module's comment. */
export async function noteSource(
  ctx: MutationCtx,
  note: SourceNote,
  nowMs: number = Date.now(),
): Promise<void> {
  if (!sourcesFileSwitch(process.env).on) return;
  const doc = await recordOf(ctx, note.source);
  const { record, changed } = withNote(doc ?? undefined, note);
  if (!changed) return;
  await keepRecord(ctx, doc, record);
  const state = await fileState(ctx);
  if (!writeWanted(state?.writeDueAt ?? null, nowMs)) return;
  await ctx.scheduler.runAfter(GATHER_MS, internal.sourcesFile.write, {});
  const writeDueAt = nowMs + GATHER_MS;
  if (state) await ctx.db.patch(state._id, { writeDueAt });
  else {
    await ctx.db.insert("sourcesFileState", {
      seeded: false,
      writeDueAt,
      writtenSha256: null,
      writtenAt: null,
      purgeOwed: false,
      failuresInARow: 0,
      alerted: false,
      lastOutcome: null,
      lastOutcomeAt: null,
    });
  }
}

/**
 * The note of a SpaceX file's or a Launch Library 2 query's try, from its
 * state before the try and after it: its answer's time where it is worth
 * noting (`worthNoting`: answers faster than every 5 minutes are noted once
 * in each 5), and its shape where that may be news. A try with neither,
 * the countdown file's within a live window most minutes, makes no note
 * and reads nothing.
 */
export async function noteSourceAfterTry(
  ctx: MutationCtx,
  source: SourceId,
  before: {
    readonly storedFetchedAt: number | null;
    readonly lastOutcome: { readonly kind: string } | null;
  },
  after: { readonly storedFetchedAt: number | null },
  { shapeChanged }: { shapeChanged: boolean | undefined },
): Promise<void> {
  const answered = worthNoting(before.storedFetchedAt, after.storedFetchedAt);
  const wasChanged =
    before.lastOutcome !== null && shapeOfTry(before.lastOutcome.kind) === true;
  const shapeNews =
    shapeChanged === true || (shapeChanged === false && wasChanged);
  if (!answered && !shapeNews) return;
  await noteSource(ctx, {
    source,
    answeredMs: answered ? after.storedFetchedAt : null,
    shapeChanged,
  });
}
