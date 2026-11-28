import { expect, test } from "vitest";
import {
  createTimelineScale,
  steppedSeconds,
  TIMELINE_SCALE_KINDS,
  timelineStepForKey,
} from "#lib/replay/timeline-scale.js";

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86_400;

// The mission-clock times of Starship Flight 15's events, in seconds
// (data/missions/starship-flight-15.json): 50 minutes of countdown, an
// ascent of eight minutes, a coast of 19 hours and a landing.
const FLIGHT_15 = [
  -3000, -2133, -2130, -2112, -2111, -1300, -170, -130, -30, -17, -3, 0, 58,
  139, 141, 146, 182, 370, 395, 489, 1570, 1590, 2101, 4660, 5266, 26_135,
  74_515, 77_757, 77_767, 79_846, 80_974, 81_013, 81_136, 81_138, 81_146,
  81_153, 81_154,
];

// The four lengths of mission the timeline must serve. Flight 15 is real.
// THE OTHER THREE ARE INVENTED for these tests: round times of the kind such
// a mission has, not any mission's record, and never to be published.
const MISSIONS = [
  {
    name: "invented: a launch of an hour, ending with a deployment",
    span: { startSeconds: -38 * MINUTE, endSeconds: 64 * MINUTE + 31 },
    events: [
      -38 * MINUTE,
      -3,
      0,
      72,
      145,
      149,
      496,
      54 * MINUTE,
      64 * MINUTE + 31,
    ],
  },
  {
    name: "Starship Flight 15, 22.5 hours",
    span: { startSeconds: -3000, endSeconds: 81_154 },
    events: FLIGHT_15,
  },
  {
    name: "invented: a Moon mission of 26 days, ending with a splashdown",
    span: { startSeconds: -40 * MINUTE, endSeconds: 25 * DAY + 39_180 },
    events: [
      -40 * MINUTE,
      0,
      132,
      484,
      496,
      2 * HOUR,
      5 * DAY,
      19 * DAY,
      25 * DAY + 39_180 - 20 * MINUTE,
      25 * DAY + 39_180,
    ],
  },
  {
    name: "invented: a telescope followed for five years after it arrives",
    span: { startSeconds: -50 * MINUTE, endSeconds: 5 * 365.25 * DAY },
    events: [-50 * MINUTE, 0, 150, 510, 4 * HOUR, 12 * DAY, 30 * DAY],
  },
];

test("every scale puts the ends at the ends, keeps the order and maps both ways", () => {
  for (const { name, span, events } of MISSIONS) {
    const length = span.endSeconds - span.startSeconds;
    // Moments all along the span, crowded towards both ends, where the
    // compressed scale changes fastest, with every event among them.
    const moments = new Set(events);
    for (let power = 0; power <= 1; power += 1 / 64) {
      const reach = Math.pow(length, power);
      moments.add(Math.min(span.startSeconds + reach, span.endSeconds));
      moments.add(Math.max(span.endSeconds - reach, span.startSeconds));
      moments.add(Math.min(reach, span.endSeconds));
    }
    const inOrder = [...moments].sort((a, b) => a - b);
    for (const kind of TIMELINE_SCALE_KINDS) {
      const scale = createTimelineScale(kind, span, events);
      const context = `${kind}, ${name}`;
      expect(scale.placeOf(span.startSeconds), context).toBe(0);
      expect(scale.placeOf(span.endSeconds), context).toBe(1);
      expect(scale.secondsAt(0), context).toBe(span.startSeconds);
      expect(scale.secondsAt(1), context).toBe(span.endSeconds);
      // Outside the span is its nearer end.
      expect(scale.placeOf(span.startSeconds - 9999), context).toBe(0);
      expect(scale.secondsAt(1.5), context).toBe(span.endSeconds);
      let before = -1;
      for (const seconds of inOrder) {
        const place = scale.placeOf(seconds);
        // Later is never earlier along the timeline.
        expect(place, `${context}, ${String(seconds)} s`).toBeGreaterThan(
          before,
        );
        // Each place leads back to its moment, to well within the whole
        // second a seek lands on.
        expect(
          Math.abs(scale.secondsAt(place) - seconds),
          `${context}, ${String(seconds)} s`,
        ).toBeLessThan(0.001);
        before = place;
      }
    }
  }
  // A span that is not finite, which no published mission has, is one
  // place mapped to one finite moment, never a broken slider.
  expect(
    TIMELINE_SCALE_KINDS.flatMap((kind) =>
      [
        { startSeconds: Number.NaN, endSeconds: 600 },
        { startSeconds: -600, endSeconds: Number.POSITIVE_INFINITY },
      ].flatMap((span) => {
        const scale = createTimelineScale(kind, span, [0, 300]);
        return [scale.placeOf(300), scale.secondsAt(0.5)];
      }),
    ),
  ).toEqual([0, 600, 0, -600, 0, 600, 0, -600, 0, 600, 0, -600]);
});

