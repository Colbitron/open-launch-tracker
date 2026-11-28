// The present behind each kind of cache, as sequences of the status file's
// responses: how far it lies from the server's time, and whether it ever
// leaps.
import { expect, test } from "vitest";
import {
  CATCH_UP_RATE,
  CLOCK_DRIFT_ALLOWED,
  CLOCK_SET_MS,
  DATE_LATE_ALLOWED_MS,
  latestServerPresentMs,
  presentShownMs,
  readingBounds,
  REPORT_LEEWAY_MS,
  serverAheadShownMs,
  serverClockAfter,
} from "#lib/mission-page/server-time.js";
import type {
  ServerClock,
  ServerTimeReading,
} from "#lib/mission-page/server-time.js";

/** A cache that gives the time of its answer as `Date`, or keeps the origin's. */
type Kind = "rewrites-date" | "keeps-date";

/** How far the server's clock is ahead of this computer's, before any move. */
const AHEAD_MS = 600_370;

/**
 * The most the present may move in 50 ms beyond the 50 ms while it catches
 * up, with a hundredth of a millisecond for a clock that drifts meanwhile.
 */
const SMOOTH_MS = 50 * CATCH_UP_RATE + 0.01;

interface Run {
  readonly kind: Kind;
  readonly reads: number;
  /** How old the copy that answers read `i` is, in ms. */
  readonly ageMs: (i: number) => number;
  /** How late read `i` is made after its 5-second tick, in ms. */
  readonly lateMs?: (i: number) => number;
  /**
   * Whether each read is made 5 seconds after the last one ended, as the
   * page makes them, rather than on a tick every 5 seconds.
   */
  readonly afterLast?: boolean;
  /** How long read `i` takes there and back, in ms. */
  readonly roundTripMs?: (i: number) => number;
  /** How far this computer's clock has been moved by true time `ms`. */
  readonly movedMs?: (ms: number) => number;
}

/**
 * Plays the reads of a run in true time, which is the server's: this
 * computer's clock reads it less {@link AHEAD_MS}, plus however far it has
 * been moved. Then measures, at every 50 ms from the first answer to 60 s
 * after the last, the present shown less the true time, at least and at
 * most; the largest leap, the most the present moved in 50 ms beyond the
 * 50 ms, apart from the moment this computer's clock was moved; and the
 * least room between the true time and the latest a report may be.
 */
function simulate(run: Run) {
  const moved = run.movedMs ?? (() => 0);
  const local = (trueMs: number) => trueMs - AHEAD_MS + moved(trueMs);
  let lastEndedMs = 1_800_000_000_000 - 5000;
  const reads = Array.from({ length: run.reads }, (_, i) => {
    const askedMs = run.afterLast
      ? lastEndedMs + 5000
      : 1_800_000_000_000 + i * 5000 + (run.lateMs?.(i) ?? 123);
    const roundTripMs = run.roundTripMs?.(i) ?? 80;
    lastEndedMs = askedMs + roundTripMs;
    const madeMs = askedMs + roundTripMs / 2;
    const ageMs = run.ageMs(i);
    const dateOfMs = run.kind === "rewrites-date" ? madeMs : madeMs - ageMs;
    const reading: ServerTimeReading = {
      dateMs: Math.floor(dateOfMs / 1000) * 1000,
      ageSeconds: Math.floor(ageMs / 1000),
      askedAtMs: local(askedMs),
      answeredAtMs: local(askedMs + roundTripMs),
    };
    return { reading, answeredMs: askedMs + roundTripMs };
  });
  const clocks: ServerClock[] = [];
  let held: ServerClock | undefined;
  for (const { reading } of reads) {
    held = serverClockAfter(held, reading);
    clocks.push(held);
  }
  const clockAt = (trueMs: number) =>
    clocks[reads.findLastIndex(({ answeredMs }) => answeredMs <= trueMs)];
  const errorAt = (trueMs: number) =>
    presentShownMs(clockAt(trueMs), local(trueMs)) - trueMs;
  const startMs = reads[0]?.answeredMs ?? 0;
  const endMs = (reads.at(-1)?.answeredMs ?? 0) + 60_000;
  let behindMs = 0;
  let aheadMs = -Infinity;
  let leapMs = 0;
  let headroomMs = Infinity;
  for (let ms = startMs; ms <= endMs; ms += 50) {
    const errorMs = errorAt(ms);
    behindMs = Math.min(behindMs, errorMs);
    aheadMs = Math.max(aheadMs, errorMs);
    const latestMs = latestServerPresentMs(clockAt(ms), local(ms));
    headroomMs = Math.min(headroomMs, (latestMs ?? Infinity) - ms);
    if (ms > startMs && Math.abs(moved(ms) - moved(ms - 50)) < 1) {
      leapMs = Math.max(leapMs, Math.abs(errorMs - errorAt(ms - 50)));
    }
  }
  return {
    clocks,
    readings: reads.map(({ reading }) => reading),
    errorAt,
    answeredMs: (i: number) => reads[i]?.answeredMs ?? 0,
    behindMs,
    aheadMs,
    leapMs,
    headroomMs,
  };
}

