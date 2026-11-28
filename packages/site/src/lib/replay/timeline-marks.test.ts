import { expect, test } from "vitest";
import { timelineMarks } from "#lib/replay/timeline-marks.js";
import { createTimelineScale } from "#lib/replay/timeline-scale.js";

// The mission-clock times of Starship Flight 15's events, in seconds
// (data/missions/starship-flight-15.json): 50 minutes of countdown, an
// ascent of eight minutes, a coast of 19 hours and a landing.
const FLIGHT_15 = [
  -3000, -2133, -2130, -2112, -2111, -1300, -170, -130, -30, -17, -3, 0, 58,
  139, 141, 146, 182, 370, 395, 489, 1570, 1590, 2101, 4660, 5266, 26_135,
  74_515, 77_757, 77_767, 79_846, 80_974, 81_013, 81_136, 81_138, 81_146,
  81_153, 81_154,
];

test("marks too close to tell apart are drawn as one, and a cross never among them", () => {
  const span = { startSeconds: -3000, endSeconds: 81_154 };
  const scale = createTimelineScale("to-scale", span, FLIGHT_15);
  const events = FLIGHT_15.map((missionClockSeconds) => ({
    missionClockSeconds,
    // The booster's catch, which was not flown.
    ...(missionClockSeconds === 395
      ? { flownState: "not-flown" as const }
      : {}),
  }));
  // To scale on a timeline 1358 CSS pixels long, the ascent is 8 pixels.
  const marks = timelineMarks(events, span, scale, 1358);
  const from = (seconds: number) =>
    marks.find((mark) => mark.seconds === seconds);
  // The end of the countdown and the ascent as far as the boostback burn's
  // end, eleven moments each under three pixels from the one before, are
  // one mark, from the first of them to the last.
  expect(from(-170)).toMatchObject({
    state: "flown",
    place: scale.placeOf(-170),
    endPlace: scale.placeOf(182),
  });
  expect(from(0)).toBeUndefined();
  // The catch that was not flown stands alone, though the landing burn's
  // start is under half a pixel before it, and so does the cutoff after.
  expect(from(395)).toMatchObject({ state: "not-flown" });
  expect(from(395)?.endPlace).toBe(from(395)?.place);
  expect(from(489)).toMatchObject({ state: "flown" });
  // Every mark left apart is three pixels or more from the one before.
  for (const [index, mark] of marks.entries()) {
    const before = marks[index - 1];
    if (before === undefined) continue;
    if (mark.state !== "flown" || before.state !== "flown") continue;
    expect((mark.place - before.endPlace) * 1358).toBeGreaterThanOrEqual(3);
  }
  // Before the timeline is laid out nothing is joined.
  expect(timelineMarks(events, span, scale, 0)).toHaveLength(37);

  // On a phone, compressed, the payload deployment's end and the first
  // return check, ten minutes apart in the coast, are 2.7 pixels apart:
  // two ticks, since a block would say that they are one crowd of events.
  // The landing's steps, seconds apart, are still one block.
  const compressed = createTimelineScale("compressed", span, FLIGHT_15);
  const phone = timelineMarks(events, span, compressed, 350);
  const deployed = phone.find((mark) => mark.seconds === 4660);
  expect(
    (compressed.placeOf(5266) - (deployed?.place ?? 0)) * 350,
  ).toBeLessThan(3);
  expect(deployed?.endPlace).toBe(deployed?.place);
  expect(phone.find((mark) => mark.seconds === 5266)).toBeDefined();
  expect(phone.find((mark) => mark.seconds === 81_136)?.endPlace).toBe(
    compressed.placeOf(81_154),
  );
});
