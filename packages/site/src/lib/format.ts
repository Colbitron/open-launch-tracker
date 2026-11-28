/// <reference lib="es2025.intl" />
// Intl.DurationFormat is part of ES2025; the site's tsconfig names ES2023.
// This reference adds ES2025's Intl types to the whole program, not just to
// this file, and says nothing about which browsers have it: code that uses
// Intl.DurationFormat must check that it exists, as this module does.

/**
 * Formatting for the viewer, with Intl, in the viewer's locale, which may
 * differ from the interface language (docs/spec/site.md, "Translation",
 * "Units and times").
 *
 * Browser only. Pages are prerendered, and text formatted then would follow
 * the build machine's locale and time zone, then change on hydration. Call
 * {@link viewerFormatters} only once a component is running in the browser,
 * such as in an effect or after the replay player has started.
 *
 * Each Intl formatter is created on first use and then reused, since the
 * mission clock is formatted many times a second. One that a browser cannot
 * create fails only the formatting that needs it, never the others.
 *
 * The mission clock uses Intl.DurationFormat where the browser has it,
 * which across engines is only since 2025. Elsewhere it is built from the
 * same parts with the Intl pieces older browsers have: two-digit fields in
 * the locale's digits, joined by the locale's time separator, and the days,
 * when there are any, as a unit from Intl.NumberFormat joined to the rest by
 * Intl.ListFormat. That matches DurationFormat in the locales checked.
 *
 * No text of our own is written here. Unit names, "UTC" and the like come
 * from Intl; the "T" and the sign of the mission clock come from the message
 * file, through the caller.
 */
import { browser } from "$app/env";
import {
  missionClockParts,
  type MissionClockParts,
} from "#lib/mission-clock-parts.js";
import type { ReplaySpeed } from "#lib/replay/speeds.js";

/** Which units distances and speeds are shown in. */
export type UnitSystem = "metric" | "imperial";

/**
 * A mission-clock time ready for the message file: the digits, and which
 * side of T-zero it is on, which picks the message that adds "T-" or "T+".
 */
export interface FormattedMissionClock {
  readonly beforeTZero: boolean;
  /** Such as "00:02:19", or "14 days, 04:12:05" in English. */
  readonly time: string;
}

export interface Formatters {
  /** A mission-clock time, in seconds, rounded down to a whole second. */
  readonly missionClock: (missionSeconds: number) => FormattedMissionClock;
  /** An instant, in milliseconds since the Unix epoch, in local time. */
  readonly localTime: (instantMs: number) => string;
  /** An instant, in milliseconds since the Unix epoch, in UTC. */
  readonly utcTime: (instantMs: number) => string;
  /**
   * An instant in local time, short, with its time zone named, such as
   * "Nov 13, 2026, 8:00 AM MST": short enough to sit beside a marker on
   * the globe, and clear about its time zone on its own.
   */
  readonly localShortTime: (instantMs: number) => string;
  /**
   * The same in UTC, such as "Nov 14, 2026, 9:20 PM UTC". Neither short
   * form shows seconds, so they are the forms for an instant known only to
   * the minute.
   */
  readonly utcShortTime: (instantMs: number) => string;
  /**
   * An instant for a row of the home page's lists, to the minute, in local
   * time and in UTC. Local time has the month and day, such as "Oct 30,
   * 10:04 PM MDT", and the year as well when `presentMs` is given and the
   * instant's year in local time is not the present's. UTC has the time of
   * day alone where its date is the local date, such as "10:47 PM UTC",
   * and the month and day too where it is not, such as "Oct 31, 4:04 AM
   * UTC".
   */
  readonly listTime: (
    instantMs: number,
    presentMs?: number,
  ) => { readonly local: string; readonly utc: string };
  /** The month of an instant in local time, with its year, such as "October 2026". */
  readonly monthName: (instantMs: number) => string;
  /** A count, such as "1,200". */
  readonly count: (count: number) => string;
  /** A share from 0 to 1 as a whole percentage, such as "63%". */
  readonly percent: (share: number) => string;
  /**
   * The day of an instant in UTC, with no time of day, such as "November
   * 8, 2026": the form for a day given with no time, which another time
   * zone would move to the day before or after. Tracked positions' last
   * measurements are such days so far (the flight-model library's README,
   * "Roman's Tracked positions").
   */
  readonly utcDate: (instantMs: number) => string;
  /** The same, short, such as "Nov 8, 2026", to sit beside a marker. */
  readonly utcShortDate: (instantMs: number) => string;
  /**
   * A distance, given in meters, such as "142.3 km" or "88.4 mi". Below one
   * kilometer or one mile it is shown in meters or feet, such as "49 m";
   * from 10,000 of them, in whole ones, such as "1,290,082 km".
   */
  readonly distance: (meters: number, units: UnitSystem) => string;
  /** A speed, given in meters per second, such as "27,384 km/h". */
  readonly speed: (metersPerSecond: number, units: UnitSystem) => string;
  /** A replay speed, such as "10 min/s" or "1 day/s". */
  readonly replaySpeed: (speed: ReplaySpeed) => string;
  /**
   * A length of time, given in seconds, in its two largest units, such as
   * "5 hr 59 min", "12 min 5 sec" or "40 sec": how far one moment is from
   * another. Rounded down to a whole second, and never negative.
   */
  readonly timeSpan: (seconds: number) => string;
}

