// Helpers shared by the readers and writers of every published file: the
// trajectory file in src/trajectory-file/ and the mission file, status file
// and mission list in src/published-files/.

import { powerOfTen } from "./math/math";
import { describeValue, fail, readString } from "./trajectory-file/read-json";

/** The path of an array's entry, such as `file.events[3]`. */
export function at(path: string, index: number): string {
  return `${path}[${String(index)}]`;
}

/**
 * Parses untrusted text as JSON, or throws a `MalformedTrajectoriesError`
 * at `file` with a short reason.
 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // The engine's message can quote the input; keep it short.
    const shortReason =
      reason.length > 200 ? `${reason.slice(0, 200)}…` : reason;
    return fail("file", `is not valid JSON (${shortReason})`);
  }
}

/** The longest date-time `Date.prototype.toISOString` writes. */
const MAX_DATE_TIME_LENGTH = "+275760-09-13T00:00:00.000Z".length;

/**
 * Reads a date-time exactly as `Date.prototype.toISOString` writes it, and
 * returns it in UTC milliseconds since the Unix epoch. A string longer than
 * any such date-time is refused without being parsed.
 */
export function readUtcDateTimeMs(value: unknown, path: string): number {
  const text = readString(value, path);
  const ms = text.length > MAX_DATE_TIME_LENGTH ? Number.NaN : Date.parse(text);
  if (Number.isNaN(ms) || new Date(ms).toISOString() !== text) {
    fail(
      path,
      `expected a UTC date-time such as "2026-11-14T03:00:00.000Z", got ${describeValue(text)}`,
    );
  }
  return ms;
}

/** A number rounded to so many decimal places, as the files write numbers. */
export function rounded(value: number, decimalPlaces: number): number {
  const factor = powerOfTen(decimalPlaces);
  // Adding zero turns a rounded −0 into 0.
  return Math.round(value * factor) / factor + 0;
}

/** The length of a text in bytes of UTF-8. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    bytes +=
      codePoint < 0x80
        ? 1
        : codePoint < 0x800
          ? 2
          : codePoint < 0x10000
            ? 3
            : 4;
  }
  return bytes;
}
