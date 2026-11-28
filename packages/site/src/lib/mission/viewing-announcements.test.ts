import { expect, test } from "vitest";
import {
  NOTHING_SEEN,
  VIEWING_SETTLES_MS,
  viewingNews,
} from "#lib/mission/viewing-announcements.js";
import type {
  ViewingNews,
  ViewingSeen,
} from "#lib/mission/viewing-announcements.js";

/**
 * Feeds readings at their times, letting the settle time run out where
 * the next comes later, as the component's timer does, and gathers what
 * is said.
 */
function heard(readings: readonly [number, ViewingSeen][]): ViewingNews[] {
  const said: ViewingNews[] = [];
  let state = NOTHING_SEEN;
  let due: number | undefined;
  const take = (reading: ViewingSeen | undefined, atMs: number) => {
    const { say, next, waitMs } = viewingNews(state, reading, atMs);
    state = next;
    if (say !== undefined) said.push(say);
    due = waitMs === undefined ? undefined : atMs + waitMs;
  };
  for (const [atMs, reading] of readings) {
    if (due !== undefined && due <= atMs) take(undefined, due);
    take(reading, atMs);
  }
  if (due !== undefined) take(undefined, due);
  return said;
}

test("a change of viewing is said once it holds, never the same way twice in a row", () => {
  // From a replay, the thumb is dragged across the live mark, which it
  // snaps to, back and forth, every 50 ms, and let go in a preview.
  const drag: [number, ViewingSeen][] = [
    [0, { viewing: "replay", seconds: 1200 }],
  ];
  for (let i = 1; i <= 12; i += 1) {
    drag.push([
      1000 + i * 50,
      i % 2 === 1
        ? { viewing: "live", seconds: 3600 }
        : { viewing: "preview", seconds: 3700 + i },
    ]);
  }
  expect(heard(drag)).toEqual(["preview"]);
  // And back across it, at once, into a replay; then to live, held.
  const back: [number, ViewingSeen][] = [
    ...drag,
    [3000, { viewing: "live", seconds: 3602 }],
    [3100, { viewing: "replay", seconds: 1300 }],
    [5000, { viewing: "live", seconds: 3605 }],
  ];
  expect(heard(back)).toEqual(["preview", "replay", "live"]);
  // Out of a preview and back into it before the settle time: nothing new.
  expect(
    heard([
      [0, { viewing: "preview", seconds: 5000 }],
      [1000, { viewing: "live", seconds: 3600 }],
      [1000 + VIEWING_SETTLES_MS - 1, { viewing: "preview", seconds: 5000 }],
    ]),
  ).toEqual(["preview"]);
  // A page that opens in a preview says so, one that opens live says
  // nothing, and live reaching a paused preview is said as that.
  expect(heard([[0, { viewing: "live", seconds: 3600 }]])).toEqual([]);
  expect(
    heard([
      [0, { viewing: "preview", seconds: 3605 }],
      [5000, { viewing: "replay", seconds: 3605 }],
    ]),
  ).toEqual(["preview", "live-reached-preview"]);
});
