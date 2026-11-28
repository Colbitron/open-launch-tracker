/**
 * The present as a mission page knows it: the server's time, worked out
 * from the status file's responses, and carried between them by this
 * computer's clock. The viewer's clock is never taken as the time; it
 * only carries, from one response to the next, how far the server's time
 * lies from it.
 *
 * What one response says. A response has a `Date`, in whole seconds, and
 * where a cache answered it, an `Age`, in whole seconds too. A cache may
 * do either of two things with `Date`, and one response cannot tell which:
 *
 * - rewrite it, so that it is the time of the answer, whatever the copy's
 *   age. Cloudflare does: measured at one of its data centers on
 *   2026-11-17, a cached answer's `Date` was the time of the answer, at
 *   every `Age` from 4 to 173, and never later than the true time (the
 *   Convex package's README, "The cache measurement", "The result"). The
 *   time is then `Date`;
 * - keep the origin's, as HTTP's own rule for caches has it, so that the
 *   answer was made `Age` seconds after `Date`. The time is then `Date`
 *   plus `Age`.
 *
 * Another cache, or another of Cloudflare's data centers, may do either.
 * So one response puts the server's time less this computer's between two
 * bounds ({@link readingBounds}): no less than `Date` less the moment it
 * was read, and no more than `Date` plus `Age`, plus the seconds that the
 * two drop and {@link DATE_LATE_ALLOWED_MS}, less the moment it was asked
 * for.
 *
 * Across responses. While this computer's clock runs steady the server's
 * time less it does not change, so it lies within every response's bounds
 * at once: the page holds the overlap, which narrows with each response
 * ({@link serverClockAfter}): in simulation, with a steady clock and round
 * trips of 40 to 70 ms, to about 0.4 seconds wide on average with no
 * `Age`, and about 0.5 seconds with Cloudflare's measured answers, `Age` 4
 * but for one in ten with none. A clock does not run steady: it drifts,
 * and it is moved, by the network's time service or by hand, by a fraction
 * of a second or more. So at each response the held bounds are first let
 * out, each way, by 500 parts in a million of the time since the last
 * ({@link CLOCK_DRIFT_ALLOWED}), and never by more than
 * {@link CLOCK_SET_MS}. A response whose bounds still miss what is held
 * means that a clock was moved by more than that allows: the page then
 * holds that response's bounds alone.
 *
 * What is shown. The page's present tends to the lower bound, which is
 * right under a cache that rewrites `Date` and, while no clock is moved,
 * never ahead of the time under either kind: a page behind by a cache's
 * `Age` catches up as the bounds narrow, and a page ahead would show a
 * launch's events before they happen. It moves toward the lower bound at
 * most a fifth faster or slower than real time ({@link CATCH_UP_RATE}), so
 * that the mission clock and the vehicles never leap, whether the bound
 * moved up because the bounds narrowed or down because they were let out
 * or missed. Only where a response misses what is held, and its lower
 * bound lies more than {@link CLOCK_SET_MS} from what is shown, does the
 * present go there at once: a clock was set, and the page follows it as it
 * did before this rule.
 *
 * What it cannot see. A clock moved forward by less than the room between
 * the time and the upper bound is not seen as a miss: a quarter of a
 * second to a second and a quarter with no `Age`, by the fraction `Date`
 * drops, and `Age` plus about 2 seconds with one, so about 6 seconds
 * behind Cloudflare at the live cadence, where nearly every answer has
 * `Age` 4. The page is then ahead by as much as the clock was moved, and
 * comes back as the bounds are let out, 30 ms a minute, or sooner, at an
 * answer with no `Age` that misses.
 *
 * Judging a report. An outcome is from the future only if its time is
 * later than the upper bound and {@link REPORT_LEEWAY_MS}
 * ({@link latestServerPresentMs}), so that a true report is never refused
 * while the bounds are open.
 */
import type { ServerTime } from "#lib/published/read-file.js";

/** What one status file's response says of the server's time, and when. */
export interface ServerTimeReading extends ServerTime {
  /** This computer's clock as the request was made, in ms since the Unix epoch. */
  readonly askedAtMs: number;
  /** This computer's clock once the response was read. */
  readonly answeredAtMs: number;
}

/**
 * What the page holds of the server's time, as the server's time less this
 * computer's, in milliseconds.
 */
export interface ServerClock {
  /** The least it can be: the present the page tends to. */
  readonly lowMs: number;
  /** The most it can be: what a report's time is judged against. */
  readonly highMs: number;
  /** What the page showed as the last response was read. */
  readonly shownMs: number;
  /** This computer's clock as the last response was read. */
  readonly atMs: number;
}

/**
 * How much faster or slower than real time the present may run while it
 * moves toward the lower bound: a fifth. A page 4 seconds behind, from a
 * cache's `Age`, catches up in 20 seconds, its mission clock running at
 * 1.2 times real time, a second every 833 ms; a running replay runs at 1.2
 * times its speed meanwhile. Whether to catch up so, or to step at once,
 * is not yet decided (docs/spec/live-mode.md, "How it works").
 */
export const CATCH_UP_RATE = 0.2;