interface Unit {
  /** The unit's identifier in Intl.NumberFormat. */
  readonly unit: string;
  readonly meters: number;
  readonly fractionDigits: number;
}

/**
 * The distance units of each system: the small one for short distances,
 * and the large one, also used for speeds per hour.
 */
const DISTANCE_UNITS: Record<
  UnitSystem,
  { readonly small: Unit; readonly large: Unit }
> = {
  metric: {
    small: { unit: "meter", meters: 1, fractionDigits: 0 },
    large: { unit: "kilometer", meters: 1000, fractionDigits: 1 },
  },
  imperial: {
    small: { unit: "foot", meters: 0.3048, fractionDigits: 0 },
    large: { unit: "mile", meters: 1609.344, fractionDigits: 1 },
  },
};
const SECONDS_PER_HOUR = 3600;
/** From this many large units on a distance is shown in whole units. */
const WHOLE_UNITS_FROM = 10_000;

type SpeedUnit = "second" | "minute" | "hour" | "day";

/** Each unit a replay speed or a length of time can be shown in, largest first. */
const SPEED_UNITS: readonly [SpeedUnit, number][] = [
  ["day", 86_400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
];

/**
 * Creates every formatter for one locale, and for one time zone as local
 * time; undefined means the runtime's default for each, which in the
 * browser is the viewer's. Usable outside the browser only with an
 * explicit locale and time zone, in tests.
 */
export function createFormatters(
  locale: string | undefined,
  timeZone?: string,
): Formatters {
  const local = timeZone === undefined ? {} : { timeZone };
  const missionClockFormat = once(() => missionClockFormatter(locale));
  const instantStyle = {
    dateStyle: "medium",
    timeStyle: "long",
  } as const satisfies Intl.DateTimeFormatOptions;
  const localTimeFormat = once(
    () => new Intl.DateTimeFormat(locale, { ...instantStyle, ...local }),
  );
  const utcTimeFormat = once(
    () => new Intl.DateTimeFormat(locale, { ...instantStyle, timeZone: "UTC" }),
  );
  // dateStyle and timeStyle cannot name a time zone in the short form, so
  // the fields are given one by one.
  // The lists' times are the same with no year.
  const listStyle = {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  } as const satisfies Intl.DateTimeFormatOptions;
  const shortStyle = {
    year: "numeric",
    ...listStyle,
  } as const satisfies Intl.DateTimeFormatOptions;
  const localShortTimeFormat = once(
    () => new Intl.DateTimeFormat(locale, { ...shortStyle, ...local }),
  );
  const utcShortTimeFormat = once(
    () => new Intl.DateTimeFormat(locale, { ...shortStyle, timeZone: "UTC" }),
  );
  const listLocalFormat = once(
    () => new Intl.DateTimeFormat(locale, { ...listStyle, ...local }),
  );
  const listLocalWithYearFormat = localShortTimeFormat;
  const listUtcFormat = once(
    () => new Intl.DateTimeFormat(locale, { ...listStyle, timeZone: "UTC" }),
  );
  const utcTimeOfDayFormat = once(
    () =>
      new Intl.DateTimeFormat(locale, {
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
        timeZone: "UTC",
      }),
  );
  // Which day, and which year, an instant is in, compared as text: two
  // instants are on one date where these give the same, in any calendar.
  const dateFields = {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  } as const satisfies Intl.DateTimeFormatOptions;
  const localDateFormat = once(
    () => new Intl.DateTimeFormat(locale, { ...dateFields, ...local }),
  );
  const utcDateFormat = once(
    () => new Intl.DateTimeFormat(locale, { ...dateFields, timeZone: "UTC" }),
  );
  const localYearFormat = once(
    () => new Intl.DateTimeFormat(locale, { year: "numeric", ...local }),
  );
  const monthFormat = once(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: "long",
        year: "numeric",
        ...local,
      }),
  );
  const countFormat = once(() => new Intl.NumberFormat(locale));
  const percentFormat = once(
    () =>
      new Intl.NumberFormat(locale, {
        style: "percent",
        maximumFractionDigits: 0,
      }),
  );
  const utcLongDateFormat = once(
    () =>
      new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }),
  );
  const utcShortDateFormat = once(
    () =>
      new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }),
  );
  // Joins the units of a length of time as the locale does: "5 hr 59 min".
  const spanList = once(
    () => new Intl.ListFormat(locale, { type: "unit", style: "narrow" }),
  );
  const unitFormats = new Map<string, Intl.NumberFormat>();
  /** Formats a value in a unit, never showing a negative zero. */
  const inUnit = (value: number, unit: string, fractionDigits: number) => {
    const key = `${unit} ${String(fractionDigits)}`;
    let format = unitFormats.get(key);
    if (format === undefined) {
      format = new Intl.NumberFormat(locale, {
        style: "unit",
        unit,
        unitDisplay: "short",
        maximumFractionDigits: fractionDigits,
      });
      unitFormats.set(key, format);
    }
    return format.format(roundsToZero(value, fractionDigits) ? 0 : value);
  };

  return {
    missionClock: (missionSeconds) => {
      const parts = missionClockParts(missionSeconds);
      return {
        beforeTZero: parts.beforeTZero,
        time: missionClockFormat()(parts),
      };
    },
    localTime: (instantMs) => localTimeFormat().format(instantMs),
    utcTime: (instantMs) => utcTimeFormat().format(instantMs),
    localShortTime: (instantMs) => localShortTimeFormat().format(instantMs),
    utcShortTime: (instantMs) => utcShortTimeFormat().format(instantMs),
    listTime: (instantMs, presentMs) => {
      const withYear =
        presentMs !== undefined &&
        localYearFormat().format(instantMs) !==
          localYearFormat().format(presentMs);
      const sameDate =
        localDateFormat().format(instantMs) ===
        utcDateFormat().format(instantMs);
      return {
        local: (withYear ? listLocalWithYearFormat : listLocalFormat)().format(
          instantMs,
        ),
        utc: (sameDate ? utcTimeOfDayFormat : listUtcFormat)().format(
          instantMs,
        ),
      };
    },
    monthName: (instantMs) => monthFormat().format(instantMs),
    count: (count) => countFormat().format(count),
    percent: (share) => percentFormat().format(share),
    utcDate: (instantMs) => utcLongDateFormat().format(instantMs),
    utcShortDate: (instantMs) => utcShortDateFormat().format(instantMs),
    distance: (meters, units) => {
      const { small, large } = DISTANCE_UNITS[units];
      // The small unit while it rounds to less than one large unit, so
      // 999.6 m shows as "1 km" rather than "1,000 m".
      const {
        unit,
        meters: size,
        fractionDigits,
      } = Math.abs(meters / small.meters) < large.meters / small.meters - 0.5
        ? small
        : large;
      // From 10,000 kilometers or miles on, as far out as Roman flies, a
      // tenth is more than any position is known to: whole units.
      const value = meters / size;
      return inUnit(
        value,
        unit,
        Math.abs(value) >= WHOLE_UNITS_FROM ? 0 : fractionDigits,
      );
    },
    speed: (metersPerSecond, units) => {
      const { unit, meters } = DISTANCE_UNITS[units].large;
      return inUnit(
        (metersPerSecond * SECONDS_PER_HOUR) / meters,
        `${unit}-per-hour`,
        0,
      );
    },
    replaySpeed: (speed) => {
      const [unit, seconds] = largestWholeUnit(speed);
      return inUnit(speed / seconds, `${unit}-per-second`, 0);
    },
    timeSpan: (seconds) => {
      let left = Math.max(0, Math.floor(seconds));
      // The largest unit there is one of, and the next one down.
      const first = SPEED_UNITS.findIndex(([, size]) => left >= size);
      const units =
        first === -1
          ? SPEED_UNITS.slice(-1)
          : SPEED_UNITS.slice(first, first + 2);
      const parts = units.map(([unit, size]) => {
        const whole = Math.floor(left / size);
        left -= whole * size;
        return inUnit(whole, unit, 0);
      });
      return spanList().format(parts);
    },
  };
}

