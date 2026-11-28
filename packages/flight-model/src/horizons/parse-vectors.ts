import type { Vector3 } from "../geometry/vector";

/**
 * One state of a Horizons vector table: a UTC instant in whole milliseconds
 * since the Unix epoch, and a geocentric position and velocity in the ICRF,
 * in meters and meters per second.
 */
export interface HorizonsState {
  readonly instantMs: number;
  readonly positionM: Vector3;
  readonly velocityMPerS: Vector3;
}

/**
 * A row of the target's "Trajectory files" table: one of the files Horizons
 * joins into the ephemeris, with the span it covers as Horizons writes it, in
 * TDB, to the minute. The ephemeris may jump where one file meets the next.
 */
export interface HorizonsTrajectoryFile {
  readonly name: string;
  readonly startTdb: string;
  readonly endTdb: string;
}

/**
 * Where on Earth a table's states are measured from: Earth's center
 * (`CENTER='500@399'`), or a place given by geodetic longitude, latitude and
 * altitude on the WGS 84 ellipsoid (`CENTER='coord@399'`).
 */
export type HorizonsCenter =
  | { readonly kind: "body center" }
  | {
      readonly kind: "site";
      readonly eastLongitudeDeg: number;
      readonly latitudeDeg: number;
      readonly altitudeKm: number;
    };

/** What a Horizons vector table says, read from its text. */
export interface HorizonsVectorTable {
  /** As the header names it, such as "Roman Space Telescope (spacecraft)". */
  readonly targetName: string;
  /** Horizons' id, such as "-211" or "10". */
  readonly targetId: string;
  readonly center: HorizonsCenter;
  /** The target's "Revised:" date as written, such as "Nov 10, 2026". */
  readonly revised?: string;
  /**
   * The header's "SPACECRAFT TRAJECTORY" text, joined into one line, as
   * written: for Roman, where measurement ends and projection begins.
   */
  readonly trajectoryStatement?: string;
  /**
   * The month and day of "Last tracking data was <Month> <day>." in that
   * statement, when it has one. The statement gives no year and no time of
   * day, so none is given here.
   */
  readonly lastTrackingData?: { readonly month: number; readonly day: number };
  readonly trajectoryFiles: readonly HorizonsTrajectoryFile[];
  readonly states: readonly HorizonsState[];
}

/**
 * Horizons' text was not a usable vector table. Horizons reports its own
 * errors as ordinary text with HTTP status 200, so this is how they arrive.
 */
export class HorizonsResponseError extends Error {
  override readonly name = "HorizonsResponseError";
}

export const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const FULL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const METERS_PER_KILOMETER = 1000;

// A number as Horizons writes one, such as -6.958103734139710E+03. With 16
// significant digits it converts to the same double in every runtime.
const NUMBER = String.raw`[-+]?\d+\.\d+E[-+]\d+`;
// A number in the header's place of a site, such as 0.0 or 3.91862E-13.
const SIMPLE_NUMBER = String.raw`[-+]?\d+\.\d+(?:E[-+]\d+)?`;
// A time-tag such as "A.D. 2026-Aug-30 11:58:00.0000 UTC". "UT~" marks UTC
// past the leap seconds announced so far, which Horizons assumes none of.
const CALENDAR = String.raw`A\.D\. (\d{4})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{4})`;
const DEFAULT_TIME_LINE = new RegExp(
  String.raw`^\d+\.\d+ = ${CALENDAR} (UTC|UT~)\s*$`,
);
const DEFAULT_POSITION_LINE = new RegExp(
  String.raw`^\s*X =\s*(${NUMBER}) Y =\s*(${NUMBER}) Z =\s*(${NUMBER})\s*$`,
);
const DEFAULT_VELOCITY_LINE = new RegExp(
  String.raw`^\s*VX=\s*(${NUMBER}) VY=\s*(${NUMBER}) VZ=\s*(${NUMBER})\s*$`,
);
const CSV_LINE = new RegExp(
  String.raw`^\s*\d+\.\d+, ${CALENDAR},${String.raw`\s*(${NUMBER}),`.repeat(6)}\s*$`,
);

/**
 * Reads the text Horizons returns for a vector table requested with
 * `format=text`, `EPHEM_TYPE='VECTORS'`, `VEC_TABLE='2'` (position and
 * velocity), centered on Earth (`CENTER='500@399'`, its center, or a site on
 * it, `'coord@399'`), `REF_SYSTEM='ICRF'`,
 * `REF_PLANE='FRAME'` (the ICRF's own axes, Earth's mean equator of J2000),
 * `OUT_UNITS='KM-S'` and `TIME_TYPE='UT'`, in the default layout or with
 * `CSV_FORMAT='YES'`. It refuses, with the reason, text with no `$$SOE` block,
 * which is how Horizons reports an error, and a table in another frame, center,
 * unit or time scale, or with states out of order.
 */
