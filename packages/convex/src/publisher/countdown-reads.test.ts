// The countdown reads the scheduled publisher keeps compact give the
// interpreter what every try gives it: on invented sequences, none from a
// real countdown file, interpretTiming over every try equals
// interpretTiming over the reads kept from the lower bound, through the
// stored chunks and back, at presents across each sequence.
import { describe, expect, test } from "vitest";
import { interpretTiming, type CountdownSighting } from "../live-timing";
import type { CountdownEntry } from "../spacex/countdown";
import {
  asSightings,
  decodeReads,
  fromChunks,
  keptRead,
  mergeReads,
  readsFrom,
  READS_PER_CHUNK,
  toChunks,
} from "./countdown-reads";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.parse("2030-03-01T12:00:00Z");

const entry = (fields: Partial<CountdownEntry>): CountdownEntry => ({
  correlationId: "A".repeat(64),
  tZeroMs: null,
  tZeroPaused: null,
  tZeroStale: null,
  launchWindow: null,
  tZeroValue: null,
  ...fields,
});

/** A small deterministic generator, so that each sequence can be made again. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/**
 * Tries of the countdown file: before the mission's entry appears, reads
 * that hold none and failures; then reads every 10 minutes, and every
 * minute in its last hour, each giving T-zero `T0`, another T-zero, a
 * hold, no T-zero, none for the mission or a body not kept, with
 * failures and partial reads among them.
 */
function sequence(seed: number): {
  sightings: CountdownSighting[];
  firstSeenAt: number;
} {
  const next = random(seed);
  const sightings: CountdownSighting[] = [];
  const firstSeenAt = T0 - 3 * 24 * HOUR;
  for (
    let at = firstSeenAt - 3 * 24 * HOUR;
    at < firstSeenAt;
    at += 10 * MINUTE
  ) {
    sightings.push(
      next() < 0.1
        ? { triedAt: at, outcomeKind: "serverError" }
        : next() < 0.2
          ? { triedAt: at, outcomeKind: "read" }
          : { triedAt: at, outcomeKind: "read", entry: null },
    );
  }
  // How eventful the sequence is: from a plain countdown to one full of
  // changes, holds and cleared T-zeros, so that many rules are reached.
  const rate = (seed % 5) / 100;
  let tZeroMs = T0;
  for (let at = firstSeenAt; at < T0 + 2 * HOUR;) {
    const roll = next();
    if (roll < rate) tZeroMs += 10 * MINUTE;
    const given =
      roll < 2 * rate
        ? entry({ tZeroMs, tZeroPaused: true, tZeroValue: -600 })
        : roll < 2.5 * rate
          ? entry({})
          : entry({ tZeroMs, tZeroPaused: false });
    const kind = seed % 7 === 0 ? 1 : next();
    sightings.push(
      kind < 0.05
        ? { triedAt: at, outcomeKind: "timedOut" }
        : kind < 0.1
          ? { triedAt: at, outcomeKind: "partlyRead" }
          : kind < 0.15
            ? { triedAt: at, outcomeKind: "partlyRead", entry: given }
            : kind < 0.2
              ? { triedAt: at, outcomeKind: "read" }
              : kind < 0.22
                ? { triedAt: at, outcomeKind: "read", entry: null }
                : { triedAt: at, outcomeKind: "read", entry: given },
    );
    at += at >= T0 - HOUR ? MINUTE : 10 * MINUTE;
  }
  return { sightings, firstSeenAt };
}

/** The reads kept from the lower bound, through the stored chunks and back. */
function kept(sightings: readonly CountdownSighting[], firstSeenAt: number) {
  const from = readsFrom(firstSeenAt);
  const reads = sightings
    .filter(({ triedAt }) => triedAt >= from)
    .flatMap((sighting) => keptRead(sighting) ?? []);
  const merged = mergeReads([], reads);
  const through = Math.max(...sightings.map(({ triedAt }) => triedAt));
  return asSightings(fromChunks(toChunks(merged, through)));
}

describe("the countdown reads kept compact", () => {
  test("give the interpreter what every try gives, at every present", () => {
    const concluded = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const { sightings, firstSeenAt } = sequence(seed);
      const compact = kept(sightings, firstSeenAt);
      expect(compact.length).toBeLessThan(sightings.length);
      const stored = {
        entry: entry({ tZeroMs: T0, tZeroPaused: false }),
        listed: true,
      };
      for (
        let present = T0 - 2 * HOUR;
        present <= T0 + 2 * HOUR;
        present += 7 * MINUTE
      ) {
        const input = (all: readonly CountdownSighting[]) =>
          interpretTiming({
            presentMs: present,
            countdown: { stored, sightings: all },
            launchLibrary2: null,
          });
        const full = input(sightings);
        expect(
          input(compact),
          `seed ${String(seed)} at ${String(present)}`,
        ).toEqual(full);
        concluded.add(
          full.notRecognized?.reason ??
            `${full.status.timingSource} ${full.liftoff}`,
        );
      }
    }
    // The sequences reach many of the rules, not one conclusion.
    expect(concluded.size).toBeGreaterThanOrEqual(8);
  });

  test("keep each read once when the same tries are folded in again, in the order of their requests", () => {
    const { sightings, firstSeenAt } = sequence(7);
    const reads = sightings.flatMap((sighting) => keptRead(sighting) ?? []);
    const half = reads.slice(0, Math.floor(reads.length / 2));
    // Folded again from an overlap, and out of order.
    const again = mergeReads(mergeReads([], half), reads.toReversed());
    expect(again).toEqual(mergeReads([], reads));
    expect(readsFrom(firstSeenAt)).toBe(firstSeenAt - 24 * HOUR);
  });

  test("store each entry once in a chunk, and at most READS_PER_CHUNK reads", () => {
    const given = entry({ tZeroMs: T0, tZeroPaused: false });
    const reads = Array.from({ length: READS_PER_CHUNK + 5 }, (_, i) => ({
      triedAt: T0 + i,
      outcome: "read" as const,
      entry: i % 3 === 0 ? null : i % 3 === 1 ? undefined : given,
    }));
    const chunks = toChunks(reads, T0 + 1000);
    expect(chunks.map(({ reads: rows }) => decodeReads(rows).length)).toEqual([
      READS_PER_CHUNK,
      5,
    ]);
    // About 9 bytes a read, in base 36.
    expect((chunks[0]?.reads.length ?? 0) / READS_PER_CHUNK).toBeLessThan(10);
    expect(chunks.map(({ entries }) => entries.length)).toEqual([1, 1]);
    expect(fromChunks(chunks)).toEqual(reads);
    expect(toChunks([], T0)).toEqual([
      { chunk: 0, reads: "", entries: [], throughTriedAt: T0 },
    ]);
  });
});