test("the compressed scale gives the launch and a mission's last minutes room, whatever lies between", () => {
  for (const { name, span, events } of MISSIONS) {
    const compressed = createTimelineScale("compressed", span, events);
    const toScale = createTimelineScale("to-scale", span, events);
    const share = (from: number, to: number) =>
      compressed.placeOf(to) - compressed.placeOf(from);
    const last = Math.max(...events);
    // The first ten minutes after T-zero have more than a tenth of the
    // timeline on every mission, from an hour long to five years.
    const launch = share(0, 10 * MINUTE);
    expect(launch, name).toBeGreaterThan(0.1);
    // On a mission that ends with its last event, a landing or a
    // splashdown or a deployment, the last ten minutes have as much.
    if (last === span.endSeconds) {
      expect(share(last - 10 * MINUTE, last), name).toBeCloseTo(launch, 9);
    }
    // The countdown has less room than the same time after T-zero.
    expect(share(-10 * MINUTE, 0), name).toBeLessThan(launch);
    // It is straight near T-zero: the second minute is as wide as the first.
    expect(share(60, 120), name).toBeCloseTo(share(0, 60), 9);
    // To scale it has less than a tenth on every one of them, and under
    // a hundredth on all but the launch of an hour.
    expect(toScale.toScale && !compressed.toScale, name).toBe(true);
    expect(
      toScale.placeOf(10 * MINUTE) - toScale.placeOf(0),
      name,
    ).toBeLessThan(span.endSeconds < 2 * HOUR ? 0.1 : 0.01);
  }
  // On Flight 15 the 13 hours with no event in them, more than half the
  // mission, have a seventh of the timeline, and the last hour, with ten
  // events, more than a quarter. Measured from T-zero alone that hour would
  // have 0.5%.
  const [, flight15, , telescope] = MISSIONS;
  if (flight15 === undefined || telescope === undefined) throw new Error();
  const long = createTimelineScale("compressed", flight15.span, FLIGHT_15);
  expect(long.placeOf(74_515) - long.placeOf(26_135)).toBeLessThan(0.15);
  expect(1 - long.placeOf(81_154 - HOUR)).toBeGreaterThan(0.25);
  // A telescope followed for five years after its last event is another
  // matter: that event is the end of nothing, and counts for little. The
  // month of its transfer keeps most of the timeline, the five years after
  // it, 98% of the span, a quarter, and the last ten minutes before its
  // arrival next to nothing.
  const years = createTimelineScale(
    "compressed",
    telescope.span,
    telescope.events,
  );
  expect(1 - years.placeOf(30 * DAY)).toBeLessThan(0.25);
  expect(
    years.placeOf(30 * DAY) - years.placeOf(30 * DAY - 10 * MINUTE),
  ).toBeLessThan(0.01);
});

