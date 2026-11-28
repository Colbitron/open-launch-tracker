import { afterEach, expect, test, vi } from "vitest";
import { createFormatters } from "#lib/format.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

// Intl's output varies with each runtime's locale data, so these check
// English, in short forms that have long been stable, or compare two
// outputs of the same runtime.
test("formats a mission-clock time as its digits and which side of T-zero it is on, without Intl.DurationFormat as with it, and the rest still works", () => {
  const { missionClock } = createFormatters("en");
  expect(missionClock(-0.5)).toEqual({ beforeTZero: true, time: "00:00:01" });
  expect(missionClock(0)).toEqual({ beforeTZero: false, time: "00:00:00" });
  expect(missionClock(139.9)).toEqual({ beforeTZero: false, time: "00:02:19" });

  const times = [-0.5, 139.9, 86_400, 14 * 86_400 + 4 * 3600 + 12 * 60 + 5];
  const locales = ["en", "fi", "ar-EG"];
  const formatAll = () =>
    locales.map((locale) => {
      const { missionClock } = createFormatters(locale);
      return times.map((seconds) => missionClock(seconds).time);
    });
  const withDurationFormat = formatAll();

  // A copy of Intl without DurationFormat, as in a browser from before 2025.
  const descriptors = Object.getOwnPropertyDescriptors(globalThis.Intl);
  Reflect.deleteProperty(descriptors, "DurationFormat");
  vi.stubGlobal("Intl", Object.defineProperties({}, descriptors));
  expect("DurationFormat" in Intl).toBe(false);

  expect(formatAll()).toEqual(withDurationFormat);
  const { distance, replaySpeed } = createFormatters("en");
  expect(distance(12, "metric")).toBe("12 m");
  expect(replaySpeed(600)).toBe("10 min/s");
});

test("gives a length of time in its two largest units, rounded down", () => {
  const { timeSpan } = createFormatters("en");
  expect(timeSpan(5 * 3600 + 59 * 60 + 59.9)).toBe("5 hr 59 min");
  expect(timeSpan(3600)).toBe("1 hr 0 min");
  expect(timeSpan(725)).toBe("12 min 5 sec");
  expect(timeSpan(40.7)).toBe("40 sec");
  expect(timeSpan(-3)).toBe("0 sec");
});

test("shows short distances in the small unit of each system, and never a negative zero", () => {
  const { distance, speed } = createFormatters("en");
  expect(distance(49, "metric")).toBe("49 m");
  expect(distance(-5, "metric")).toBe("-5 m");
  expect(distance(999.6, "metric")).toBe("1 km");
  expect(distance(142_345, "metric")).toBe("142.3 km");
  expect(distance(1_290_081_500, "metric")).toBe("1,290,082 km");
  expect(distance(15, "imperial")).toBe("49 ft");
  expect(distance(1609.344 * 88.4, "imperial")).toBe("88.4 mi");
  expect(distance(-0.2, "metric")).toBe("0 m");
  expect(speed(-0.1, "metric")).toBe("0 km/h");
});

test("gives a row's T-zero to the minute, the UTC date only where it is not the local one, and a year only where asked and not this year's", () => {
  // Intl may put a narrow no-break space before AM and PM.
  const plain = ({ local, utc }: { local: string; utc: string }) => ({
    local: local.replace(/\s/gu, " "),
    utc: utc.replace(/\s/gu, " "),
  });
  const { listTime } = createFormatters("en-US", "America/Denver");
  const present = Date.parse("2026-11-18T17:00:00Z");
  expect(plain(listTime(Date.parse("2026-10-31T04:04:30Z")))).toEqual({
    local: "Oct 30, 10:04 PM MDT",
    utc: "Oct 31, 4:04 AM UTC",
  });
  expect(plain(listTime(Date.parse("2026-11-14T22:47:00Z"), present))).toEqual({
    local: "Nov 14, 3:47 PM MST",
    utc: "10:47 PM UTC",
  });
  expect(
    plain(listTime(Date.parse("2027-01-05T15:00:00Z"), present)).local,
  ).toBe("Jan 5, 2027, 8:00 AM MST");
  expect(plain(listTime(Date.parse("2027-01-05T15:00:00Z"))).local).toBe(
    "Jan 5, 8:00 AM MST",
  );
});
