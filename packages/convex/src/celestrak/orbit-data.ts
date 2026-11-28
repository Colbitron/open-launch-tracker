import {
  finiteNumber,
  identifier,
  integer,
  readSourceFile,
  REJECTED,
  type JsonObject,
  type Path,
  type ReadResult,
  type Rule,
  type ShapeCheck,
} from "../read-result";
import { utcTime } from "../utc-time";
import {
  MAX_MEAN_MOTION_REV_PER_DAY,
  MIN_MEAN_MOTION_REV_PER_DAY,
  twoBodyApsisAltitudesM,
} from "./apsis-altitudes";

/**
 * CelesTrak's two kinds of orbit data, both in its JSON format. Official
 * element sets (`"orbitData"`) come from the US Space Force's catalog;
 * supplemental data (`"supplementalOrbitData"`) is built from operators'
 * own figures, such as SpaceX's for a Starlink payload batch, and says
 * whose in `DATA_SOURCE`.
 */
export type CelesTrakFile = "orbitData" | "supplementalOrbitData";

const ORBIT_DATA_NAME = "CelesTrak orbit data";
const SUPPLEMENTAL_ORBIT_DATA_NAME = "CelesTrak supplemental orbit data";

/**
 * What every element set holds, whatever its kind: one object's mean orbit
 * at an epoch, in the form SGP4, the propagator these elements are made
 * for, takes. Units are CelesTrak's, named in each field. Nothing here
 * propagates it.
 */
export interface ElementSetFields {
  /** `OBJECT_NAME`, such as a payload's name. */
  name: string;
  /** `OBJECT_ID`: the international designator, such as "2026-001A". */
  internationalDesignator: string;
  /**
   * `NORAD_CAT_ID`: the catalog number. Not limited to five digits:
   * new catalog numbers passed 99999 in 2026.
   */
  catalogNumber: number;
  /**
   * `EPOCH` as a UTC instant in milliseconds since the Unix epoch, keeping
   * its fraction of a millisecond. Keep it as a number: a `Date`, or a
   * column of whole milliseconds, drops the fraction, up to a millisecond,
   * which is about 7.7 m along the orbit of an object in low Earth orbit.
   */
  epochMs: number;
  /**
   * `MEAN_MOTION`: revolutions a day, from `MIN_MEAN_MOTION_REV_PER_DAY`
   * (about 0.0047) to `MAX_MEAN_MOTION_REV_PER_DAY` (about 17.04), the
   * range of an orbit around the Earth above its surface.
   */
  meanMotionRevPerDay: number;
  /** `ECCENTRICITY`, from 0 up to but not including 1. */
  eccentricity: number;
  /** `INCLINATION`, from 0 to 180. */
  inclinationDegrees: number;
  /** `RA_OF_ASC_NODE`: right ascension of the ascending node, from 0 to 360. */
  ascendingNodeRightAscensionDegrees: number;
  /** `ARG_OF_PERICENTER`: argument of pericenter, from 0 to 360. */
  argumentOfPericenterDegrees: number;
  /** `MEAN_ANOMALY`, from 0 to 360. */
  meanAnomalyDegrees: number;
  /** `BSTAR`: SGP4's drag term, in inverse Earth radii. */
  bstarPerEarthRadius: number;
}

/**
 * An element set from CelesTrak's official orbit data, read as
 * `"orbitData"`, which had no `DATA_SOURCE`. Of the two kinds, only its
 * elements may be published, so code that publishes elements should accept
 * this type alone: a `SupplementalElementSet` does not fit it.
 */
export interface OfficialElementSet extends ElementSetFields {
  kind: "official";
}

/**
 * An element set from CelesTrak's supplemental orbit data, read as
 * `"supplementalOrbitData"`: an operator's figures, such as SpaceX's.
 * CelesTrak states no redistribution terms for them, so publish only
 * positions derived from them, never the elements ("CelesTrak" in
 * docs/spec/data-sources.md).
 */
export interface SupplementalElementSet extends ElementSetFields {
  kind: "supplemental";
  /**
   * `DATA_SOURCE`, naming whose figures these are. Treat the element set as
   * an operator's figures whatever this says.
   */
  dataSource: string;
}

