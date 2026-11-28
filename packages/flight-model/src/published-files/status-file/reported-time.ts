// A reported time, as the status file writes it: an instant written to its
// precision and no finer, beside the precision, so that a time known to the
// minute cannot be read as one known to the second.

import {
  describeValue,
  fail,
  readObject,
} from "../../trajectory-file/read-json";
import { PUBLISHED_FILE_LIMITS } from "../limits";
import { readName } from "../read";
import type { ReportedTimeJson } from "./format";
import { TIME_PRECISION_MS, TIME_PRECISIONS } from "./mission-status";
import type { ReportedTime, TimePrecision } from "./mission-status";

/** How each precision is written, as an example and as a pattern. */
const SHAPES: Readonly<
  Record<TimePrecision, { readonly example: string; readonly pattern: RegExp }>
> = {
  second: {
    example: "2026-11-14T21:20:10Z",
    pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
  },
  minute: {
    example: "2026-11-14T21:20Z",
    pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/,
  },
};

/** The instant at `ms`, written to `precision`. */
function written(ms: number, precision: TimePrecision): string {
  const iso = new Date(ms).toISOString();
  return precision === "second"
    ? `${iso.slice(0, 19)}Z`
    : `${iso.slice(0, 16)}Z`;
}

/**
 * Reads a reported time. A precision this version does not know leaves the
 * time out (undefined), and the outcome is kept without it; a time of a
 * known precision that is not written exactly to it, or that is not a real
 * instant in the range the files hold, is refused.
 */
export function readReportedTime(
  value: unknown,
  path: string,
): ReportedTime | undefined {
  // The precision first: with one this version does not know, nothing
  // else in the object is read, whatever its shape.
  const json = readObject(value, path, ["precision"], ["utc"]);
  const reportedPrecision = readName(json.precision, `${path}.precision`);
  const precision = TIME_PRECISIONS.find(
    (known) => known === reportedPrecision,
  );
  if (precision === undefined) return undefined;
  if (!("utc" in json)) fail(path, 'is missing "utc"');
  const utc = readName(json.utc, `${path}.utc`);
  const { example, pattern } = SHAPES[precision];
  const ms = pattern.test(utc)
    ? Date.parse(precision === "minute" ? `${utc.slice(0, -1)}:00Z` : utc)
    : Number.NaN;
  // Date.parse accepts some dates that do not exist, such as 30 February,
  // so the instant is written again and compared.
  if (Number.isNaN(ms) || written(ms, precision) !== utc) {
    fail(
      `${path}.utc`,
      `expected a UTC time to the ${precision}, such as "${example}", got ${describeValue(utc)}`,
    );
  }
  const { earliestInstantMs, endOfInstantsMs } = PUBLISHED_FILE_LIMITS;
  if (ms < earliestInstantMs || ms >= endOfInstantsMs) {
    fail(
      `${path}.utc`,
      `expected an instant from ${new Date(earliestInstantMs).toISOString()} to before ${new Date(endOfInstantsMs).toISOString()}, got ${describeValue(utc)}`,
    );
  }
  return { startMs: ms, precision };
}

/**
 * Writes a reported time as `readReportedTime` reads it. Throws a
 * `MalformedTrajectoriesError` naming the path in the model for a start
 * that is not a whole number of the precision's units, which would claim
 * a finer time than the precision, or that is outside the files' range.
 */
export function reportedTimeJson(
  time: ReportedTime,
  path: string,
): ReportedTimeJson {
  const { startMs, precision } = time;
  const { earliestInstantMs, endOfInstantsMs } = PUBLISHED_FILE_LIMITS;
  if (
    !Number.isInteger(startMs) ||
    startMs % TIME_PRECISION_MS[precision] !== 0 ||
    startMs < earliestInstantMs ||
    startMs >= endOfInstantsMs
  ) {
    fail(
      `${path}.startMs`,
      `must be the start of a whole ${precision} in the range the files hold, got ${String(startMs)}`,
    );
  }
  return { utc: written(startMs, precision), precision };
}

/** The end of a reported time's span: the first instant after it. */
export function reportedTimeEndMs(time: ReportedTime): number {
  return time.startMs + TIME_PRECISION_MS[time.precision];
}