export function parseHorizonsVectors(text: string): HorizonsVectorTable {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith("$$SOE"));
  if (start < 0) {
    throw new HorizonsResponseError(
      `Horizons returned no $$SOE block, so no table: ${errorSummary(lines)}`,
    );
  }
  const end = lines.findIndex(
    (line, index) => index > start && line.startsWith("$$EOE"),
  );
  if (end < 0) {
    throw new HorizonsResponseError(
      "Horizons' table has no $$EOE line; the text was cut short.",
    );
  }
  const header = lines.slice(0, start);
  checkHeader(header);

  const target = headerValue(header, "Target body name");
  const targetMatch = /^(.*\S)\s+\(([-\d]+)\)\s+\{source:/.exec(target);
  if (targetMatch === null) {
    throw new HorizonsResponseError(
      `Horizons' target name is not in the expected form: "${target}".`,
    );
  }

  const states = readStates(lines.slice(start + 1, end), start + 2);
  if (states.length === 0) {
    throw new HorizonsResponseError("Horizons' table has no states.");
  }

  const statement = trajectoryStatement(header);
  const revised = /^\s*Revised:\s+([A-Z][a-z]{2} \d{1,2}, \d{4})\s/m.exec(
    header.join("\n"),
  )?.[1];
  const lastTracking =
    statement === undefined ? undefined : lastTrackingData(statement);
  return {
    targetName: targetMatch[1] ?? "",
    targetId: targetMatch[2] ?? "",
    center: center(header),
    ...(revised === undefined ? {} : { revised }),
    ...(statement === undefined ? {} : { trajectoryStatement: statement }),
    ...(lastTracking === undefined ? {} : { lastTrackingData: lastTracking }),
    trajectoryFiles: trajectoryFiles(header),
    states,
  };
}

