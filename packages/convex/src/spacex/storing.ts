/**
 * What to store from each answer, following the table in the package
 * README ("Source readers"): a file that reads replaces the last good data,
 * a file that partly reads adds the entries that read and keeps every other
 * entry, and anything else keeps the last good data as it is. Pure: the
 * Convex mutation that records an answer applies what these return.
 */
import type { ReadResult } from "../read-result";
import type { MissionDetail, TimelineEntry } from "./mission-detail";
import type { MissionListEntry } from "./mission-list";
import type { SpaceXFile } from "./spacex-file";

export interface StoreDecision<T> {
  /** What to write as the latest good data, or `null` to keep what is stored. */
  value: T | null;
  /**
   * Whether entries stored before and missing from `value` are now known to
   * be gone from the file, so are marked as no longer listed (never deleted).
   * Only a file that read in full says so: when entries did not read, a
   * missing one may be one of them.
   */
  markMissingUnlisted: boolean;
}

export function storeDecision<T>(result: ReadResult<T>): StoreDecision<T> {
  switch (result.outcome) {
    case "read":
      return { value: result.value, markMissingUnlisted: true };
    case "partlyRead":
      return { value: result.value, markMissingUnlisted: false };
    case "shapeChanged":
    case "unusable":
      return { value: null, markMissingUnlisted: false };
  }
}

/**
 * Which raw answers are kept in file storage, each distinct content once.
 *
 * - The countdown file: every distinct content, with each time it was seen,
 *   because how it behaves through a hold, a scrub and a liftoff is the
 *   spec's first open risk and is to be recorded across real launches.
 * - The mission detail and the vehicle tracker: every distinct content.
 *   A detail is the mission's plan as published, small and rarely changed;
 *   the tracker's samples are the only Tracked positions SpaceX gives.
 * - The mission list: only the latest content, since at about 2.8 MB a copy
 *   each time it changed would fill the free plan's 1 GB within a year if
 *   it changed daily, and what it gives is kept as records.
 */
export type RawRetention = "everyDistinct" | "latestOnly";

export const rawRetention: Readonly<Record<SpaceXFile, RawRetention>> = {
  countdown: "everyDistinct",
  missionDetail: "everyDistinct",
  vehicleTracker: "everyDistinct",
  missionList: "latestOnly",
};

/**
 * Whether a successful answer must be read and stored, or is the content
 * whose store last completed: then only the times are recorded, which
 * saves reading and rewriting 743 missions every hour. The stored hash is
 * set only when a store completes, so content whose store failed or never
 * finished is read and stored again, as is anything a partly read file
 * gave.
 */
export function needsReading(
  storedSha256: string | null,
  sha256: string,
): boolean {
  return sha256 !== storedSha256;
}

/** A mission list entry with the key it is stored under. */
export interface KeyedMissionListEntry {
  link: string;
  /**
   * 0 for the first entry with this `link`, 1 for the second and so on. The
   * list has been seen to repeat a `link`, so the link alone is not a key.
   */
  occurrence: number;
  entry: MissionListEntry;
}

/** Keys each entry by its `link`, kept exactly, and its occurrence. */
export function keyMissionListEntries(
  entries: readonly MissionListEntry[],
): KeyedMissionListEntry[] {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const occurrence = seen.get(entry.link) ?? 0;
    seen.set(entry.link, occurrence + 1);
    return { link: entry.link, occurrence, entry };
  });
}

/** One stored record of a file made of entries. */
export interface StoredEntry {
  key: string;
  value: unknown;
  listed: boolean;
}

/** The writes that bring the stored entries of a file in line with an answer. */
export interface EntryWrites<V> {
  insert: { key: string; value: V }[];
  update: { key: string; value: V }[];
  unlist: string[];
}

/**
 * Compares the entries an answer gave with those stored. An entry is
 * written only when it is new, its value changed, or it was unlisted and is
 * back; with `markMissingUnlisted`, a listed entry the answer lacks is
 * unlisted. Nothing is ever deleted.
 */
export function entryWrites<V>(
  stored: readonly StoredEntry[],
  incoming: readonly { key: string; value: V }[],
  markMissingUnlisted: boolean,
): EntryWrites<V> {
  const byKey = new Map(stored.map((entry) => [entry.key, entry]));
  const writes: EntryWrites<V> = { insert: [], update: [], unlist: [] };
  const seen = new Set<string>();
  for (const entry of incoming) {
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    const before = byKey.get(entry.key);
    if (!before) writes.insert.push(entry);
    else if (!before.listed || !sameValue(before.value, entry.value)) {
      writes.update.push(entry);
    }
  }
  if (markMissingUnlisted) {
    for (const entry of stored) {
      if (entry.listed && !seen.has(entry.key)) writes.unlist.push(entry.key);
    }
  }
  return writes;
}

export function hasWrites(writes: EntryWrites<unknown>): boolean {
  return writes.insert.length + writes.update.length + writes.unlist.length > 0;
}

