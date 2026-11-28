import { expect, test } from "vitest";
import {
  EDGE_ROOMS_A_SECOND,
  edgeScrollSpeed,
  isTap,
  overviewBox,
  pressDoes,
  startForBox,
  wheelStart,
} from "#lib/replay/timeline-pointer.js";

// A phone 390 wide: a room of 350 CSS pixels, with a margin of 43.75 at
// each edge of the part in view, and Starship Flight 15's timeline of 888.
const ROOM = 350;
const MARGIN = 43.75;
const LENGTH = 888;
const FASTEST = ROOM * EDGE_ROOMS_A_SECOND;

test("a dragged thumb scrolls the timeline only from inside a margin, faster the nearer the edge", () => {
  // Clear of both margins, and on a margin's inner edge: nothing.
  expect(edgeScrollSpeed(175, ROOM, MARGIN)).toBe(0);
  expect(edgeScrollSpeed(MARGIN, ROOM, MARGIN)).toBe(0);
  expect(edgeScrollSpeed(ROOM - MARGIN, ROOM, MARGIN)).toBe(0);
  // Half-way into a margin, half as fast as it goes, toward that side.
  expect(edgeScrollSpeed(ROOM - MARGIN / 2, ROOM, MARGIN)).toBe(FASTEST / 2);
  expect(edgeScrollSpeed(MARGIN / 2, ROOM, MARGIN)).toBe(-FASTEST / 2);
  // At the edge and past it: 1.5 rooms a second, and no faster.
  expect(edgeScrollSpeed(ROOM, ROOM, MARGIN)).toBe(FASTEST);
  expect(edgeScrollSpeed(ROOM + 200, ROOM, MARGIN)).toBe(FASTEST);
  expect(edgeScrollSpeed(-200, ROOM, MARGIN)).toBe(-FASTEST);
});

test("an up-and-down wheel scrolls the timeline while there is more that way, and is left to the page once there is not", () => {
  const max = LENGTH - ROOM;
  const down = { deltaX: 0, deltaY: 100, unitPx: 1 };
  const up = { deltaX: 0, deltaY: -100, unitPx: 1 };
  expect(wheelStart(down, 0, max)).toBe(100);
  expect(wheelStart(down, max - 30, max)).toBe(max);
  expect(wheelStart(down, max, max)).toBeUndefined();
  expect(wheelStart(up, 0, max)).toBeUndefined();
  expect(wheelStart(up, 60, max)).toBe(0);
  // A wheel that counts lines, three to a notch.
  expect(wheelStart({ deltaX: 0, deltaY: 3, unitPx: 16 }, 0, max)).toBe(48);
  // A sideways turn is the browser's own.
  expect(wheelStart({ deltaX: 80, deltaY: 10, unitPx: 1 }, 0, max)).toBe(
    undefined,
  );
});

test("the overview's box is the part in view at the room's length, and puts the timeline where it is dragged to", () => {
  // Flight 15 on a phone: 350 of 888 are in view, 138 of the overview's 350.
  const box = overviewBox(269, LENGTH, ROOM);
  expect(box.start).toBeCloseTo(106.02, 2);
  expect(box.size).toBeCloseTo(137.95, 2);
  expect(startForBox(box.start, LENGTH, ROOM)).toBeCloseTo(269, 6);
  // Dragged past an end of the overview, the timeline is at its own end.
  expect(startForBox(-40, LENGTH, ROOM)).toBe(0);
  expect(startForBox(340, LENGTH, ROOM)).toBe(LENGTH - ROOM);
  // On the longest timeline the rule allows, the box is as wide as a target.
  expect(overviewBox(0, 5104, ROOM).size).toBeCloseTo(24, 1);
});

test("a mouse presses or drags anywhere; a finger taps a place or drags the thumb by its hold", () => {
  // The thumb's own width is 16 CSS pixels and its hold for a finger 44.
  const reach = { thumbHalf: 8, holdHalf: 22 };
  expect(pressDoes("mouse", 5, reach)).toBe("takes-thumb");
  expect(pressDoes("mouse", -15, reach)).toBe("moves-thumb");
  expect(pressDoes("touch", -15, reach)).toBe("takes-thumb");
  expect(pressDoes("touch", 22, reach)).toBe("takes-thumb");
  // Anywhere else a finger may be tapping, or starting a swipe.
  expect(pressDoes("touch", 60, reach)).toBe("may-tap");
  expect(pressDoes("pen", 60, reach)).toBe("may-tap");
  expect(isTap({ x: 100, y: 20 }, { x: 106, y: 24 })).toBe(true);
  expect(isTap({ x: 100, y: 20 }, { x: 112, y: 20 })).toBe(false);
});
