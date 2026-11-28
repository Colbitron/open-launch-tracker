// Readers shared by the data folder's files, built on the trajectory file's
// readers for untrusted JSON. Each takes the value and its path, and throws a
// MalformedTrajectoriesError that names the path and says what is wrong.

import { LIMITS } from "../trajectory/limits";
import {
  fail,
  readArray,
  readFiniteNumber,
  readString,
} from "../trajectory-file/read-json";

const RADIANS_PER_DEGREE = Math.PI / 180;

export function at(path: string, index: number): string {
  return `${path}[${String(index)}]`;
}

/**
 * A name: a string with at least one character that is not white space, no
 * longer than the model allows, so that every name read here can be written
 * to a trajectory file.
 */
export function readName(value: unknown, path: string): string {
  const name = readString(value, path);
  if (name.length > LIMITS.maxNameLength) {
    fail(
      path,
      `is ${String(name.length)} characters long; at most ${String(LIMITS.maxNameLength)} allowed`,
    );
  }
  if (name.trim() === "") fail(path, "must be a non-empty name");
  return name;
}

/** A list of names, each listed once. */
export function readDistinctNames(
  value: unknown,
  path: string,
): readonly string[] {
  const names = readArray(value, path).map((name, index) =>
    readName(name, at(path, index)),
  );
  names.forEach((name, index) => {
    if (names.indexOf(name) !== index) {
      fail(at(path, index), `lists "${name}" a second time`);
    }
  });
  return names;
}

/** A finite number from `min` to `max`, both included. */
export function readNumberFromTo(
  value: unknown,
  path: string,
  { min, max }: { readonly min: number; readonly max: number },
): number {
  const number = readFiniteNumber(value, path);
  if (number < min || number > max) {
    fail(
      path,
      `must be from ${String(min)} to ${String(max)}, got ${String(number)}`,
    );
  }
  return number;
}

/** A mission-clock time within the model's limits. */
export function readMissionClockSeconds(value: unknown, path: string): number {
  return readNumberFromTo(value, path, {
    min: -LIMITS.maxMissionClockSeconds,
    max: LIMITS.maxMissionClockSeconds,
  });
}

/** An angle the data gives in degrees, within a range, in radians. */
export function readDegreesAsRadians(
  value: unknown,
  path: string,
  range: { readonly min: number; readonly max: number },
): number {
  return readNumberFromTo(value, path, range) * RADIANS_PER_DEGREE;
}

/** A latitude in degrees, in radians. */
export function readLatitudeRad(value: unknown, path: string): number {
  return readDegreesAsRadians(value, path, { min: -90, max: 90 });
}

/**
 * A longitude in degrees, from −180 (excluded) to 180, in radians, so that
 * one place has one longitude.
 */
export function readLongitudeRad(value: unknown, path: string): number {
  const degrees = readNumberFromTo(value, path, { min: -180, max: 180 });
  if (degrees === -180) fail(path, "must be above −180; write 180 instead");
  return degrees * RADIANS_PER_DEGREE;
}

/** A size that cannot be negative, such as a height above a site. */
export function readNonNegative(value: unknown, path: string): number {
  return readNumberFromTo(value, path, {
    min: 0,
    max: LIMITS.maxPositionComponentM,
  });
}
