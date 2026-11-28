// The builder's point times (`pointTimes`): every time between the ends on
// a whole millisecond, no step over the spacing, and the one more step an
// end between milliseconds can ask for. Lasting tests.

import { expect, test } from "vitest";
import { pointTimes } from "./flight";

/** Whether a time is a whole number of milliseconds, to floating point. */
const onWholeMillisecond = (seconds: number) =>
  Math.abs(seconds * 1000 - Math.round(seconds * 1000)) < 1e-6;

test("point times between whole-millisecond ends are whole milliseconds, as even as they allow, in the fewest steps", () => {
  // 7 s in steps of at most 2 s is four steps of 1.75 s.
  expect(pointTimes(10, 17)).toEqual([10, 11.75, 13.5, 15.25, 17]);
  // A third of 0.01 s is no whole millisecond: 3, 4 and 3.
  expect(pointTimes(1, 1.01, 0.004)).toEqual([1, 1.003, 1.007, 1.01]);
});

test("an end between milliseconds that would leave the step next to it over the spacing takes one more step", () => {
  // In three steps the times would be 0, 2 and 3.999 s, the last the
  // nearest millisecond to 3.999467 s, and the last step, 2.0002 s, over
  // the 2 s spacing; so there are four.
  const times = pointTimes(0, 5.9992);
  expect(times).toEqual([0, 1.5, 3, 4.499, 5.9992]);
  // A start between milliseconds too, as from a capsule's drogues' opening
  // to its mains': 5.9997 s from 100.0006 s, where three steps would start
  // with one of 2.0004 s and end with one of 2.0003 s.
  const between = pointTimes(100.0006, 106.0003);
  expect(between).toHaveLength(5);
  expect(between[0]).toBe(100.0006);
  expect(between.at(-1)).toBe(106.0003);
  for (const [index, time] of between.entries()) {
    if (index === 0) continue;
    expect(time - (between[index - 1] ?? time)).toBeLessThanOrEqual(2 + 1e-6);
    expect(time - (between[index - 1] ?? time)).toBeGreaterThan(0);
    if (index < between.length - 1) {
      expect(onWholeMillisecond(time)).toBe(true);
    }
  }
});

test("a spacing under a millisecond is refused", () => {
  expect(() => pointTimes(0, 1, 0.0005)).toThrow(RangeError);
});
