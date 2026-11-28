import { expect, test } from "vitest";
import { missionClockParts } from "#lib/mission-clock-parts.js";

test("splits mission-clock times on either side of T-zero, rounding down", () => {
  const cases: [number, string][] = [
    [-600, "-0 00:10:00"],
    [-0.5, "-0 00:00:01"],
    [-0, "+0 00:00:00"],
    [0, "+0 00:00:00"],
    [0.5, "+0 00:00:00"],
    [139.9, "+0 00:02:19"],
    [86_399, "+0 23:59:59"],
    [86_400, "+1 00:00:00"],
    [-(3 * 7 * 86_400 + 3661), "-21 01:01:01"],
  ];
  for (const [seconds, expected] of cases) {
    const parts = missionClockParts(seconds);
    const pad = (value: number) => String(value).padStart(2, "0");
    const shown = `${parts.beforeTZero ? "-" : "+"}${String(parts.days)} ${pad(parts.hours)}:${pad(parts.minutes)}:${pad(parts.seconds)}`;
    expect(shown, `for ${String(seconds)} s`).toBe(expected);
  }
});

test("rejects a time that is not finite", () => {
  expect(() => missionClockParts(Number.NaN)).toThrow(RangeError);
});
