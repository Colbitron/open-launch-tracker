import { describe, expect, test } from "vitest";
import {
  HOURLY_QUERY_INTERVAL_MS,
  LIVE_QUERY_INTERVAL_MS,
  liveWindowTZeroRange,
  MAX_REQUESTS_PER_HOUR,
  planLaunchLibrary2Fetches,
  QUERY_INTERVAL_MS,
  queryIntervalMs,
  requestsInLastHour,
  type NearLaunch,
  type QueryCadence,
} from "./cadence";
import type { LaunchLibrary2Query } from "./requests";

const T_ZERO = Date.parse("2026-11-20T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const notFinal: NearLaunch = { tZeroMs: T_ZERO, final: false };
const final: NearLaunch = { tZeroMs: T_ZERO, final: true };

describe("the Launch Library 2 cadence", () => {
  test.each([
    ["between missions", [notFinal], T_ZERO - 6 * HOUR, QUERY_INTERVAL_MS],
    [
      "as the live window opens, an hour before T-zero",
      [notFinal],
      T_ZERO - HOUR,
      LIVE_QUERY_INTERVAL_MS,
    ],
    [
      "a moment before it opens",
      [notFinal],
      T_ZERO - HOUR - 1,
      QUERY_INTERVAL_MS,
    ],
    [
      "before T-zero, a final status is not read for finality",
      [final],
      T_ZERO - MINUTE,
      LIVE_QUERY_INTERVAL_MS,
    ],
    [
      "after T-zero, no final status yet",
      [notFinal],
      T_ZERO + HOUR,
      LIVE_QUERY_INTERVAL_MS,
    ],
    [
      "a final status at T+2 h: back to twice a day",
      [final],
      T_ZERO + 2 * HOUR,
      QUERY_INTERVAL_MS,
    ],
    [
      "a final status with a landing's result still due: hourly",
      [{ ...final, landingDue: true }],
      T_ZERO + 23 * HOUR,
      HOURLY_QUERY_INTERVAL_MS,
    ],
    [
      "a moment before 3 hours after T-zero, none final",
      [notFinal],
      T_ZERO + 3 * HOUR - 1,
      LIVE_QUERY_INTERVAL_MS,
    ],
    [
      "none final by T+3 h: hourly",
      [notFinal],
      T_ZERO + 3 * HOUR,
      HOURLY_QUERY_INTERVAL_MS,
    ],
    [
      "none final at T+47 h: still hourly",
      [notFinal],
      T_ZERO + 47 * HOUR,
      HOURLY_QUERY_INTERVAL_MS,
    ],
    [
      "none final by T+48 h: given up, twice a day",
      [notFinal],
      T_ZERO + 48 * HOUR,
      QUERY_INTERVAL_MS,
    ],
    [
      "an hourly launch and another's live window: the faster",
      [notFinal, { tZeroMs: T_ZERO + 5 * HOUR, final: false }],
      T_ZERO + 4.5 * HOUR,
      LIVE_QUERY_INTERVAL_MS,
    ],
    ["with no launch known", [], T_ZERO, QUERY_INTERVAL_MS],
  ])("%s", (_, launches, nowMs, intervalMs) => {
    expect(queryIntervalMs(launches, nowMs)).toBe(intervalMs);

    // The planner reads only the launches in this range: it holds the
    // launch whenever it paces the queries faster than twice a day.
    const range = liveWindowTZeroRange(nowMs);
    const read = launches.filter(
      ({ tZeroMs }) => tZeroMs > range.afterMs && tZeroMs <= range.untilMs,
    );
    if (intervalMs !== QUERY_INTERVAL_MS)
      expect(read.length).toBeGreaterThan(0);
    expect(queryIntervalMs(read, nowMs)).toBe(intervalMs);

    // Outside a live window, both queries last scheduled half an hour ago
    // are not due again. Inside one, the slots decide (below).
    if (intervalMs === LIVE_QUERY_INTERVAL_MS) return;
    const lastScheduledAt = nowMs - 30 * MINUTE;
    const planned = planLaunchLibrary2Fetches({
      nowMs,
      queries: {
        upcoming: { lastScheduledAt, lastTriedAt: null, notBefore: null },
        previous: { lastScheduledAt, lastTriedAt: null, notBefore: null },
      },
      requestTimes: [],
      launches: read,
    });
    expect(planned).toEqual([]);
  });

  test("two days planned every 5 minutes never pass the hourly limit, and stop a day after T-zero", () => {
    // A launch that never reaches a final status, and another whose live
    // window opens during the first one's hourly turns: the most the new
    // cadence asks. Each request is counted as made when planned.
    const second = T_ZERO + 6 * HOUR;
    const queries: Record<LaunchLibrary2Query, QueryCadence> = {
      upcoming: { lastScheduledAt: null, lastTriedAt: null, notBefore: null },
      previous: { lastScheduledAt: null, lastTriedAt: null, notBefore: null },
    };
    const requestTimes: number[] = [];
    let most = 0;
    for (
      let nowMs = T_ZERO - 2 * HOUR;
      nowMs < T_ZERO + 72 * HOUR;
      nowMs += 5 * MINUTE
    ) {
      const launches: NearLaunch[] = [
        { tZeroMs: T_ZERO, final: false },
        // The second reaches a final status 2 hours after its T-zero.
        { tZeroMs: second, final: nowMs >= second + 2 * HOUR },
      ];
      const range = liveWindowTZeroRange(nowMs);
      const planned = planLaunchLibrary2Fetches({
        nowMs,
        queries,
        requestTimes,
        launches: launches.filter(
          ({ tZeroMs }) => tZeroMs > range.afterMs && tZeroMs <= range.untilMs,
        ),
      });
      for (const { query, atMs } of planned) {
        queries[query].lastScheduledAt = nowMs;
        queries[query].lastTriedAt = atMs;
        requestTimes.push(atMs);
      }
      most = Math.max(most, requestsInLastHour(requestTimes, nowMs));
    }
    expect(most).toBeLessThanOrEqual(MAX_REQUESTS_PER_HOUR);
    const between = (fromMs: number, untilMs: number) =>
      requestTimes.filter((at) => at >= fromMs && at < untilMs).length;
    // Hourly, two queries, from T+3 h to the second launch's window.
    expect(between(T_ZERO + 3 * HOUR, T_ZERO + 5 * HOUR)).toBe(4);
    // Hourly again after the second launch's final status, to T+48 h.
    expect(between(second + 3 * HOUR, T_ZERO + 48 * HOUR)).toBe(78);
    // Given up: twice a day from then, so at most 4 in the next day.
    expect(between(T_ZERO + 48 * HOUR, T_ZERO + 72 * HOUR)).toBeLessThanOrEqual(
      4,
    );
  });
});

/**
 * The planner every 5 minutes on the five-minute marks, as the cron job
 * runs it, from `fromMs` to `untilMs`, for one launch at `tZeroMs` whose
 * status turns final at `finalAtMs`, known only to a read started after
 * it. `plan` is the planner; each request is counted as made when
 * planned.
 */
function simulate(
  plan: typeof planLaunchLibrary2Fetches,
  tZeroMs: number,
  finalAtMs: number,
  fromMs: number,
  untilMs: number,
): { requestTimes: number[]; most: number } {
  const queries: Record<LaunchLibrary2Query, QueryCadence> = {
    upcoming: { lastScheduledAt: null, lastTriedAt: null, notBefore: null },
    previous: { lastScheduledAt: null, lastTriedAt: null, notBefore: null },
  };
  const requestTimes: number[] = [];
  let most = 0;
  for (let nowMs = fromMs; nowMs < untilMs; nowMs += 5 * MINUTE) {
    const range = liveWindowTZeroRange(nowMs);
    const launches =
      tZeroMs > range.afterMs && tZeroMs <= range.untilMs
        ? [
            {
              tZeroMs,
              final: requestTimes.some((at) => at >= finalAtMs && at < nowMs),
            },
          ]
        : [];
    for (const { query, atMs } of plan({
      nowMs,
      queries,
      requestTimes,
      launches,
    })) {
      queries[query].lastScheduledAt = nowMs;
      queries[query].lastTriedAt = atMs;
      requestTimes.push(atMs);
    }
    most = Math.max(most, requestsInLastHour(requestTimes, nowMs));
  }
  return { requestTimes, most };
}

/** The planner as it was before the live reads were anchored to T-zero: 30 minutes after the last schedule. */
const unanchored: typeof planLaunchLibrary2Fetches = (input) => {
  const intervalMs = queryIntervalMs(input.launches, input.nowMs);
  const left =
    MAX_REQUESTS_PER_HOUR - requestsInLastHour(input.requestTimes, input.nowMs);
  return (["upcoming", "previous"] as const)
    .filter((query) => {
      const last = input.queries[query].lastScheduledAt;
      return (
        last === null ||
        last > input.nowMs ||
        input.nowMs - last >= intervalMs - 5_000
      );
    })
    .slice(0, Math.max(0, left))
    .map((query, index) => ({
      query,
      atMs: input.nowMs + index * 30_000,
    }));
};

describe("live reads anchored to T-zero", () => {
  test("a T-zero of 12:16:00 gives a read between 12:18:00 and 12:23:00", () => {
    const tZeroMs = Date.parse("2026-11-22T12:16:00Z");
    const { requestTimes } = simulate(
      planLaunchLibrary2Fetches,
      tZeroMs,
      Infinity,
      Date.parse("2026-11-22T06:00:00Z"),
      tZeroMs + HOUR,
    );
    expect(
      requestTimes
        .filter(
          (at) =>
            at >= Date.parse("2026-11-22T12:18:00Z") &&
            at <= Date.parse("2026-11-22T12:23:00Z"),
        )
        .map((at) => new Date(at).toISOString()),
    ).toEqual(["2026-11-22T12:20:00.000Z", "2026-11-22T12:20:45.000Z"]);
  });

  test("at every phase, no more requests a launch than 30 minutes after the last schedule made, never more than 6 an hour, and a read 2 to 7 minutes after T-zero", () => {
    let fewer = 0;
    let runs = 0;
    // T-zeros at seconds across the planner's five minutes; the twice-a-day
    // turns at every quarter hour of their 12 hours; a final status an
    // hour after T-zero, at USSF-317's 2 hours 5 minutes, or never.
    for (const offsetMs of [0, 61_000, 119_000, 299_000]) {
      const tZeroMs = T_ZERO + offsetMs;
      for (const finalAfterMs of [HOUR, 125 * MINUTE, Infinity]) {
        for (let phase = 0; phase < 12 * HOUR; phase += 15 * MINUTE) {
          const fromMs = T_ZERO - 12 * HOUR - phase;
          const untilMs = T_ZERO + 25 * HOUR;
          const finalAtMs = tZeroMs + finalAfterMs;
          const anchored = simulate(
            planLaunchLibrary2Fetches,
            tZeroMs,
            finalAtMs,
            fromMs,
            untilMs,
          );
          const before = simulate(
            unanchored,
            tZeroMs,
            finalAtMs,
            fromMs,
            untilMs,
          );
          runs += 1;
          expect(anchored.requestTimes.length).toBeLessThanOrEqual(
            before.requestTimes.length,
          );
          if (anchored.requestTimes.length < before.requestTimes.length)
            fewer += 1;
          expect(anchored.most).toBeLessThanOrEqual(MAX_REQUESTS_PER_HOUR);
          expect(
            anchored.requestTimes.some(
              (at) => at >= tZeroMs + 2 * MINUTE && at < tZeroMs + 7 * MINUTE,
            ),
          ).toBe(true);
        }
      }
    }
    expect(runs).toBe(576);
    expect(fewer).toBeGreaterThan(0);
  });
});
