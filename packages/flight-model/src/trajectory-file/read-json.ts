// Small readers for untrusted JSON values. Each takes the value and its path
// in the file, and throws a MalformedTrajectoriesError that names the path
// and says what was expected and what was found.

import { MalformedTrajectoriesError } from "../trajectory/well-formed";

export function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  switch (typeof value) {
    case "string":
      return JSON.stringify(
        value.length > 40 ? `${value.slice(0, 40)}…` : value,
      );
    case "number":
    case "boolean":
      return String(value);
    case "object":
      return "an object";
    default:
      return typeof value;
  }
}

export function fail(path: string, problem: string): never {
  throw new MalformedTrajectoriesError(path, problem);
}

function expected(path: string, what: string, value: unknown): never {
  fail(path, `expected ${what}, got ${describeValue(value)}`);
}

/**
 * Reads an object that must have the given required keys and may have the
 * given optional ones. It returns a new object holding only those keys, so
 * any other key in the file is ignored and never copied anywhere: a newer
 * file that adds keys still reads, as the version policy in
 * docs/published-files.md requires. Only the object's own keys count, never inherited ones.
 */
export function readObject(
  value: unknown,
  path: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    expected(path, "an object", value);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) fail(path, `is missing "${key}"`);
  }
  // No prototype, so that a key such as "__proto__" or "toString" is only
  // ever a plain entry.
  const known = Object.create(null) as Record<string, unknown>;
  for (const key of [...required, ...optional]) {
    if (Object.hasOwn(value, key)) {
      known[key] = (value as Readonly<Record<string, unknown>>)[key];
    }
  }
  return known;
}

export function readArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) expected(path, "an array", value);
  return value as readonly unknown[];
}

export function readString(value: unknown, path: string): string {
  if (typeof value !== "string") expected(path, "a string", value);
  return value;
}

export function readFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    expected(path, "a finite number", value);
  }
  return value;
}

/**
 * Reads a finite number no further from zero than a limit, in the same words
 * as `assertWellFormed`, but with the path in the file.
 */
export function readNumberWithin(
  value: unknown,
  path: string,
  max: number,
): number {
  const number = readFiniteNumber(value, path);
  if (Math.abs(number) > max) {
    fail(
      path,
      `is ${String(number)}; at most ${String(max)} either way allowed`,
    );
  }
  return number;
}

export function readBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") expected(path, "true or false", value);
  return value;
}

export function readOneOf<T extends string>(
  value: unknown,
  path: string,
  allowed: readonly T[],
): T {
  const found = allowed.find((option) => option === value);
  if (found === undefined) {
    expected(path, allowed.map((option) => `"${option}"`).join(" or "), value);
  }
  return found;
}