test("the even-gaps scale draws every quiet stretch between two events as wide as the next", () => {
  const span = { startSeconds: -3000, endSeconds: 81_154 };
  const scale = createTimelineScale("even-gaps", span, FLIGHT_15);
  const width = (from: number, to: number) =>
    scale.placeOf(to) - scale.placeOf(from);
  // Thirteen hours, an hour and 94 seconds: the same.
  const quiet = width(26_135, 74_515);
  expect(width(79_846, 80_974)).toBeCloseTo(quiet, 12);
  expect(width(395, 489)).toBeCloseTo(quiet, 12);
  // Where events crowd, the stretches keep their proportions: five seconds
  // to two, and both narrower than a quiet one.
  expect(width(141, 146)).toBeCloseTo(2.5 * width(139, 141), 12);
  expect(width(141, 146)).toBeLessThan(quiet);
  // Within a stretch the timeline is in proportion to time.
  expect(scale.placeOf(50_325)).toBeCloseTo(
    (scale.placeOf(26_135) + scale.placeOf(74_515)) / 2,
    12,
  );
  // A mission whose events all crowd is to scale.
  const short = createTimelineScale(
    "even-gaps",
    { startSeconds: 0, endSeconds: 60 },
    [0, 20, 45, 60],
  );
  expect(short.toScale).toBe(true);
  expect(short.placeOf(15)).toBeCloseTo(0.25, 12);
});

test("a keyboard step is a share of the timeline on the scale in force, never less than a second, and with Shift one second", () => {
  const span = { startSeconds: -3000, endSeconds: 81_154 };
  const compressed = createTimelineScale("compressed", span, FLIGHT_15);
  const toScale = createTimelineScale("to-scale", span, FLIGHT_15);
  const small = (scale: typeof compressed, from: number) =>
    steppedSeconds(scale, from, "small-forward") - from;
  // Compressed: a second or three in the ascent and before the catch,
  // minutes in the long coast. To scale: the same everywhere, a thousandth
  // of the span.
  expect(small(compressed, 100)).toBeLessThanOrEqual(3);
  expect(small(compressed, 81_100)).toBeLessThanOrEqual(3);
  expect(small(compressed, 40_000)).toBeGreaterThan(5 * MINUTE);
  expect(small(toScale, 100)).toBe(84);
  expect(small(toScale, 40_000)).toBe(84);
  // Twenty large steps cross the whole timeline, on either.
  for (const scale of [compressed, toScale]) {
    let seconds = span.startSeconds;
    for (let presses = 0; presses < 20; presses += 1) {
      seconds = steppedSeconds(scale, seconds, "large-forward");
      expect(Number.isInteger(seconds)).toBe(true);
    }
    expect(seconds).toBe(span.endSeconds);
  }

  // Nine minutes: a small step is never less than a second, from wherever
  // the clock stands, and no step leaves the span.
  const short = createTimelineScale(
    "to-scale",
    { startSeconds: -60, endSeconds: 540 },
    [0, 141, 489],
  );
  expect(steppedSeconds(short, 100.4, "small-forward")).toBe(101);
  expect(steppedSeconds(short, 100.4, "small-back")).toBe(100);
  expect(steppedSeconds(short, 100, "small-back")).toBe(99);
  expect(steppedSeconds(short, 539.5, "small-forward")).toBe(540);
  expect(steppedSeconds(short, -60, "large-back")).toBe(-60);
  expect(steppedSeconds(short, 200, "start")).toBe(-60);
  expect(steppedSeconds(short, 200, "end")).toBe(540);

  // With Shift, an arrow key is one second on every scale, mid-coast as
  // near T-zero, to the whole second, and never out of the span. On a
  // right-to-left page the arrow that points left moves later.
  for (const kind of TIMELINE_SCALE_KINDS) {
    const scale = createTimelineScale(kind, span, FLIGHT_15);
    const fine = (key: string, from: number, rightToLeft = false) => {
      const step = timelineStepForKey(key, { shift: true, rightToLeft });
      if (step === undefined) throw new Error(key);
      return steppedSeconds(scale, from, step);
    };
    expect(fine("ArrowRight", 40_000), kind).toBe(40_001);
    expect(fine("ArrowLeft", 40_000), kind).toBe(39_999);
    expect(fine("ArrowLeft", 40_000, true), kind).toBe(40_001);
    expect(fine("ArrowUp", 100.4), kind).toBe(101);
    expect(fine("ArrowDown", 100.4), kind).toBe(100);
    expect(fine("ArrowRight", 81_154), kind).toBe(81_154);
  }
  expect(
    timelineStepForKey("ArrowRight", { shift: false, rightToLeft: false }),
  ).toBe("small-forward");
});
