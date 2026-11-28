import {
  boolean,
  finiteNumber,
  integer,
  orNull,
  type JsonObject,
  type Path,
  type ReadResult,
  type ShapeCheck,
} from "../read-result";
import {
  correlationId as correlationIdRule,
  readSpaceXFile,
  type SpaceXFile,
} from "./spacex-file";

/** One mission's entry in the countdown file. */
export interface CountdownEntry {
  /** The key the entry is filed under, which joins it to the mission list. */
  correlationId: string;
  /**
   * T-zero as a UTC instant in milliseconds since the Unix epoch, from
   * `TZeroLaunchDate`. `null` when SpaceX has not set one yet, which is normal
   * for a mission further off.
   */
  tZeroMs: number | null;
  /** `TZeroPaused` as given. Not yet interpreted: its behavior through a hold is unobserved. */
  tZeroPaused: boolean | null;
  /** `TZeroStale` as given. Not yet interpreted. */
  tZeroStale: boolean | null;
  /** `PrimaryLaunchWindow`, when SpaceX gives one. */
  launchWindow: { openMs: number; closeMs: number } | null;
  /**
   * `TZeroValue` as given, carried untouched because its meaning is unknown
   * (-3496 in the Flight 15 snapshot). The rules for holds may come to rely
   * on it, so a value that is neither a number nor `null` is a shape change.
   */
  tZeroValue: number | null;
}

/** More entries than this is reported, not walked. The file held 4 on 2026-11-14. */
const MAX_ENTRIES = 1000;

// 2000-01-01 to 2100-01-01 UTC. A `Seconds` outside it is not a launch date.
const seconds = integer(
  "a whole number of seconds since 1970 between the years 2000 and 2100",
  946_684_800,
  4_102_444_800,
);
const nanos = integer(
  "a whole number of nanoseconds from 0 to 999999999",
  0,
  999_999_999,
);

/** A `{ Seconds, Nanos }` timestamp, such as `TZeroLaunchDate`, as milliseconds since 1970. */
function readTimestamp(
  check: ShapeCheck,
  object: JsonObject,
  path: Path,
  name: string,
  nullable: boolean,
): number | null {
  const at = [...path, name];
  const fieldValue = check.field(object, name);
  const timestamp = nullable
    ? check.objectOrNull(fieldValue, at)
    : check.object(fieldValue, at);
  if (!timestamp) return null;
  return (
    check.takeField(timestamp, at, "Seconds", seconds) * 1000 +
    check.takeField(timestamp, at, "Nanos", nanos) / 1_000_000
  );
}

function readLaunchWindow(
  check: ShapeCheck,
  entry: JsonObject,
  path: Path,
): CountdownEntry["launchWindow"] {
  const at = [...path, "PrimaryLaunchWindow"];
  const window = check.objectOrNull(
    check.field(entry, "PrimaryLaunchWindow"),
    at,
  );
  if (!window) return null;
  const openMs = readTimestamp(check, window, at, "Open", false) ?? 0;
  const closeMs = readTimestamp(check, window, at, "Close", false) ?? 0;
  return { openMs, closeMs };
}

/**
 * Reads the countdown file (`https://content.spacex.com/cms-assets/future_missions.json`):
 * an object keyed by correlation id. Every key is a mission's entry.
 */
export function readCountdown(
  input: unknown,
): ReadResult<CountdownEntry[], SpaceXFile> {
  return readSpaceXFile("countdown", input, (check, value) => {
    const file = check.object(value, []);
    if (!file) return [];
    const entries: CountdownEntry[] = [];
    for (const key of check.keys(file, [], MAX_ENTRIES)) {
      // Each mission's entry stands on its own: one that does not read is
      // left out.
      const entry = check.entry(() => readEntry(check, file, key));
      if (entry) entries.push(entry);
    }
    return entries;
  });
}

function readEntry(
  check: ShapeCheck,
  file: JsonObject,
  key: string,
): CountdownEntry | undefined {
  const path: Path = [{ key }];
  const correlationId = correlationIdRule.accept(key);
  if (typeof correlationId !== "string") {
    check.report(path, `a key of ${correlationIdRule.expected}`, key);
    return undefined;
  }
  const entry = check.object(check.field(file, key), path);
  if (!entry) return undefined;
  return {
    correlationId,
    tZeroMs: readTimestamp(check, entry, path, "TZeroLaunchDate", true),
    tZeroPaused: check.takeField(entry, path, "TZeroPaused", orNull(boolean)),
    tZeroStale: check.takeField(entry, path, "TZeroStale", orNull(boolean)),
    launchWindow: readLaunchWindow(check, entry, path),
    tZeroValue: check.takeField(
      entry,
      path,
      "TZeroValue",
      orNull(finiteNumber()),
    ),
  };
}