test("Cloudflare, as measured: a MISS with no Age, then Age 4 on nearly every read, leaves the present at Date", () => {
  // Rows of the measurement of 2026-11-17 (the Convex package's README,
  // "The cache measurement", series 8): Chrome on the staging site's page
  // reading the data host's file every 5 seconds. This computer's clock as
  // each request was made and as it was answered, the answer's Date and
  // its Age; a MISS has none.
  const rows: [number, number, string, number][] = [
    [1794906355173, 1794906355513, "09:05:55", 0], // MISS
    [1794906360167, 1794906360219, "09:06:00", 4], // UPDATING
    [1794906365166, 1794906365221, "09:06:05", 4],
    [1794906370168, 1794906370233, "09:06:10", 4],
    [1794906375169, 1794906375224, "09:06:15", 4],
    [1794906380167, 1794906380203, "09:06:20", 4],
    [1794906385166, 1794906385220, "09:06:25", 4],
    [1794906390168, 1794906390209, "09:06:30", 4],
    [1794906395167, 1794906395227, "09:06:35", 4],
    [1794906400168, 1794906400221, "09:06:40", 4],
    [1794906405169, 1794906405207, "09:06:45", 4],
    [1794906410168, 1794906410312, "09:06:50", 0], // MISS
    [1794906415168, 1794906415236, "09:06:55", 4],
  ];
  let held: ServerClock | undefined;
  const clocks = rows.map(([askedAtMs, answeredAtMs, time, ageSeconds]) => {
    held = serverClockAfter(held, {
      dateMs: Date.parse(`2026-11-17T${time}Z`),
      ageSeconds,
      askedAtMs,
      answeredAtMs,
    });
    return held;
  });
  // That computer's clock was 0.16 s behind the true time, so the server's
  // time less it was about 160 ms: the present must lie within the second
  // that Date drops, never ahead by the Age. The rule before took Date
  // plus Age, and ran 4 seconds ahead from the second read on.
  const trueAheadMs = 160;
  let last: number | undefined;
  for (let nowMs = 1794906355513; nowMs <= 1794906445236; nowMs += 50) {
    const clock = clocks.findLast(({ atMs }) => atMs <= nowMs);
    const errorMs = presentShownMs(clock, nowMs) - (nowMs + trueAheadMs);
    expect(errorMs).toBeGreaterThan(-800);
    expect(errorMs).toBeLessThanOrEqual(0);
    if (last !== undefined) {
      expect(Math.abs(errorMs - last)).toBeLessThanOrEqual(SMOOTH_MS);
    }
    last = errorMs;
    // The upper bound is never below the server's time, so a report of the
    // present is never refused.
    expect(clock?.highMs).toBeGreaterThanOrEqual(trueAheadMs);
  }
});

test("Age cycling 0, 1, 2, as with several viewers, leaves the present right behind either kind of cache", () => {
  for (const kind of ["rewrites-date", "keeps-date"] as const) {
    const run = simulate({
      kind,
      reads: 24,
      ageMs: (i) => (i % 3) * 1000 + 300,
    });
    // Behind a cache that keeps the origin's Date the bounds are let out
    // between its answers with Age 0, so the present falls back a little.
    expect(run.behindMs, kind).toBeGreaterThan(-1500);
    expect(run.aheadMs, kind).toBeLessThanOrEqual(0);
    expect(run.leapMs, kind).toBeLessThanOrEqual(SMOOTH_MS);
    expect(run.headroomMs, kind).toBeGreaterThanOrEqual(REPORT_LEEWAY_MS);
  }
});

test("behind a cache that keeps the origin's Date, with a growing Age, the present is behind until the bounds meet, and then catches up with no leap", () => {
  // One copy, 3 seconds old at the first read and older at each, then a
  // fresh one with Age 0, and then the copies after it.
  const ages = [3000, 8000, 13_000, 18_000, 0, 5000, 10_000];
  const run = simulate({
    kind: "keeps-date",
    reads: ages.length,
    ageMs: (i) => (ages[i] ?? 0) + 200,
  });
  // Behind by the least Age seen, the second Date drops and the letting
  // out, and never ahead; and a true report is never refused, though the
  // page shows less than it.
  const metMs = run.answeredMs(4);
  expect(run.errorAt(metMs - 1)).toBeLessThan(-3000);
  expect(run.errorAt(metMs - 1)).toBeGreaterThan(-4500);
  expect(run.aheadMs).toBeLessThanOrEqual(0);
  expect(run.leapMs).toBeLessThanOrEqual(SMOOTH_MS);
  expect(run.headroomMs).toBeGreaterThanOrEqual(REPORT_LEEWAY_MS);
  // From the fresh copy on it catches up at a fifth faster than real time,
  // the 3 seconds in 15, to within the seconds that Date and Age drop.
  expect(run.errorAt(metMs + 16_000)).toBeGreaterThan(-1500);
  expect(run.errorAt(metMs + 40_000)).toBeGreaterThan(-1500);
});