/** The first lines of an error's text, for the refusal's message. */
function errorSummary(lines: readonly string[]): string {
  const text = lines
    .map((line) => line.trim())
    .filter(
      (line) =>
        line !== "" &&
        !line.startsWith("API VERSION") &&
        !line.startsWith("API SOURCE") &&
        !/^\*+$/.test(line),
    )
    .slice(0, 4)
    .join(" ");
  if (text === "") return "the text was empty.";
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/** The value of a header line such as "Reference frame : ICRF". */
function headerValue(header: readonly string[], key: string): string {
  const prefix = new RegExp(String.raw`^${key}\s*:\s?`);
  const line = header.find((candidate) => prefix.test(candidate));
  if (line === undefined) {
    throw new HorizonsResponseError(`Horizons' header has no "${key}" line.`);
  }
  return line.replace(prefix, "").trim();
}

function checkHeader(header: readonly string[]): void {
  const expect = (key: string, pattern: RegExp, wanted: string): void => {
    const value = headerValue(header, key);
    if (!pattern.test(value)) {
      throw new HorizonsResponseError(
        `Horizons' "${key}" is "${value}"; this reader needs ${wanted}.`,
      );
    }
  };
  expect("Center body name", /^Earth \(399\)/, "Earth (399)");
  expect("Reference frame", /^ICRF$/, "ICRF");
  expect("Output units", /^KM-S$/, "KM-S");
  expect("Output type", /^GEOMETRIC cartesian states$/, "geometric states");
  expect("Output format", /^2 \(position and velocity\)$/, "VEC_TABLE='2'");
  // A CSV row's time-tag names no time scale, so the header's must be UT.
  expect("Start time", /\bUT$/, "TIME_TYPE='UT'");
  // With REF_PLANE='FRAME' the header had no "Reference plane" line on
  // 2026-11-18; one would mean another plane.
  const plane = header.find((line) => /^Reference plane\s*:/.test(line));
  if (plane !== undefined) {
    throw new HorizonsResponseError(
      `Horizons' table is on another plane ("${plane.trim()}"); this reader needs REF_PLANE='FRAME'.`,
    );
  }
}

function center(header: readonly string[]): HorizonsCenter {
  const site = headerValue(header, "Center-site name");
  if (site === "BODY CENTER") return { kind: "body center" };
  const geodetic = new RegExp(
    String.raw`^(${SIMPLE_NUMBER}), (${SIMPLE_NUMBER}), (${SIMPLE_NUMBER})\s+\{E-lon\(deg\),Lat\(deg\),Alt\(km\)\}$`,
  ).exec(headerValue(header, "Center geodetic"));
  if (geodetic === null) {
    throw new HorizonsResponseError(
      `Horizons' center site "${site}" has no geodetic place this reader can read.`,
    );
  }
  return {
    kind: "site",
    eastLongitudeDeg: Number(geodetic[1]),
    latitudeDeg: Number(geodetic[2]),
    altitudeKm: Number(geodetic[3]),
  };
}

function readStates(
  block: readonly string[],
  firstLineNumber: number,
): HorizonsState[] {
  const rows = block
    .map((line, offset) => ({ line, lineNumber: firstLineNumber + offset }))
    .filter(({ line }) => line.trim() !== "");
  const states: HorizonsState[] = [];
  let index = 0;
  while (index < rows.length) {
    const lineNumber = rows[index]?.lineNumber ?? firstLineNumber;
    const line = (offset: number): string => rows[index + offset]?.line ?? "";
    const csv = CSV_LINE.exec(line(0));
    let calendar: readonly string[];
    let numbers: readonly string[];
    if (csv !== null) {
      calendar = csv.slice(1, 8);
      numbers = csv.slice(8, 14);
      index += 1;
    } else {
      const time = DEFAULT_TIME_LINE.exec(line(0));
      const position = DEFAULT_POSITION_LINE.exec(line(1));
      const velocity = DEFAULT_VELOCITY_LINE.exec(line(2));
      if (time === null || position === null || velocity === null) {
        throw new HorizonsResponseError(
          `Horizons' table is not in the expected layout at line ${String(lineNumber)}: "${line(0).trim()}". It needs VEC_TABLE='2' in UT, in the default layout or as CSV.`,
        );
      }
      calendar = time.slice(1, 8);
      numbers = [...position.slice(1, 4), ...velocity.slice(1, 4)];
      index += 3;
    }
    const instantMs = calendarInstantMs(calendar, lineNumber);
    const previous = states.at(-1);
    if (previous !== undefined && instantMs <= previous.instantMs) {
      throw new HorizonsResponseError(
        `Horizons' states are not in increasing time at line ${String(lineNumber)}.`,
      );
    }
    const values = numbers.map((value) => Number(value) * METERS_PER_KILOMETER);
    states.push({
      instantMs,
      positionM: [values[0] ?? NaN, values[1] ?? NaN, values[2] ?? NaN],
      velocityMPerS: [values[3] ?? NaN, values[4] ?? NaN, values[5] ?? NaN],
    });
  }
  return states;
}

/** The UTC instant of a time-tag's year, month, day, hour, minute, second and fraction. */
function calendarInstantMs(
  [year, month, day, hour, minute, second, fraction]: readonly string[],
  lineNumber: number,
): number {
  const monthIndex = MONTHS.indexOf(month as (typeof MONTHS)[number]);
  // Four decimal places of a second; Horizons' requested steps are whole
  // seconds, so the rounding to a millisecond loses nothing.
  const fractionMs = Math.round(Number(fraction) / 10);
  const instantMs = Date.UTC(
    Number(year),
    monthIndex,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    fractionMs,
  );
  if (monthIndex < 0 || !Number.isFinite(instantMs)) {
    throw new HorizonsResponseError(
      `Horizons' time-tag at line ${String(lineNumber)} is not a date.`,
    );
  }
  return instantMs;
}

/** The header's SPACECRAFT TRAJECTORY paragraph, joined into one line. */
function trajectoryStatement(header: readonly string[]): string | undefined {
  const start = header.findIndex((line) =>
    /^\s*SPACECRAFT TRAJECTORY:\s*$/.test(line),
  );
  if (start < 0) return undefined;
  const words: string[] = [];
  for (const line of header.slice(start + 1)) {
    if (line.trim() === "") break;
    words.push(line.trim());
  }
  return words.length === 0 ? undefined : words.join(" ");
}

function lastTrackingData(
  statement: string,
): { readonly month: number; readonly day: number } | undefined {
  const match = /Last tracking data was ([A-Z][a-z]+) (\d{1,2})\b/.exec(
    statement,
  );
  if (match === null) return undefined;
  const month = FULL_MONTHS.indexOf(match[1] as (typeof FULL_MONTHS)[number]);
  // A word that is not a month's full name is a wording this reader does
  // not know: no date, as with no statement, rather than a refusal.
  if (month < 0) return undefined;
  const day = Number(match[2]);
  // The longest each month can be, in any year, since no year is given.
  const longest = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month];
  if (longest === undefined || day < 1 || day > longest) {
    throw new HorizonsResponseError(
      `Horizons' "Last tracking data was ${match[1] ?? ""} ${match[2] ?? ""}" is not a date.`,
    );
  }
  return { month: month + 1, day };
}

/** The rows of the header's "Trajectory files" table. */
function trajectoryFiles(header: readonly string[]): HorizonsTrajectoryFile[] {
  const start = header.findIndex((line) =>
    /^\s*Trajectory files\s+Start \(TDB\)\s+End \(TDB\)/.test(line),
  );
  if (start < 0) return [];
  const files: HorizonsTrajectoryFile[] = [];
  const row =
    /^\s*(\S+(?: \(merge\))?)\s+(\d{4}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2})\s+(\d{4}-[A-Z][a-z]{2}-\d{2} \d{2}:\d{2})\s*$/;
  for (const line of header.slice(start + 2)) {
    const match = row.exec(line);
    if (match === null) break;
    files.push({
      name: match[1] ?? "",
      startTdb: match[2] ?? "",
      endTdb: match[3] ?? "",
    });
  }
  return files;
}