let forViewer: Formatters | undefined;

/**
 * The formatters for the viewer's locale, created on first use.
 *
 * @throws {Error} during prerendering; see the module comment.
 */
export function viewerFormatters(): Formatters {
  if (!browser) {
    throw new Error(
      "Formatting for the viewer happens only in the browser, never while pages are prerendered.",
    );
  }
  forViewer ??= createFormatters(undefined);
  return forViewer;
}

/**
 * An instant in the viewer's local time and in UTC, each to the precision
 * it is known to: with seconds only for one known to the second, and in
 * the short forms, which have none, for one known only to the minute.
 */
export function instantWords(
  formatters: Formatters,
  instantMs: number,
  precision: "second" | "minute",
): { readonly local: string; readonly utc: string } {
  switch (precision) {
    case "second":
      return {
        local: formatters.localTime(instantMs),
        utc: formatters.utcTime(instantMs),
      };
    case "minute":
      return {
        local: formatters.localShortTime(instantMs),
        utc: formatters.utcShortTime(instantMs),
      };
  }
}

type Duration = Omit<MissionClockParts, "beforeTZero">;

/**
 * Formats the days, hours, minutes and seconds of the mission clock, with
 * Intl.DurationFormat if the browser has it and from other Intl pieces if
 * not; see the module comment.
 */
