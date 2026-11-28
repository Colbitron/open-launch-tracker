import { expect, test } from "vitest";
import {
  momentsWithEvents,
  timelineLength,
  timelineMargin,
} from "#lib/replay/timeline-length.js";

// The room is the length the timeline has on screen: 1358 CSS pixels on a
// screen 1440 wide, 350 on a phone 390 wide and 280 on one 320 wide.
const WIDE = 1358;
const PHONE = 350;
const SMALL_PHONE = 280;

const at = (seconds: readonly number[]) =>
  seconds.map((missionClockSeconds) => ({ missionClockSeconds }));

// The mission-clock times of Starlink Group 10-42's events, in seconds
// (data/missions/sl-10-42.json): 23 events at 21 moments.
const STARLINK = at([
  -2280, -2100, -2100, -960, -420, -60, -60, -45, -3, 0, 72, 146, 149, 156, 179,
  360, 382, 476, 499, 520, 3250, 3251, 3811,
]);

test("events in the same second count once, and only those inside the span", () => {
  const span = { startSeconds: -2280, endSeconds: 3811 };
  expect(momentsWithEvents(STARLINK, span)).toBe(21);
  // A replay span that starts later leaves the first three events out.
  expect(momentsWithEvents(STARLINK, { ...span, startSeconds: -1000 })).toBe(
    19,
  );
  expect(momentsWithEvents(at([12, 12.4, 13]), span)).toBe(2);
  expect(momentsWithEvents([], span)).toBe(0);
});

test("the timeline is 24 pixels long for each moment with an event, and the room's length where that is under 1.25 rooms", () => {
  // Starship Flight 15's 37 moments: 2.5 screens on a phone, and no
  // scrolling on a wide screen, where they already have room.
  expect(timelineLength(37, PHONE)).toBe(888);
  expect(timelineLength(37, SMALL_PHONE)).toBe(888);
  expect(timelineLength(37, WIDE)).toBe(WIDE);
  // Starlink Group 10-42's 21.
  expect(timelineLength(21, PHONE)).toBe(504);
  expect(timelineLength(21, WIDE)).toBe(WIDE);

  // It scrolls from 19 moments on a phone 390 wide, from 15 at 320 wide and
  // from 71 on a screen 1440 wide: one fewer is the room's length exactly,
  // not a few pixels more.
  expect(timelineLength(18, PHONE)).toBe(PHONE);
  expect(timelineLength(19, PHONE)).toBe(456);
  expect(timelineLength(14, SMALL_PHONE)).toBe(SMALL_PHONE);
  expect(timelineLength(15, SMALL_PHONE)).toBe(360);
  expect(timelineLength(70, WIDE)).toBe(WIDE);
  expect(timelineLength(71, WIDE)).toBe(1704);
  expect(timelineLength(0, PHONE)).toBe(PHONE);
});

test("it is never longer than the room squared over 24, and has no length before it is laid out", () => {
  // A rideshare with 218 moments: 5232 on a wide screen, and the limit on
  // a phone, 14.6 screens, which is reached at 213 moments.
  expect(timelineLength(218, WIDE)).toBe(5232);
  expect(timelineLength(218, PHONE)).toBe(5104);
  expect(timelineLength(212, PHONE)).toBe(5088);
  expect(timelineLength(5000, PHONE)).toBe(5104);
  // A room shorter than 24 has no part of it to show at a time.
  expect(timelineLength(40, 20)).toBe(20);
  expect(timelineLength(37, 0)).toBe(0);
});

test("the margin is 48 pixels, or an eighth of the room where that is less", () => {
  expect(timelineMargin(WIDE)).toBe(48);
  expect(timelineMargin(PHONE)).toBe(43.75);
  expect(timelineMargin(SMALL_PHONE)).toBe(35);
  expect(timelineMargin(0)).toBe(0);
});