/** An element set of either kind; `kind` tells them apart. */
export type ElementSet = OfficialElementSet | SupplementalElementSet;

/** More than this is reported, not walked. CelesTrak's largest groups hold some tens of thousands. */
const MAX_ELEMENT_SETS = 100_000;

const DESIGNATOR = /^\d{4}-\d{3}[A-Z]{1,3}$/;
const designator: Rule<string> = {
  expected:
    "an international designator: a year, a launch number and a piece, such as 2026-001A",
  accept: (value) =>
    typeof value === "string" && DESIGNATOR.test(value) ? value : REJECTED,
  fallback: "",
};
const catalogNumber = integer(
  "a whole number from 1 to 999999999",
  1,
  999_999_999,
);
const epoch = utcTime("none");
const meanMotion = finiteNumber(
  `revolutions a day from ${MIN_MEAN_MOTION_REV_PER_DAY.toFixed(4)} to ${MAX_MEAN_MOTION_REV_PER_DAY.toFixed(2)}, the range of an orbit around the Earth above its surface`,
  MIN_MEAN_MOTION_REV_PER_DAY,
  MAX_MEAN_MOTION_REV_PER_DAY,
);
const eccentricity: Rule<number> = {
  expected: "a number from 0 up to but not including 1",
  accept: (value) =>
    typeof value === "number" && value >= 0 && value < 1 ? value : REJECTED,
  fallback: 0,
};
const inclination = finiteNumber("degrees from 0 to 180", 0, 180);
const angle = finiteNumber("degrees from 0 to 360", 0, 360);
const bstar = finiteNumber();

/**
 * Reads orbit data in CelesTrak's JSON format: a list of element sets, the
 * answer to a query such as one by launch designator. `file` says which
 * kind was asked for, because the publishing rule depends on it, and the
 * kind is carried in the result's type and in each element set's `kind`:
 *
 * - `"orbitData"` gives `OfficialElementSet`s. An element set there that
 *   has a `DATA_SOURCE`, whatever it holds, is reported and left out: it
 *   cannot be shown to be official, so it fails closed.
 * - `"supplementalOrbitData"` gives `SupplementalElementSet`s, and
 *   `DATA_SOURCE` is required, so that a renamed or missing one is reported
 *   rather than read.
 * - Any other value of `file`, which the types rule out, is a programming
 *   error: the result is `unusable` and says so, and nothing is read.
 *
 * Each element set stands on its own, so one that does not read is left
 * out and the others still read. A field is read only if the element set
 * describes an orbit: eccentricity below 1, inclination from 0 to 180
 * degrees, a mean motion an object around the Earth and above its surface
 * can have, and an epoch that is a real time. An element set whose perigee
 * would lie below the surface is reported too.
 *
 * An empty list is a shape change. CelesTrak answers a query with no data
 * with an HTTP 404 whose body is the text "No GP data found" (seen on
 * 2026-11-17), and the fetcher must never hand an answer that is not a
 * success to this reader: see the package README. A CSV answer is read
 * through `csvRecords` (csv.ts) first.
 */
export function readCelesTrakOrbitData(
  input: unknown,
  file: "orbitData",
): ReadResult<OfficialElementSet[], "orbitData">;
export function readCelesTrakOrbitData(
  input: unknown,
  file: "supplementalOrbitData",
): ReadResult<SupplementalElementSet[], "supplementalOrbitData">;
export function readCelesTrakOrbitData(
  input: unknown,
  file: CelesTrakFile,
):
  | ReadResult<OfficialElementSet[], "orbitData">
  | ReadResult<SupplementalElementSet[], "supplementalOrbitData">;
export function readCelesTrakOrbitData(
  input: unknown,
  file: CelesTrakFile,
): ReadResult<ElementSet[], CelesTrakFile> {
  // Compared one by one, so that no value of `file` from outside the types,
  // such as "__proto__", can reach a lookup.
  switch (file) {
    case "orbitData":
      return readElementSets(file, ORBIT_DATA_NAME, input, readOfficial);
    case "supplementalOrbitData":
      return readElementSets(
        file,
        SUPPLEMENTAL_ORBIT_DATA_NAME,
        input,
        readSupplemental,
      );
    default:
      // `file` is quoted nowhere: it is not one of ours.
      return {
        outcome: "unusable",
        file,
        reason: `${ORBIT_DATA_NAME}: the reader was asked for a kind other than "orbitData" or "supplementalOrbitData", which is a programming error, so nothing was read.`,
      };
  }
}

