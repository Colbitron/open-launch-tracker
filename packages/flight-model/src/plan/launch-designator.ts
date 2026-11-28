// A mission record's launch designator, as a record written by hand gives
// it, with its source (`flown.launchDesignator`): the launch's international
// designator without a piece, such as `2026-157`, by which CelesTrak's
// official orbit data of the launch's objects is asked. Its presence is a
// hand-written record's opt-in to having its second stage's target orbit
// corrected from its own payloads' measured orbit
// (`correctOrbitFromMeasurement`). Pure.

import {
  fail,
  readArray,
  readObject,
  readString,
} from "../trajectory-file/read-json";

/** A launch designator: the launch's year and number, as CelesTrak's `INTDES` takes it. */
const LAUNCH_DESIGNATOR = /^[0-9]{4}-[0-9]{3}$/u;

/** A record's launch designator, read. */
export interface RecordLaunchDesignator {
  /** Such as `2026-157`. */
  readonly designator: string;
  /** The id of the Launch Library 2 launch the designator is given for. */
  readonly launchLibrary2Id: string;
  /** Where it was read. */
  readonly source: string;
}

/**
 * The record's `flown.launchDesignator`, read, or `undefined` where the
 * record gives none. It must give its `value`, of the form `yyyy-nnn`, the
 * `launchLibrary2Id` of the launch it is given for, its `source`, and
 * `quotes`, of which one holds the value as the source wrote it; a
 * designator is never guessed from a mission's name. Throws a
 * {@link MalformedTrajectoriesError} naming the path for one that does not.
 */
export function readLaunchDesignator(
  record: unknown,
): RecordLaunchDesignator | undefined {
  if (typeof record !== "object" || record === null) return undefined;
  const flown = (record as { flown?: unknown }).flown;
  if (typeof flown !== "object" || flown === null) return undefined;
  const given = (flown as { launchDesignator?: unknown }).launchDesignator;
  if (given === undefined) return undefined;
  const path = "record.flown.launchDesignator";
  const read = readObject(given, path, [
    "value",
    "launchLibrary2Id",
    "source",
    "quotes",
  ]);
  const designator = readString(read.value, `${path}.value`);
  if (!LAUNCH_DESIGNATOR.test(designator)) {
    fail(
      `${path}.value`,
      `must be a launch designator, a year and a launch number such as "2026-157"; got ${JSON.stringify(designator)}`,
    );
  }
  const launchLibrary2Id = readString(
    read.launchLibrary2Id,
    `${path}.launchLibrary2Id`,
  );
  if (launchLibrary2Id.trim() === "") {
    fail(`${path}.launchLibrary2Id`, "must be a non-empty id");
  }
  const source = readString(read.source, `${path}.source`);
  if (source.trim() === "") fail(`${path}.source`, "must name a source");
  const quotes = readArray(read.quotes, `${path}.quotes`).map((quote, index) =>
    readString(quote, `${path}.quotes[${String(index)}]`),
  );
  if (!quotes.some((quote) => quote.includes(designator))) {
    fail(
      `${path}.quotes`,
      `must quote the source's own words that give "${designator}"`,
    );
  }
  return { designator, launchLibrary2Id, source };
}