test("a viewer's clock set by seconds between reads moves the present with it only until the next read", () => {
  // Every read through a cache that rewrites Date, with Age 4 as measured,
  // or none on every third. Before the sixth read this computer's clock is
  // put a minute ahead; before the eleventh, half a minute back.
  const run = simulate({
    kind: "rewrites-date",
    reads: 16,
    ageMs: (i) => (i % 3 === 0 ? 0 : 4300),
    movedMs: (ms) =>
      ms < 1_800_000_000_000 + 24_500
        ? 0
        : ms < 1_800_000_000_000 + 49_500
          ? 60_000
          : 30_000,
  });
  // At each read after a clock was set, the present is the server's time
  // again, within the second Date drops: the page takes it at once.
  for (const i of [5, 10]) {
    const errorMs = run.errorAt(run.answeredMs(i));
    expect(errorMs, `read ${String(i)}`).toBeGreaterThan(-1000);
    expect(errorMs, `read ${String(i)}`).toBeLessThanOrEqual(0);
  }
});

test("after the bounds have narrowed, a clock moved by 100 to 300 ms never steps the present back, and one drifting 150 parts in a million is followed, by letting the bounds out", () => {
  // Answers with no Age, read at a fraction of a second that changes from
  // one read to the next and with round trips of 40 to 70 ms, narrow the
  // bounds to a few tenths of a second; so does the measured pattern. What
  // keeps a move from stepping the present back is the quarter second on
  // the upper bound, the letting out and the 2 seconds before a miss is
  // stepped, any two of them; what keeps a drifting clock's page from
  // running ahead is the letting out alone.
  const patterns = {
    "no Age": (): number => 0,
    "Cloudflare's": (i: number) => (i % 10 === 0 ? 0 : 4300),
  };
  const lateMs = (i: number) => (i * 389) % 1000;
  const roundTripMs = (i: number) => 40 + ((i * 17) % 31);
  const movedAtMs = 1_800_000_000_000 + 60_000;
  for (const [pattern, ageMs] of Object.entries(patterns)) {
    for (const byMs of [100, -100, 200, -200, 300, -300]) {
      const run = simulate({
        kind: "rewrites-date",
        reads: 40,
        ageMs,
        lateMs,
        roundTripMs,
        movedMs: (ms) => (ms < movedAtMs ? 0 : byMs),
      });
      const what = `${pattern}, moved ${String(byMs)} ms`;
      // The present jumps with this computer's clock, and then comes back
      // with no leap; it never falls behind by more than the second Date
      // drops.
      expect(run.leapMs, what).toBeLessThanOrEqual(SMOOTH_MS);
      expect(run.behindMs, what).toBeGreaterThan(-1300);
      expect(run.aheadMs, what).toBeLessThanOrEqual(Math.max(byMs, 0));
    }
    // 150 parts in a million, fast and slow, for ten minutes: 90 ms, which
    // the present follows, ahead by no more than a few milliseconds.
    for (const rate of [150e-6, -150e-6]) {
      const run = simulate({
        kind: "rewrites-date",
        reads: 120,
        ageMs,
        lateMs,
        roundTripMs,
        movedMs: (ms) => (ms - 1_800_000_000_000) * rate,
      });
      const what = `${pattern}, drifting ${String(rate)}`;
      expect(run.leapMs, what).toBeLessThanOrEqual(SMOOTH_MS);
      expect(run.behindMs, what).toBeGreaterThan(-1300);
      expect(run.aheadMs, what).toBeLessThanOrEqual(10);
    }
  }
});

test("a clock set 1.8 s forward is followed back at the catch-up rate when an answer misses, not at once", () => {
  // Cloudflare's measured pattern: no Age on every tenth answer, Age 4 on
  // the rest. After read 11, counting from 0, this computer's clock is put
  // 1.8 s ahead; the answers with Age 4 cannot show it, and the one with
  // none at read 20 misses the held bounds.
  const setAtMs = 1_800_000_000_000 + 57_000;
  const run = simulate({
    kind: "rewrites-date",
    reads: 30,
    ageMs: (i) => (i % 10 === 0 ? 0 : 4300),
    movedMs: (ms) => (ms < setAtMs ? 0 : 1800),
  });
  const missed = run.clocks[20];
  const reading = run.readings[20];
  expect(missed && reading && missed.lowMs).toBe(
    reading && readingBounds(reading).lowMs,
  );
  // The response's lower bound lies less than 2 s from what is shown, so
  // the present comes back at 0.8 times real time, with no leap, and is
  // no longer ahead ten seconds later.
  expect(run.leapMs).toBeLessThanOrEqual(SMOOTH_MS);
  expect(run.errorAt(run.answeredMs(20) - 1)).toBeGreaterThan(1500);
  expect(run.errorAt(run.answeredMs(20) + 10_000)).toBeLessThanOrEqual(0);
});