function readElementSets<T extends ElementSet, F extends CelesTrakFile>(
  file: F,
  fileName: string,
  input: unknown,
  readOne: (check: ShapeCheck, record: JsonObject, at: Path) => T,
): ReadResult<T[], F> {
  return readSourceFile(file, fileName, input, (check, value) => {
    const elementSets: T[] = [];
    const entries = check.array(value, [], MAX_ELEMENT_SETS);
    if (!entries) return elementSets;
    if (entries.length === 0) {
      check.report([], "an array of at least one element set", entries);
      return elementSets;
    }
    for (const [index, entry] of entries.entries()) {
      const elementSet = check.entry(() => {
        const at = [index];
        const record = check.object(entry, at);
        return record ? readOne(check, record, at) : undefined;
      });
      if (elementSet) elementSets.push(elementSet);
    }
    return elementSets;
  });
}

function readOfficial(
  check: ShapeCheck,
  record: JsonObject,
  at: Path,
): OfficialElementSet {
  const fields = readFields(check, record, at);
  if (check.has(record, "DATA_SOURCE")) {
    check.unexpectedKey(
      [...at, "DATA_SOURCE"],
      "no DATA_SOURCE: official element sets have none, and one that has it may be an operator's figures",
      check.field(record, "DATA_SOURCE"),
    );
  }
  return { kind: "official", ...fields };
}

function readSupplemental(
  check: ShapeCheck,
  record: JsonObject,
  at: Path,
): SupplementalElementSet {
  return {
    kind: "supplemental",
    ...readFields(check, record, at),
    dataSource: check.takeField(record, at, "DATA_SOURCE", identifier),
  };
}

function readFields(
  check: ShapeCheck,
  record: JsonObject,
  at: Path,
): ElementSetFields {
  const before = check.reported;
  const fields: ElementSetFields = {
    name: check.takeField(record, at, "OBJECT_NAME", identifier),
    internationalDesignator: check.takeField(
      record,
      at,
      "OBJECT_ID",
      designator,
    ),
    catalogNumber: check.takeField(record, at, "NORAD_CAT_ID", catalogNumber),
    epochMs: check.takeField(record, at, "EPOCH", epoch),
    meanMotionRevPerDay: check.takeField(record, at, "MEAN_MOTION", meanMotion),
    eccentricity: check.takeField(record, at, "ECCENTRICITY", eccentricity),
    inclinationDegrees: check.takeField(record, at, "INCLINATION", inclination),
    ascendingNodeRightAscensionDegrees: check.takeField(
      record,
      at,
      "RA_OF_ASC_NODE",
      angle,
    ),
    argumentOfPericenterDegrees: check.takeField(
      record,
      at,
      "ARG_OF_PERICENTER",
      angle,
    ),
    meanAnomalyDegrees: check.takeField(record, at, "MEAN_ANOMALY", angle),
    bstarPerEarthRadius: check.takeField(record, at, "BSTAR", bstar),
  };
  if (check.reported === before) checkPerigee(check, record, at, fields);
  return fields;
}

/**
 * Reports an element set whose perigee, by the two-body method, would lie
 * below the surface: closer to Earth's center than the WGS 84 equatorial
 * radius. Its mean motion and eccentricity are each in range, but together
 * they describe no orbit.
 */
function checkPerigee(
  check: ShapeCheck,
  record: JsonObject,
  at: Path,
  fields: ElementSetFields,
): void {
  const altitudes = twoBodyApsisAltitudesM(fields);
  if (altitudes && altitudes.perigeeAltitudeM >= 0) return;
  const perigeeText = altitudes
    ? `, a perigee ${(-altitudes.perigeeAltitudeM / 1000).toFixed(1)} km below the surface`
    : "";
  check.report(
    [...at, "ECCENTRICITY"],
    "an eccentricity that, with MEAN_MOTION, keeps the perigee above the surface",
    check.field(record, "ECCENTRICITY"),
    `the number ${String(fields.eccentricity)}${perigeeText}`,
  );
}