/**
 * How far the held bounds are let out, each way, for every millisecond of
 * this computer's clock between responses: 500 parts in a million, 2.5 ms
 * between two reads 5 seconds apart. The measuring computer's clock moved
 * at least 19 ms against `Date` in 171 s, 111 parts in a million; this is
 * 4.5 times that, so that a clock drifting so never leaves the lower bound
 * above the time, nor the present ahead of it.
 *
 * The trade. Letting the lower bound out makes the present fall back a
 * little at each read, and rise again when an answer whose `Date` dropped
 * less of its second comes: in simulation, with a steady clock, round trips
 * of 40 to 70 ms and reads 5 seconds after the last one ended, the present
 * is then 77 ms behind the server's time on average and 140 ms at most,
 * after its first catch-up, and rises by at most about 100 ms, about once
 * every two minutes. At a hundredth, as before, it fell back a second and
 * caught up at 1.2 times real time for 4 to 5 seconds, every 100 seconds or
 * so. Letting it out less is what leaves a clock moved forward by a fraction
 * of a second, which no response shows, seen slowly: the present comes back
 * at 30 ms a minute, so a set 300 ms forward leaves the page up to 270 ms
 * ahead for 2 to 7 minutes (25 seconds at a hundredth). Not letting it out
 * at all, and only the upper bound, removes the falls and rises entirely,
 * but such a page stayed ahead for the half hour simulated.
 */
export const CLOCK_DRIFT_ALLOWED = 5e-4;

/**
 * The most the held bounds are ever let out, each way, in milliseconds,
 * however long since the last response, as after a day in the background;
 * and how far from what is shown the lower bound of a response that misses
 * them must lie for the present to go there at once: 2 seconds. A clock
 * moved by less is followed at {@link CATCH_UP_RATE}, never stepped.
 */
export const CLOCK_SET_MS = 2000;

/**
 * How much later than `Date` and the seconds it drops the answer may have
 * been made, in milliseconds, for the upper bound: a quarter of a second.
 * The bound already counts the request's own time. Measured, the true time
 * an answer was in less its `Date` was at most 1,139 ms, on a request that
 * took 248 ms: within the bound with 109 ms to spare, where the check of
 * the measuring computer's clock was good to 70 ms. The quarter second
 * covers that, and a `Date` stamped before its answer was sent.
 */
export const DATE_LATE_ALLOWED_MS = 250;

/**
 * How far past the upper bound a report's time may lie and still not be
 * one from the future, in milliseconds. The server that writes the files
 * and the cache that answers for them are different machines, whose clocks
 * may lie a fraction of a second apart.
 */
export const REPORT_LEEWAY_MS = 1000;

/**
 * The bounds one response puts on the server's time less this computer's,
 * in milliseconds.
 *
 * The answer was made after the request was asked for and before it was
 * read. Its time is `Date` or later under either kind of cache, so the
 * server's time when it was read is at least `Date`. Its time is before
 * `Date` plus a second under a cache that rewrites `Date`, and before
 * `Date` plus `Age` plus two seconds under one that keeps the origin's,
 * since each of the two is in whole seconds, dropped; with
 * {@link DATE_LATE_ALLOWED_MS} besides. And the server's time when it was
 * asked for is earlier still.
 */
export function readingBounds(reading: ServerTimeReading): {
  lowMs: number;
  highMs: number;
} {
  const { dateMs, ageSeconds, askedAtMs, answeredAtMs } = reading;
  const droppedMs = ageSeconds > 0 ? 2000 : 1000;
  return {
    lowMs: dateMs - answeredAtMs,
    highMs:
      dateMs + ageSeconds * 1000 + droppedMs + DATE_LATE_ALLOWED_MS - askedAtMs,
  };
}

/**
 * What the page holds after a response: the overlap of the held bounds,
 * let out for the time since the last response, with the response's own;
 * or, where they miss, or nothing is held, the response's alone. What is
 * shown carries on from where it was, except at the first response, and
 * at one that misses by more than {@link CLOCK_SET_MS}, where it goes to
 * the response's lower bound at once.
 */
export function serverClockAfter(
  held: ServerClock | undefined,
  reading: ServerTimeReading,
): ServerClock {
  const read = readingBounds(reading);
  const atMs = reading.answeredAtMs;
  if (held === undefined) return { ...read, shownMs: read.lowMs, atMs };
  const shownMs = serverAheadShownMs(held, atMs);
  const letOutMs = Math.min(
    CLOCK_DRIFT_ALLOWED * Math.max(0, atMs - held.atMs),
    CLOCK_SET_MS,
  );
  const lowMs = Math.max(held.lowMs - letOutMs, read.lowMs);
  const highMs = Math.min(held.highMs + letOutMs, read.highMs);
  if (lowMs <= highMs) return { lowMs, highMs, shownMs, atMs };
  const set = Math.abs(read.lowMs - shownMs) > CLOCK_SET_MS;
  return { ...read, shownMs: set ? read.lowMs : shownMs, atMs };
}

/**
 * The server's time less this computer's, in milliseconds, that the page
 * shows at `nowMs` by this computer's clock: on its way from where it was
 * at the last response to the lower bound, at {@link CATCH_UP_RATE}. A
 * clock set back since then gives no time to move in.
 */
export function serverAheadShownMs(clock: ServerClock, nowMs: number): number {
  const roomMs = CATCH_UP_RATE * Math.max(0, nowMs - clock.atMs);
  const { shownMs, lowMs } = clock;
  return shownMs < lowMs
    ? Math.min(lowMs, shownMs + roomMs)
    : Math.max(lowMs, shownMs - roomMs);
}

/** The present the page shows, by the server's time where it is known. */
export function presentShownMs(
  clock: ServerClock | undefined,
  nowMs: number,
): number {
  return nowMs + (clock === undefined ? 0 : serverAheadShownMs(clock, nowMs));
}

/**
 * The latest the present can be, by the server's time, for the check of
 * the files: the upper bound, with {@link REPORT_LEEWAY_MS}. Undefined
 * until a response has said the server's time: this computer's clock
 * alone never judges a report, since a clock set wrong would refuse a
 * true one.
 */
export function latestServerPresentMs(
  clock: ServerClock | undefined,
  nowMs: number,
): number | undefined {
  return clock === undefined
    ? undefined
    : nowMs + clock.highMs + REPORT_LEEWAY_MS;
}