test("with a steady clock, read as the page reads, the present holds close behind the server's time at real time after its first catch-up", () => {
  // Reads 5 seconds after the last one ended, with round trips of 40 to
  // 70 ms, for ten minutes: the fraction of a second that Date drops walks
  // through the second, and the page meets every part of it.
  const roundTripMs = (i: number) => 40 + ((i * 17) % 31);
  for (const [pattern, ageMs] of Object.entries({
    "no Age": (): number => 0,
    "Cloudflare's": (i: number) => (i % 10 === 0 ? 0 : 4300),
  })) {
    const run = simulate({
      kind: "rewrites-date",
      reads: 118,
      ageMs,
      roundTripMs,
      afterLast: true,
    });
    // From three minutes on, once the first catch-up is over: within 150 ms
    // behind, never ahead; at real time apart from a fall of 2.5 ms at
    // each read and a rise of at most about 100 ms now and then, together
    // under 2% of the time. At a hundredth the present fell a second behind
    // and caught up every 100 seconds or so.
    const fromMs = run.answeredMs(0) + 180_000;
    const toMs = run.answeredMs(117);
    let sumMs = 0;
    let count = 0;
    let offRate = 0;
    let rise = 0;
    let largestRise = 0;
    let last = run.errorAt(fromMs);
    for (let ms = fromMs + 50; ms <= toMs; ms += 50) {
      const errorMs = run.errorAt(ms);
      expect(errorMs, pattern).toBeGreaterThan(-150);
      expect(errorMs, pattern).toBeLessThanOrEqual(0);
      sumMs += errorMs;
      count += 1;
      if (Math.abs(errorMs - last) > 0.01) offRate += 1;
      rise = errorMs > last + 0.01 ? rise + errorMs - last : 0;
      largestRise = Math.max(largestRise, rise);
      last = errorMs;
    }
    expect(-sumMs / count, pattern).toBeLessThan(100);
    expect(offRate / count, pattern).toBeLessThan(0.02);
    expect(largestRise, pattern).toBeLessThan(120);
  }
});

test("the bounds' allowances, the letting out and the catch-up are as stated", () => {
  const dateMs = 1_800_000_000_000;
  const asked = {
    dateMs,
    askedAtMs: dateMs - 600_100,
    answeredAtMs: dateMs - 600_000,
  };
  // No Age: one dropped second; an Age: a second for each of the two.
  expect(readingBounds({ ...asked, ageSeconds: 0 })).toEqual({
    lowMs: 600_000,
    highMs: 600_100 + 1000 + DATE_LATE_ALLOWED_MS,
  });
  expect(readingBounds({ ...asked, ageSeconds: 4 })).toEqual({
    lowMs: 600_000,
    highMs: 600_100 + 4000 + 2000 + DATE_LATE_ALLOWED_MS,
  });

  // Held bounds are let out by 500 parts in a million of the time since
  // the last response, each way, and never by more than 2 seconds.
  expect(CLOCK_DRIFT_ALLOWED).toBe(5e-4);
  const held: ServerClock = { lowMs: 0, highMs: 100, shownMs: 0, atMs: 0 };
  // A response whose bounds hold all of those, read at `atMs`.
  const wide = (atMs: number): ServerTimeReading => ({
    dateMs: atMs - 70_000,
    ageSeconds: 600,
    askedAtMs: atMs - 1,
    answeredAtMs: atMs,
  });
  expect(serverClockAfter(held, wide(5000))).toMatchObject({
    lowMs: -2.5,
    highMs: 102.5,
  });
  expect(serverClockAfter(held, wide(86_400_000))).toMatchObject({
    lowMs: -CLOCK_SET_MS,
    highMs: 100 + CLOCK_SET_MS,
  });

  // The present moves toward the lower bound at a fifth of real time, up or
  // down: 4 seconds in 20.
  const behind: ServerClock = {
    lowMs: 4000,
    highMs: 5000,
    shownMs: 0,
    atMs: 0,
  };
  expect(serverAheadShownMs(behind, 10_000)).toBe(2000);
  expect(serverAheadShownMs(behind, 20_000)).toBe(4000);
  expect(serverAheadShownMs({ ...behind, shownMs: 5000 }, 1000)).toBe(4800);
});
