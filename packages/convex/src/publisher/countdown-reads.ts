/**
 * A mission's countdown reads, kept compact for the scheduled publisher,
 * pure. The countdown interpreter takes every try of the countdown file
 * with the mission's entry as each try's body gives it
 * (`interpretTiming`). Reading every try, and each raw answer's body
 * from file storage, at every check would cost far more than the free
 * plan's database and file traffic allow at a 5-second cadence, so the
 * publisher keeps, for each mission, only what the interpreter uses:
 *
 * - **From a lower bound:** tries started from a day before the mission's
 *   entry was first stored (`spacexCountdown.firstSeenAt`). A try before
 *   that gave no entry for the mission, and the interpreter passes over a
 *   read with none, except as the newest read, which is always kept. The
 *   day's margin covers a store that was late; a store late by more than
 *   a day is this bound's one assumption.
 * - **Only reads:** `interpretTiming` keeps a `read`, and a `partlyRead`
 *   whose body gives the mission's entry, and passes over every other try
 *   (`readsOfMission`), so only those are kept.
 * - **Each entry once per chunk,** the reads naming it by index, and the
 *   reads as one short text, about 9 bytes each (`encodeReads`), so that
 *   a mission's ten days of reads are about 15 KB to read.
 *
 * So the interpreter given the kept reads concludes exactly what it would
 * from every try: `countdown-reads.test.ts` checks it.
 */
import type { CountdownSighting } from "../live-timing";
import type { CountdownEntry } from "../spacex";

const DAY_MS = 86_400_000;

/** How far before the entry was first stored the reads are kept from. */
export const READS_KEPT_FROM_BEFORE_FIRST_SEEN_MS = DAY_MS;
/**
 * Tries are folded in from this long before the newest folded, so that a
 * try recorded late, after a later one, is not missed; one folded twice is
 * kept once.
 */
export const FOLD_OVERLAP_MS = 10 * 60_000;
/** Reads in one stored chunk: about 4 KB of text and its entries. */
export const READS_PER_CHUNK = 400;

export const ENTRY_NOT_RESOLVED = -1;
export const ENTRY_NONE = -2;

/** One read the interpreter takes, with the mission's entry as its body gives it. */
export interface KeptRead {
  triedAt: number;
  outcome: "read" | "partlyRead";
  /** The entry; `null` for a body that holds none for the mission; `undefined` for a body not kept. */
  entry: CountdownEntry | null | undefined;
}

/** A chunk as stored in `publisherCountdownReads`. */
export interface ReadsChunk {
  chunk: number;
  /** The reads, as `encodeReads` writes them. */
  reads: string;
  entries: CountdownEntry[];
  throughTriedAt: number;
}

/**
 * The reads of a chunk as text: each `delta.ref`, comma-separated, where
 * `delta` is the read's `triedAt` less the one before it (the first's
 * whole), in base 36, and `ref` its entry's index in decimal, `u` for a
 * body not kept or `n` for none, after `p` for a `partlyRead`: decimal,
 * so that no index is one of those letters.
 */
export function encodeReads(rows: readonly [number, 0 | 1, number][]): string {
  let previous = 0;
  return rows
    .map(([triedAt, outcome, ref]) => {
      if (!Number.isSafeInteger(triedAt) || triedAt < previous) {
        throw new RangeError(
          `a try's triedAt, ${String(triedAt)}, cannot be kept`,
        );
      }
      const delta = (triedAt - previous).toString(36);
      previous = triedAt;
      const entry =
        ref === ENTRY_NOT_RESOLVED
          ? "u"
          : ref === ENTRY_NONE
            ? "n"
            : String(ref);
      return `${delta}.${outcome === 1 ? "p" : ""}${entry}`;
    })
    .join(",");
}

/** The reads `encodeReads` wrote. */
export function decodeReads(text: string): [number, 0 | 1, number][] {
  if (text === "") return [];
  let previous = 0;
  return text.split(",").map((token) => {
    const [delta = "", rest = ""] = token.split(".");
    const triedAt = previous + parseInt(delta, 36);
    previous = triedAt;
    const partly = rest.startsWith("p");
    const entry = partly ? rest.slice(1) : rest;
    const ref =
      entry === "u"
        ? ENTRY_NOT_RESOLVED
        : entry === "n"
          ? ENTRY_NONE
          : parseInt(entry, 10);
    return [triedAt, partly ? 1 : 0, ref];
  });
}