function missionClockFormatter(
  locale: string | undefined,
): (duration: Duration) => string {
  // Read from Intl at call time, so that a browser without it is told apart.
  const DurationFormat = (Intl as Partial<typeof Intl>).DurationFormat;
  if (DurationFormat !== undefined) {
    const format = new DurationFormat(locale, {
      style: "digital",
      hours: "2-digit",
      hoursDisplay: "always",
    });
    return ({ days, hours, minutes, seconds }) =>
      format.format({ days, hours, minutes, seconds });
  }
  const twoDigits = new Intl.NumberFormat(locale, {
    minimumIntegerDigits: 2,
    useGrouping: false,
  });
  const separator = timeSeparator(locale);
  const days = once(
    () =>
      new Intl.NumberFormat(locale, {
        style: "unit",
        unit: "day",
        unitDisplay: "short",
      }),
  );
  const list = once(
    () => new Intl.ListFormat(locale, { type: "unit", style: "short" }),
  );
  return (duration) => {
    const time = [duration.hours, duration.minutes, duration.seconds]
      .map((field) => twoDigits.format(field))
      .join(separator);
    return duration.days > 0
      ? list().format([days().format(duration.days), time])
      : time;
  };
}

/**
 * The character the locale puts between hours and minutes, such as ":" or
 * ".", taken from how Intl writes a time of day. Where that is more than a
 * separator, such as " h " in Canadian French, the colon is used, as
 * Intl.DurationFormat does.
 */
function timeSeparator(locale: string | undefined): string {
  const parts = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  }).formatToParts(0);
  const hourAt = parts.findIndex(({ type }) => type === "hour");
  const between = parts[hourAt + 1];
  return between?.type === "literal" && /^[^\p{L}\s]$/u.test(between.value)
    ? between.value
    : ":";
}

/** Whether a value shows as zero with this many fraction digits. */
function roundsToZero(value: number, fractionDigits: number): boolean {
  return Math.abs(value) < 0.5 * 10 ** -fractionDigits;
}

/** A value created on first use, then reused. */
function once<T>(create: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= create());
}

/** The largest unit that divides a replay speed into a whole number. */
function largestWholeUnit(speed: ReplaySpeed): [SpeedUnit, number] {
  return SPEED_UNITS.find(([, size]) => speed % size === 0) ?? ["second", 1];
}
