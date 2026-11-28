/**
 * The validators of the sources file's documents (convex/schema.ts,
 * `sourceRecords` and `sourcesFileState`), kept beside the rules they
 * store. Each is kept small on purpose: a note reads its source's record
 * and the file's state, and writes the record, at every try of a fetch
 * job while the switch is on, and the database I/O is counted in bytes of
 * the documents read and written (README.md, "Its cost on the free plan"
 * under "The sources file").
 */
import { SOURCE_IDS } from "@open-launch-tracker/flight-model";
import { v } from "convex/values";

export const sourceIdValidator = v.union(
  ...SOURCE_IDS.map((source) => v.literal(source)),
);

/** One source's record (`StoredRecord` in rules.ts), one document each. */
export const sourceRecordFields = {
  source: sourceIdValidator,
  lastAnsweredMs: v.optional(v.number()),
  lastNothingToAskMs: v.optional(v.number()),
  shapeChanged: v.optional(v.boolean()),
};

/** The state of the file's writes: one document. */
export const sourcesFileStateFields = {
  /**
   * Whether the records were seeded from the fetch jobs' stores, which the
   * first write does, so that a source that answers rarely is not shown
   * as not read yet until its next answer.
   */
  seeded: v.boolean(),
  /** When the write asked for is due; `null` while none is asked for. */
  writeDueAt: v.union(v.number(), v.null()),
  /** The first 16 hexadecimal digits of the SHA-256 of the last content R2 took, and when. */
  writtenSha256: v.union(v.string(), v.null()),
  writtenAt: v.union(v.number(), v.null()),
  /** The written content's purge was not taken by every copy. */
  purgeOwed: v.boolean(),
  /** Writes that failed in a row since the last that did not (`retryDelayMs`). */
  failuresInARow: v.number(),
  /** Whether the maintainer was alerted of this run of failures; a write that then succeeds closes it. */
  alerted: v.boolean(),
  /** What the last write did (`written`, `unchanged`, `notWritten`, …), and when. */
  lastOutcome: v.union(v.string(), v.null()),
  lastOutcomeAt: v.union(v.number(), v.null()),
};
