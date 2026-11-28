// Readers and writers shared by the mission file, the status file and the
// mission list, built on the trajectory file's readers for untrusted JSON.
// Each reader takes a value and its path in the file, and throws a
// MalformedTrajectoriesError that names the path and says what was expected
// and what was found. Every length or count is checked before anything is
// done with each entry, so each check is linear in the file's size, and no
// message quotes a value longer than a name.

import { readUtcDateTimeMs, rounded } from "../file-json";
import { DECIMAL_PLACES } from "../trajectory-file/format";
import {
  describeValue,
  fail,
  readArray,
  readNumberWithin,
  readObject,
  readString,
} from "../trajectory-file/read-json";
import { PUBLISHED_FILE_LIMITS } from "./limits";

/**
 * Reads the top-level object of a published file: first its `format` and
 * `version`, so that a file of another kind or version is refused for that
 * reason rather than for a key it lacks, then the keys of this version.
 */
export function readFile(
  value: unknown,
  format: string,
  version: number,
  required: readonly string[],
  optional: readonly string[] = [],
): Readonly<Record<string, unknown>> {
  const head = readObject(value, "file", ["format", "version"]);
  if (head.format !== format) {
    fail(
      "file.format",
      `expected "${format}", got ${describeValue(head.format)}`,
    );
  }
  if (head.version !== version) {
    fail(
      "file.version",
      `this reader understands version ${String(version)} only, got ${describeValue(head.version)}`,
    );
  }
  return readObject(value, "file", required, optional);
}

/** Reads an array of at most `max` entries. */
export function readList(
  value: unknown,
  path: string,
  max: number,
): readonly unknown[] {
  const list = readArray(value, path);
  if (list.length > max) {
    fail(
      path,
      `holds ${String(list.length)} entries; at most ${String(max)} allowed`,
    );
  }
  return list;
}

/**
 * Reads a string of at most `maxLength` code units with at least one
 * character that is not white space. The length is checked first, so that
 * no message quotes a long string.
 */
export function readText(
  value: unknown,
  path: string,
  maxLength: number,
): string {
  const text = readString(value, path);
  if (text.length > maxLength) {
    fail(
      path,
      `is ${String(text.length)} characters long; at most ${String(maxLength)} allowed`,
    );
  }
  if (text.trim() === "") fail(path, "must be a non-empty name");
  return text;
}

/**
 * Reads a vehicle id, an event name, or any other name a message may quote,
 * with the same rules as a trajectory file's names.
 */
export function readName(value: unknown, path: string): string {
  return readText(value, path, PUBLISHED_FILE_LIMITS.maxNameLength);
}

/**
 * Reads a mission id: lowercase letters and digits in runs joined by single
 * hyphens, such as `starship-flight-15`, as SpaceX's own mission links are.
 * A page puts it in its own address, so it holds nothing that needs
 * escaping there.
 */
export function readMissionId(value: unknown, path: string): string {
  const id = readName(value, path);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    fail(
      path,
      `expected lowercase letters and digits joined by single hyphens, such as "starship-flight-15", got ${describeValue(id)}`,
    );
  }
  return id;
}

/**
 * Reads a mission-clock time, rounded to the millisecond as the files write
 * it, so that a rule judges the time that would be written, as the
 * trajectory file's rules do, and a file read and written again is
 * unchanged.
 */
export function readMissionClockSeconds(value: unknown, path: string): number {
  return roundedMissionClockSeconds(
    readNumberWithin(value, path, PUBLISHED_FILE_LIMITS.maxMissionClockSeconds),
  );
}

/** Reads the revision of a mission file or a trajectory file. */
export function readRevision(value: unknown, path: string): number {
  return readWholeNumber(value, path, 1, PUBLISHED_FILE_LIMITS.maxRevision);
}

/** Reads a whole number from `min` to `max`. */
export function readWholeNumber(
  value: unknown,
  path: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    fail(
      path,
      `expected a whole number from ${String(min)} to ${String(max)}, got ${describeValue(value)}`,
    );
  }
  return value;
}

const { earliestInstantMs, endOfInstantsMs } = PUBLISHED_FILE_LIMITS;

/** The range of instants the files hold, for messages. */
const INSTANT_RANGE = `from ${new Date(earliestInstantMs).toISOString()} to before ${new Date(endOfInstantsMs).toISOString()}`;

/**
 * Reads an instant written exactly as `Date.prototype.toISOString` writes
 * it, as the trajectory file writes a last measurement, within the range
 * `PUBLISHED_FILE_LIMITS` allows, and returns it in UTC milliseconds since
 * the Unix epoch.
 */
export function readInstantMs(value: unknown, path: string): number {
  const ms = readUtcDateTimeMs(value, path);
  if (ms < earliestInstantMs || ms >= endOfInstantsMs) {
    fail(
      path,
      `expected an instant ${INSTANT_RANGE}, got ${describeValue(value)}`,
    );
  }
  return ms;
}

/**
 * Writes an instant, given in UTC milliseconds since the Unix epoch, as
 * `readInstantMs` reads it. Throws a `MalformedTrajectoriesError` naming the
 * path in the model for one that is not a whole number of milliseconds in
 * the range the files hold, rather than write a file no reader accepts.
 */
export function instantJson(ms: number, path: string): string {
  if (
    !Number.isInteger(ms) ||
    ms < earliestInstantMs ||
    ms >= endOfInstantsMs
  ) {
    fail(
      path,
      `must be a whole number of milliseconds ${INSTANT_RANGE}, got ${String(ms)}`,
    );
  }
  return new Date(ms).toISOString();
}

/**
 * A mission-clock time rounded to the millisecond, as the trajectory file
 * writes times, so that a page compares like with like across the files.
 */
export function roundedMissionClockSeconds(
  missionClockSeconds: number,
): number {
  return rounded(missionClockSeconds, DECIMAL_PLACES.missionClockSeconds);
}
