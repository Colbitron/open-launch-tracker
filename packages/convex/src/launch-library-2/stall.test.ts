import { describe, expect, test } from "vitest";
import {
  findStall,
  LIVE_STALL_MS,
  liveWindowOpenedAt,
  MAX_WATCH_GAP_MS,
  SETTLE_MS,
  STALL_MS,
  watchStep,
  watchTimeAfter,
} from "./stall";

const NOW = Date.parse("2026-11-20T12:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const tried = (agoMs: number, notBefore: number | null = null) => ({
  lastTriedAt: NOW - agoMs,
  notBefore,
});

describe("what counts as a Launch Library 2 stall", () => {
  test("the limits are the project's starting values: one turn missed, between missions and inside a live window", () => {
    expect(STALL_MS).toBe(13 * HOUR);
    expect(LIVE_STALL_MS).toBe(45 * MINUTE);
    expect(SETTLE_MS).toBe(10 * MINUTE);
    expect(MAX_WATCH_GAP_MS).toBe(15 * MINUTE);
  });

  const base = {
    nowMs: NOW,
    fetchingOn: true,
    stopped: false,
    liveWindow: null,
    onSince: NOW - 30 * HOUR,
    queries: { upcoming: tried(HOUR), previous: tried(HOUR) },
  };
  test.each([
    ["both tried an hour ago, between missions", {}, "fine"],
    [
      "previous not tried for just over 13 hours",
      { queries: { upcoming: tried(HOUR), previous: tried(STALL_MS + 1) } },
      "stalled",
    ],
    [
      "previous not tried for exactly 13 hours",
      { queries: { upcoming: tried(HOUR), previous: tried(STALL_MS) } },
      "fine",
    ],
    [
      "never tried",
      {
        queries: {
          upcoming: tried(HOUR),
          previous: { lastTriedAt: null, notBefore: null },
        },
      },
      "stalled",
    ],
    [
      "fetching off",
      {
        fetchingOn: false,
        queries: {
          upcoming: tried(2 * STALL_MS),
          previous: tried(2 * STALL_MS),
        },
      },
      "notWatched",
    ],
    [
      "a stop in place",
      {
        stopped: true,
        queries: {
          upcoming: tried(2 * STALL_MS),
          previous: tried(2 * STALL_MS),
        },
      },
      "notWatched",
    ],
    [
      "previous waits for a Retry-After that ends in a minute",
      {
        queries: {
          upcoming: tried(HOUR),
          previous: tried(STALL_MS + 1, NOW + MINUTE),
        },
      },
      "fine",
    ],
    [
      "a not-before time further ahead than any Retry-After honored, left by a clock that jumped back, does not hold it",
      {
        queries: {
          upcoming: tried(HOUR),
          previous: tried(STALL_MS + 1, NOW + 2 * HOUR),
        },
      },
      "stalled",
    ],
    [
      "inside a live window open 2 hours, tried an hour ago",
      { liveWindow: { openedAt: NOW - 2 * HOUR, seenSince: NOW - 2 * HOUR } },
      "stalled",
    ],
    [
      "inside a live window open 2 hours, tried 45 minutes ago",
      {
        liveWindow: { openedAt: NOW - 2 * HOUR, seenSince: NOW - 2 * HOUR },
        queries: {
          upcoming: tried(LIVE_STALL_MS),
          previous: tried(LIVE_STALL_MS),
        },
      },
      "fine",
    ],
    [
      "inside a live window open 45 minutes, last tried hours before it opened",
      {
        liveWindow: {
          openedAt: NOW - LIVE_STALL_MS,
          seenSince: NOW - LIVE_STALL_MS,
        },
        queries: { upcoming: tried(6 * HOUR), previous: tried(6 * HOUR) },
      },
      "fine",
    ],
    [
      "inside a live window open 2 hours but first seen open 30 minutes ago, as when an answer brings a launch forward, previous last tried 6 hours ago",
      {
        liveWindow: { openedAt: NOW - 2 * HOUR, seenSince: NOW - 30 * MINUTE },
        queries: { upcoming: tried(MINUTE), previous: tried(6 * HOUR) },
      },
      "settling",
    ],
    [
      "past the limit, with fetching seen on for less than 10 minutes",
      {
        onSince: NOW - SETTLE_MS + 1,
        queries: {
          upcoming: tried(2 * STALL_MS),
          previous: tried(2 * STALL_MS),
        },
      },
      "settling",
    ],
    [
      "past the limit, with fetching seen on for 10 minutes",
      {
        onSince: NOW - SETTLE_MS,
        queries: {
          upcoming: tried(2 * STALL_MS),
          previous: tried(2 * STALL_MS),
        },
      },
      "stalled",
    ],
  ] as const)("%s: %s", (_, change, kind) => {
    expect(findStall({ ...base, ...change }).kind).toBe(kind);
  });

  test("the alert names each query that stalled and the limit it passed", () => {
    const finding = findStall({
      ...base,
      liveWindow: { openedAt: NOW - 2 * HOUR, seenSince: NOW - 2 * HOUR },
      queries: { upcoming: tried(14 * HOUR), previous: tried(HOUR) },
    });
    expect(finding).toEqual({
      kind: "stalled",
      queries: ["upcoming", "previous"],
      reason:
        "Launch Library 2 upcoming SpaceX launches has not been tried in over 13 hours; Launch Library 2 previous SpaceX launches has not been tried in over 45 minutes inside a live window, while fetching is on and the source is not stopped. The planner may not be running, or the job may fail before it records a try: see the deployment's logs.",
    });
  });

  test("a query held back only because the watch saw the live window open late is settling, not fine, and the reason says until when", () => {
    expect(
      findStall({
        ...base,
        liveWindow: { openedAt: NOW - 2 * HOUR, seenSince: NOW - 30 * MINUTE },
        queries: { upcoming: tried(MINUTE), previous: tried(6 * HOUR) },
      }),
    ).toEqual({
      kind: "settling",
      reason:
        "Launch Library 2 previous SpaceX launches has not been tried in over 45 minutes inside a live window that opened at 2026-11-20T10:00:00.000Z, but the limit there is counted from when this watch first saw the window open, 2026-11-20T11:30:00.000Z, and the planner may not have run since. Nothing is called a stall before 2026-11-20T12:15:00.000Z.",
    });
  });

  test("the watch goes on from runs at most 15 minutes apart, and starts again after a longer gap; so does the time it has seen a live window", () => {
    const start = watchTimeAfter(null, NOW, false);
    expect(start).toEqual({ watchingSince: NOW, lastWatchedAt: NOW });
    const later = NOW + MAX_WATCH_GAP_MS;
    expect(watchTimeAfter(start, later, false)).toEqual({
      watchingSince: NOW,
      lastWatchedAt: later,
    });
    expect(watchTimeAfter(start, later + 1, false)).toEqual({
      watchingSince: later + 1,
      lastWatchedAt: later + 1,
    });
    const seen = watchTimeAfter(start, later, true);
    expect(seen.liveWindowSeenSince).toBe(later);
    expect(watchTimeAfter(seen, later + MINUTE, true)).toEqual({
      watchingSince: NOW,
      lastWatchedAt: later + MINUTE,
      liveWindowSeenSince: later,
    });
    expect(
      watchTimeAfter(seen, later + MAX_WATCH_GAP_MS + 1, true)
        .liveWindowSeenSince,
    ).toBe(later + MAX_WATCH_GAP_MS + 1);
    expect(watchTimeAfter(seen, later + MINUTE, false)).not.toHaveProperty(
      "liveWindowSeenSince",
    );
  });

  test("a stall ends only once every query it named, the one that joined it as well, has been tried since it was raised", () => {
    const window = { openedAt: NOW - 2 * HOUR, seenSince: NOW - 2 * HOUR };
    const step = (
      open: Parameters<typeof watchStep>[0],
      atMs: number,
      liveWindow: typeof window | null,
      upcomingAt: number,
      previousAt: number,
    ) => {
      const queries = {
        upcoming: { lastTriedAt: upcomingAt, notBefore: null },
        previous: { lastTriedAt: previousAt, notBefore: null },
      };
      const finding = findStall({
        ...base,
        nowMs: atMs,
        liveWindow,
        queries,
      });
      return watchStep(open, finding, queries, atMs);
    };
    // upcoming untried for 14 hours: a stall opens on it alone.
    const raised = step(null, NOW, window, NOW - 14 * HOUR, NOW - 10 * MINUTE);
    expect(raised.alert?.kind).toBe("stalled");
    expect(raised.open?.queries).toEqual(["upcoming"]);
    // previous passes the live limit too: it joins, and nothing is raised.
    const t1 = NOW + HOUR;
    const joined = step(
      raised.open,
      t1,
      window,
      NOW - 14 * HOUR,
      NOW - 10 * MINUTE,
    );
    expect(joined).toEqual({
      open: { raisedAt: NOW, queries: ["upcoming", "previous"] },
      alert: null,
    });
    // upcoming is tried, and the window closes, so nothing is found
    // stalled; but previous has not been tried since: the stall stays open.
    const t2 = t1 + 5 * MINUTE;
    const half = step(joined.open, t2, null, t1 + MINUTE, NOW - 10 * MINUTE);
    expect(half).toEqual({ open: joined.open, alert: null });
    // previous is tried: recovered, once.
    const t3 = t2 + 5 * MINUTE;
    const ended = step(half.open, t3, null, t1 + MINUTE, t2 + MINUTE);
    expect(ended.open).toBeNull();
    expect(ended.alert?.kind).toBe("recovered");
    expect(
      step(ended.open, t3 + 5 * MINUTE, null, t1 + MINUTE, t2 + MINUTE).alert,
    ).toBeNull();
  });

  test("a live window is the planner's: from an hour before T-zero to a final status or 3 hours after, the earliest opening where several hold", () => {
    const tZero = NOW + 30 * MINUTE;
    const open = (tZeroMs: number, final = false) => ({ tZeroMs, final });
    expect(liveWindowOpenedAt([open(tZero)], NOW)).toBe(tZero - HOUR);
    expect(liveWindowOpenedAt([open(tZero), open(tZero + HOUR)], NOW)).toBe(
      tZero - HOUR,
    );
    expect(liveWindowOpenedAt([open(NOW + HOUR + 1)], NOW)).toBeNull();
    expect(liveWindowOpenedAt([open(NOW - 3 * HOUR)], NOW)).toBeNull();
    // A final status closes it, after T-zero.
    expect(liveWindowOpenedAt([open(NOW - HOUR, true)], NOW)).toBeNull();
    expect(liveWindowOpenedAt([open(NOW - HOUR)], NOW)).toBe(NOW - 2 * HOUR);
  });
});