/** What the cadence needs from a mission detail. */
export function cadenceInputsOf(detail: MissionDetail): {
  lastPlannedEventSeconds: number | null;
  vehicleTrackerEnabled: boolean | null;
} {
  const times = (detail.postLaunchTimeline ?? []).map(
    (entry) => entry.missionClockSeconds,
  );
  return {
    lastPlannedEventSeconds: times.length === 0 ? null : Math.max(...times),
    vehicleTrackerEnabled: detail.vehicleTrackerEnabled,
  };
}

/**
 * Whether two stored values are the same, whatever the order of their
 * fields: Convex need not return an object's fields in the order they were
 * written.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/** `value` as one string that does not depend on the order of its fields. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${(value as unknown[]).map(canonical).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

// ---- Keeping every write within Convex's limits ----

/**
 * The limits a write is kept within, from
 * https://docs.convex.dev/production/state/limits: a document of 1 MiB, an
 * array of 8,192 items, function arguments of 16 MiB, and 16 MiB written
 * per mutation. Batches stay at a quarter of the last two.
 */
export const BATCH_MAX_BYTES = 4 * 1024 * 1024;
export const BATCH_MAX_ITEMS = 1000;

/**
 * An upper bound on the bytes `value` takes as JSON in UTF-8, which is at
 * least what Convex stores for it apart from a few bytes per value.
 */
export function storedSize(value: unknown): number {
  const json = JSON.stringify(value);
  let bytes = 0;
  for (let index = 0; index < json.length; index += 1) {
    const code = json.charCodeAt(index);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
  }
  return bytes + 16;
}

/**
 * Splits `items` into batches of at most `maxItems` items and, where an
 * item allows, `maxBytes` bytes. Each mission list entry and each chunk of
 * tracker samples is far smaller than a batch.
 */
export function packBatches<T>(
  items: readonly T[],
  maxBytes: number = BATCH_MAX_BYTES,
  maxItems: number = BATCH_MAX_ITEMS,
): T[][] {
  const batches: T[][] = [];
  let batch: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = storedSize(item);
    if (
      batch.length > 0 &&
      (batch.length >= maxItems || bytes + size > maxBytes)
    ) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(item);
    bytes += size;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/**
 * Timeline entries per document. An entry holds at most 2,000 characters
 * of description, at most 6,000 bytes, so a chunk stays under 1 MiB, and a
 * detail's at most 2,000 entries make at most 20 chunks, about 12 MB, which
 * one mutation can write.
 */
export const TIMELINE_ENTRIES_PER_CHUNK = 100;
/**
 * Tracker samples per document: about 200 bytes each, so a chunk is about
 * 200 KB, and an array stays far below 8,192 items.
 */
export const TRACKER_SAMPLES_PER_CHUNK = 1000;

export function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    result.push(items.slice(start, start + size));
  }
  return result;
}

/** A mission detail as stored: a head document and its timelines in chunks. */
export interface StoredMissionDetail {
  head: {
    webcasts: MissionDetail["webcasts"];
    vehicleTrackerEnabled: boolean | null;
    preLaunchTimelineLength: number | null;
    postLaunchTimelineLength: number | null;
  };
  timelineChunks: {
    timeline: "preLaunch" | "postLaunch";
    chunkIndex: number;
    entries: TimelineEntry[];
  }[];
}

export function splitMissionDetail(detail: MissionDetail): StoredMissionDetail {
  const timelineChunks: StoredMissionDetail["timelineChunks"] = [];
  for (const [timeline, entries] of [
    ["preLaunch", detail.preLaunchTimeline],
    ["postLaunch", detail.postLaunchTimeline],
  ] as const) {
    for (const [chunkIndex, part] of chunks(
      entries ?? [],
      TIMELINE_ENTRIES_PER_CHUNK,
    ).entries()) {
      timelineChunks.push({ timeline, chunkIndex, entries: part });
    }
  }
  return {
    head: {
      webcasts: detail.webcasts,
      vehicleTrackerEnabled: detail.vehicleTrackerEnabled,
      preLaunchTimelineLength: detail.preLaunchTimeline?.length ?? null,
      postLaunchTimelineLength: detail.postLaunchTimeline?.length ?? null,
    },
    timelineChunks,
  };
}

/** Rebuilds a mission detail from what `splitMissionDetail` stored. */
export function joinMissionDetail(stored: StoredMissionDetail): MissionDetail {
  const timeline = (name: "preLaunch" | "postLaunch", length: number | null) =>
    length === null
      ? null
      : stored.timelineChunks
          .filter((chunk) => chunk.timeline === name)
          .sort((a, b) => a.chunkIndex - b.chunkIndex)
          .flatMap((chunk) => chunk.entries);
  return {
    preLaunchTimeline: timeline(
      "preLaunch",
      stored.head.preLaunchTimelineLength,
    ),
    postLaunchTimeline: timeline(
      "postLaunch",
      stored.head.postLaunchTimelineLength,
    ),
    webcasts: stored.head.webcasts,
    vehicleTrackerEnabled: stored.head.vehicleTrackerEnabled,
  };
}