/** The lower bound of a mission's kept reads, from its stored entry's first sighting. */
export function readsFrom(firstSeenAt: number): number {
  return firstSeenAt - READS_KEPT_FROM_BEFORE_FIRST_SEEN_MS;
}

/**
 * A try as the interpreter takes it, or `null` for one it passes over:
 * every `read`, and a `partlyRead` whose body gives the mission's entry.
 */
export function keptRead(sighting: CountdownSighting): KeptRead | null {
  if (sighting.outcomeKind === "read") {
    return {
      triedAt: sighting.triedAt,
      outcome: "read",
      entry: sighting.entry,
    };
  }
  if (
    sighting.outcomeKind === "partlyRead" &&
    sighting.entry !== undefined &&
    sighting.entry !== null
  ) {
    return {
      triedAt: sighting.triedAt,
      outcome: "partlyRead",
      entry: sighting.entry,
    };
  }
  return null;
}

const keyOf = (read: KeptRead) =>
  JSON.stringify([
    read.triedAt,
    read.outcome,
    read.entry === undefined ? "unresolved" : read.entry,
  ]);

/** The reads of both, each once, in the order of their requests. */
export function mergeReads(
  kept: readonly KeptRead[],
  fresh: readonly KeptRead[],
): KeptRead[] {
  const seen = new Set(kept.map(keyOf));
  const merged = [...kept];
  for (const read of fresh) {
    const key = keyOf(read);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(read);
  }
  return merged.toSorted((a, b) => a.triedAt - b.triedAt);
}

/** The reads as the interpreter takes them. */
export function asSightings(reads: readonly KeptRead[]): CountdownSighting[] {
  return reads.map((read) =>
    read.entry === undefined
      ? { triedAt: read.triedAt, outcomeKind: read.outcome }
      : { triedAt: read.triedAt, outcomeKind: read.outcome, entry: read.entry },
  );
}

/** The reads in stored chunks, each entry once per chunk. */
export function toChunks(
  reads: readonly KeptRead[],
  throughTriedAt: number,
): ReadsChunk[] {
  const chunks: ReadsChunk[] = [];
  for (let start = 0; start < reads.length || chunks.length === 0;) {
    const part = reads.slice(start, start + READS_PER_CHUNK);
    const entries: CountdownEntry[] = [];
    const index = new Map<string, number>();
    const rows = part.map((read): [number, 0 | 1, number] => {
      let ref: number;
      if (read.entry === undefined) ref = ENTRY_NOT_RESOLVED;
      else if (read.entry === null) ref = ENTRY_NONE;
      else {
        const key = JSON.stringify(read.entry);
        const known = index.get(key);
        if (known === undefined) {
          ref = entries.length;
          index.set(key, ref);
          entries.push(read.entry);
        } else ref = known;
      }
      return [read.triedAt, read.outcome === "read" ? 0 : 1, ref];
    });
    start += READS_PER_CHUNK;
    // A full chunk before the last keeps its own newest read, so that it
    // is written once, and not again at each fold.
    const last = start >= reads.length;
    chunks.push({
      chunk: chunks.length,
      reads: encodeReads(rows),
      entries,
      throughTriedAt: last
        ? throughTriedAt
        : (part.at(-1)?.triedAt ?? throughTriedAt),
    });
    if (part.length === 0) break;
  }
  return chunks;
}

/** The reads the chunks hold, in order. */
export function fromChunks(chunks: readonly ReadsChunk[]): KeptRead[] {
  return chunks
    .toSorted((a, b) => a.chunk - b.chunk)
    .flatMap((chunk) =>
      decodeReads(chunk.reads).map(([triedAt, outcome, ref]) => ({
        triedAt,
        outcome: outcome === 0 ? ("read" as const) : ("partlyRead" as const),
        entry:
          ref === ENTRY_NOT_RESOLVED
            ? undefined
            : ref === ENTRY_NONE
              ? null
              : chunk.entries[ref],
      })),
    );
}

/** The chunks of `next` that differ from those `stored` holds, by index. */
export function changedChunks(
  stored: readonly ReadsChunk[],
  next: readonly ReadsChunk[],
): ReadsChunk[] {
  const key = (chunk: ReadsChunk) =>
    JSON.stringify([chunk.reads, chunk.entries, chunk.throughTriedAt]);
  return next.filter((chunk) => {
    const before = stored.find(({ chunk: index }) => index === chunk.chunk);
    return before === undefined || key(before) !== key(chunk);
  });
}