/** The tracker's state as stored: on, or off with what it last gave when on. */
export interface StoredTrackerHeader {
  state: "on" | "off";
  /** The latest header seen while the tracker was on, kept when it goes off. */
  lastOn: {
    generatedAtMs: number;
    coordinateFrame: "ECEF";
    samplePeriodSeconds: number;
  } | null;
}

export function nextTrackerHeader(
  stored: StoredTrackerHeader | null,
  answer:
    | { state: "off" }
    | {
        state: "on";
        generatedAtMs: number;
        coordinateFrame: "ECEF";
        samplePeriodSeconds: number;
      },
): StoredTrackerHeader {
  if (answer.state === "off") {
    return { state: "off", lastOn: stored?.lastOn ?? null };
  }
  const { generatedAtMs, coordinateFrame, samplePeriodSeconds } = answer;
  return {
    state: "on",
    lastOn: { generatedAtMs, coordinateFrame, samplePeriodSeconds },
  };
}

// ---- Raw storage budgets ----

const MB = 1_000_000;

/**
 * The bytes of raw answers kept per file, of the free plan's 1 GB of file
 * storage: 720 MB in all, leaving room for the other sources. They are
 * defaults open to change (README, "Defaults that can be changed").
 */
export const rawBudgets: Readonly<Record<SpaceXFile, number>> = {
  countdown: 300 * MB,
  missionDetail: 100 * MB,
  vehicleTracker: 300 * MB,
  missionList: 20 * MB,
};

/** The share of a budget at which the maintainer is warned. */
export const RAW_BUDGET_WARNING_SHARE = 0.8;

/**
 * Whether a new raw answer of `bytes` is kept, given the bytes kept so far
 * for its file, and which alert, if any, is due. When the budget is
 * reached, new raw copies of that file are not kept, while records are
 * still read and stored; nothing kept is ever deleted to make room.
 */
export function rawBudgetDecision(
  file: SpaceXFile,
  keptBytes: number,
  bytes: number,
  alerted: { approaching: boolean; reached: boolean },
): { keep: boolean; alert: "approaching" | "reached" | null } {
  const budget = rawBudgets[file];
  // Keeping only the latest replaces what is kept.
  const after = (rawRetention[file] === "latestOnly" ? 0 : keptBytes) + bytes;
  if (after > budget) {
    return { keep: false, alert: alerted.reached ? null : "reached" };
  }
  const approaching = after >= budget * RAW_BUDGET_WARNING_SHARE;
  return {
    keep: true,
    alert: approaching && !alerted.approaching ? "approaching" : null,
  };
}

// ---- A vehicle's trajectory ----

/** What is stored of one vehicle's trajectory. */
export interface StoredTrajectory {
  length: number;
  /** SHA-256 of the whole stored trajectory. */
  sha256: string;
  /** The UTC instant of its last sample, or `null` when it is empty. */
  lastInstantMs: number | null;
  /** The try whose chunks hold it. */
  generation: number;
  /** The index the next appended chunk takes. */
  nextChunkIndex: number;
}

/**
 * How to write a vehicle's trajectory from an answer, given what is stored:
 *
 * - `unchanged`: the same samples; nothing is written. The `current`
 *   sample, which changes on every answer, is stored apart from the
 *   trajectory, so it never causes a rewrite.
 * - `append`: the stored samples are the start of the new ones, unchanged,
 *   and the new ones are later in time; only those are written, as new
 *   chunks of the same generation.
 * - `rewrite`: anything else; every sample is written under a new
 *   generation, and the old chunks are deleted afterwards.
 *
 * `prefixSha256` is the SHA-256 of the answer's first `stored.length`
 * samples, which the job computes only when the trajectory grew.
 */
export function planTrajectoryWrite(
  stored: StoredTrajectory | null,
  answer: {
    length: number;
    sha256: string;
    prefixSha256: string | null;
    firstNewInstantMs: number | null;
  },
  triedAt: number,
):
  | { mode: "unchanged" }
  | {
      mode: "append";
      fromSample: number;
      generation: number;
      firstChunkIndex: number;
    }
  | { mode: "rewrite"; generation: number } {
  if (stored?.sha256 === answer.sha256) return { mode: "unchanged" };
  if (
    stored !== null &&
    answer.length > stored.length &&
    answer.prefixSha256 === stored.sha256 &&
    answer.firstNewInstantMs !== null &&
    (stored.lastInstantMs === null ||
      answer.firstNewInstantMs > stored.lastInstantMs)
  ) {
    return {
      mode: "append",
      fromSample: stored.length,
      generation: stored.generation,
      firstChunkIndex: stored.nextChunkIndex,
    };
  }
  return { mode: "rewrite", generation: triedAt };
}
