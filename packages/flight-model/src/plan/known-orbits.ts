// The table of known orbits (data/known-orbits.json): a typical orbit for
// each family of missions from one pad, booster return and direction flown,
// for an Upcoming mission that rule 2 of "Launch direction and target orbit"
// (docs/spec/flight-model.md) applies to. Its reader; the launch direction
// and the droneship a row gives; and the row a mission gets. Pure. A row
// is applied to a generated record by generating/lay-orbit.ts, which the
// generation job calls ahead of rule 3 (generating/ascent-to-staging.ts),
// whose lookup names a row rule 2 passed over.

import type { Orbit } from "../geometry/orbit";
import { LIMITS } from "../trajectory/limits";
import {
  fail,
  readArray,
  readBoolean,
  readObject,
  readOneOf,
} from "../trajectory-file/read-json";
import type {
  DirectionFlown,
  DroneshipPositionRow,
  DroneshipPositionTable,
} from "./droneship-positions";
import { typicalDroneshipPosition } from "./droneship-positions";
import { launchAzimuths, launchDirectionFromOrbit } from "./launch-azimuths";
import type { LaunchDirection, TypicalDroneshipPosition } from "./mission-plan";
import {
  at,
  readDegreesAsRadians,
  readName,
  readNumberFromTo,
} from "./read-data";
import type { Site, SiteCatalog } from "./sites";

/**
 * How a mission's booster returns, as a generated record's
 * `vehicles[].plannedReturn.kind` gives it (generating/planned-return.ts).
 */
export type BoosterReturn =
  "droneship" | "landing-zone" | "splashdown" | "no-landing";

const BOOSTER_RETURNS: readonly BoosterReturn[] = [
  "droneship",
  "landing-zone",
  "splashdown",
  "no-landing",
];

/**
 * What a row's orbit is: the orbit the upper stage reaches by its payload's
 * deployment (`insertion`), or one its payloads hold early in their
 * operations, after they have moved (`early-operations`), as GCAT's
 * figures are, which an upper stage does not fly to.
 */
export type KnownOrbitKind = "insertion" | "early-operations";

/** A family of missions: those whose SpaceX link its pattern matches. */
export interface MissionFamily {
  readonly id: string;
  /**
   * The file's pattern, anchored at both ends by the reader, `^(?:…)$`, so
   * that it matches only a whole link, whatever the pattern holds.
   */
  readonly linkPattern: RegExp;
}

/** One row of the table of known orbits. */
export interface KnownOrbitRow {
  readonly id: string;
  readonly pad: Site;
  readonly family: MissionFamily;
  readonly boosterReturn: BoosterReturn;
  readonly directionFlown: DirectionFlown;
  /**
   * Whether the row is the one a mission of its family, pad and booster
   * return gets when its direction is not known. At most one row of each
   * is.
   */
  readonly isDefault: boolean;
  readonly targetOrbit: Orbit;
  readonly orbitKind: KnownOrbitKind;
  /**
   * The droneship's row of the table of typical droneship positions, for a
   * row whose booster lands on one, and for no other.
   */
  readonly droneshipRow?: DroneshipPositionRow;
}

/** The table's rows by `id`, in the order the file lists them. */
export type KnownOrbitTable = ReadonlyMap<string, KnownOrbitRow>;

/** Where a source in the data folder's own mission records begins. */
const MISSION_RECORD_SOURCE = "data/missions/";

/**
 * Reads the table of known orbits (`data/known-orbits.json`, parsed),
 * given the sites and the table of typical droneship positions, read.
 * Throws a `MalformedTrajectoriesError` naming the first problem and
 * where it is, with paths starting `knownOrbits`. Besides the shape of
 * each value, it refuses:
 *
 * - a family `id` given twice, or a `linkPattern` that is not a regular
 *   expression on its own (the reader anchors it at both ends, so that it
 *   matches only a whole link);
 * - a row `id` given twice, two rows for one pad, family, booster return
 *   and direction flown, and two default rows for one pad, family and
 *   booster return;
 * - a pad not in the sites file, a `familyId` not among the families;
 * - a `targetOrbit` or `directionFlownSource` without a `source`; one
 *   whose source is a mission record of the data folder
 *   (`data/missions/…`) without its `sourceField` or without
 *   `recordSources`, at least one, each with its `source`: the record's
 *   own sources, carried through;
 * - an apogee below the perigee, an inclination outside 0° to 180°, an
 *   `orbitKind` other than `insertion` and `early-operations`;
 * - an orbit that no direct ascent from the pad reaches (`launchAzimuths`),
 *   and a direction flown that the orbit contradicts
 *   (`launchDirectionFromOrbit`);
 * - a booster returning to a droneship without a `droneshipRowId`, a
 *   `droneshipRowId` on any other, and one that names no row of the
 *   droneship table, a row for another pad, or one for another direction
 *   than the row's own or `any`.
 *
 * Keys this reader does not need, such as quotations and reasoning, are
 * ignored.
 */
export function readKnownOrbits(
  json: unknown,
  sites: SiteCatalog,
  droneshipPositions: DroneshipPositionTable,
): KnownOrbitTable {
  const root = "knownOrbits";
  const file = readObject(json, root, ["families", "rows"]);
  const families = readFamilies(file.families, `${root}.families`);
  const rows = new Map<string, KnownOrbitRow>();
  const keys = new Map<string, string>();
  const defaults = new Map<string, string>();
  readArray(file.rows, `${root}.rows`).forEach((value, index) => {
    const path = at(`${root}.rows`, index);
    const row = readObject(
      value,
      path,
      [
        "id",
        "padSiteId",
        "familyId",
        "boosterReturn",
        "directionFlown",
        "directionFlownSource",
        "default",
        "targetOrbit",
      ],
      ["droneshipRowId"],
    );
    const id = readName(row.id, `${path}.id`);
    if (rows.has(id)) fail(`${path}.id`, `"${id}" is given twice`);
    const padId = readName(row.padSiteId, `${path}.padSiteId`);
    const pad = sites.get(padId);
    if (pad === undefined) {
      fail(`${path}.padSiteId`, `no site "${padId}" in the sites file`);
    }
    const familyId = readName(row.familyId, `${path}.familyId`);
    const family = families.get(familyId);
    if (family === undefined) {
      fail(`${path}.familyId`, `no family "${familyId}" among the families`);
    }
    const boosterReturn = readOneOf(
      row.boosterReturn,
      `${path}.boosterReturn`,
      BOOSTER_RETURNS,
    );
    const directionFlown = readOneOf(
      row.directionFlown,
      `${path}.directionFlown`,
      ["northeast", "southeast", "southwest", "northwest"],
    );
    readSourced(row.directionFlownSource, `${path}.directionFlownSource`);
    const isDefault = readBoolean(row.default, `${path}.default`);

    const key = JSON.stringify([
      padId,
      familyId,
      boosterReturn,
      directionFlown,
    ]);
    const same = keys.get(key);
    if (same !== undefined) {
      fail(
        path,
        `is for the same pad, family, booster return and direction flown as row "${same}"`,
      );
    }
    keys.set(key, id);
    if (isDefault) {
      const group = JSON.stringify([padId, familyId, boosterReturn]);
      const other = defaults.get(group);
      if (other !== undefined) {
        fail(
          `${path}.default`,
          `row "${other}" is already the default for this pad, family and booster return`,
        );
      }
      defaults.set(group, id);
    }

    const orbitPath = `${path}.targetOrbit`;
    const { targetOrbit, orbitKind } = readTargetOrbit(
      row.targetOrbit,
      orbitPath,
    );
    const latitudeRad = pad.position.latitudeRad;
    refuseRangeError(`${orbitPath}.inclinationDeg`, () =>
      launchAzimuths(targetOrbit, latitudeRad),
    );
    refuseRangeError(`${path}.directionFlown`, () =>
      launchDirectionFromOrbit(targetOrbit, latitudeRad, directionFlown),
    );
    const droneshipRow = readDroneshipRow(
      row.droneshipRowId,
      path,
      { pad, boosterReturn, directionFlown },
      droneshipPositions,
    );
    rows.set(id, {
      id,
      pad,
      family,
      boosterReturn,
      directionFlown,
      isDefault,
      targetOrbit,
      orbitKind,
      ...(droneshipRow === undefined ? {} : { droneshipRow }),
    });
  });
  return rows;
}

/** Refuses, at a path, the row a call throws a `RangeError` for. */
function refuseRangeError(path: string, call: () => unknown): void {
  try {
    call();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    fail(path, `does not fit the row: ${error.message}`);
  }
}

function readFamilies(
  value: unknown,
  path: string,
): ReadonlyMap<string, MissionFamily> {
  const families = new Map<string, MissionFamily>();
  readArray(value, path).forEach((entry, index) => {
    const familyPath = at(path, index);
    const family = readObject(entry, familyPath, ["id", "linkPattern"]);
    const id = readName(family.id, `${familyPath}.id`);
    if (families.has(id)) fail(`${familyPath}.id`, `"${id}" is given twice`);
    const patternPath = `${familyPath}.linkPattern`;
    const pattern = readName(family.linkPattern, patternPath);
    let linkPattern: RegExp;
    try {
      // Compiled alone first, so that it is a whole expression whose
      // parentheses balance: one such as "a)|(b" would otherwise close the
      // group below and leave each half anchored at one end only.
      new RegExp(pattern, "u");
      linkPattern = new RegExp(`^(?:${pattern})$`, "u");
    } catch (error) {
      fail(
        patternPath,
        `is not a regular expression: ${(error as Error).message}`,
      );
    }
    families.set(id, { id, linkPattern });
  });
  return families;
}

/**
 * A fact's source, as data/README.md's "A source beside every number"
 * gives one; and, where it is a mission record of the data folder, the
 * field of the record it is and the record's own sources, carried through.
 */
function readSourced(value: unknown, path: string): void {
  const sourced = readObject(
    value,
    path,
    ["source"],
    ["sourceField", "recordSources"],
  );
  const source = readName(sourced.source, `${path}.source`);
  if (!source.startsWith(MISSION_RECORD_SOURCE)) return;
  const fromRecord = readObject(value, path, ["sourceField", "recordSources"]);
  readName(fromRecord.sourceField, `${path}.sourceField`);
  const recordSourcesPath = `${path}.recordSources`;
  const recordSources = readArray(fromRecord.recordSources, recordSourcesPath);
  if (recordSources.length === 0) {
    fail(
      recordSourcesPath,
      "must give the record's own sources, at least one, since the record is not itself where the figure was published",
    );
  }
  recordSources.forEach((recordSource, index) => {
    const sourcePath = at(recordSourcesPath, index);
    readName(
      readObject(recordSource, sourcePath, ["source"]).source,
      `${sourcePath}.source`,
    );
  });
}

function readTargetOrbit(
  value: unknown,
  path: string,
): { readonly targetOrbit: Orbit; readonly orbitKind: KnownOrbitKind } {
  const orbit = readObject(value, path, [
    "perigeeAltitudeM",
    "apogeeAltitudeM",
    "inclinationDeg",
    "orbitKind",
  ]);
  readSourced(value, path);
  const altitudeRange = { min: 0, max: LIMITS.maxPositionComponentM };
  const perigeeAltitudeM = readNumberFromTo(
    orbit.perigeeAltitudeM,
    `${path}.perigeeAltitudeM`,
    altitudeRange,
  );
  return {
    targetOrbit: {
      perigeeAltitudeM,
      apogeeAltitudeM: readNumberFromTo(
        orbit.apogeeAltitudeM,
        `${path}.apogeeAltitudeM`,
        { ...altitudeRange, min: perigeeAltitudeM },
      ),
      inclinationRad: readDegreesAsRadians(
        orbit.inclinationDeg,
        `${path}.inclinationDeg`,
        { min: 0, max: 180 },
      ),
    },
    orbitKind: readOneOf(orbit.orbitKind, `${path}.orbitKind`, [
      "insertion",
      "early-operations",
    ]),
  };
}

function readDroneshipRow(
  value: unknown,
  path: string,
  row: {
    readonly pad: Site;
    readonly boosterReturn: BoosterReturn;
    readonly directionFlown: DirectionFlown;
  },
  droneshipPositions: DroneshipPositionTable,
): DroneshipPositionRow | undefined {
  const idPath = `${path}.droneshipRowId`;
  if (row.boosterReturn !== "droneship") {
    if (value !== undefined) {
      fail(
        idPath,
        `names a droneship, but the booster's return is "${row.boosterReturn}"`,
      );
    }
    return undefined;
  }
  if (value === undefined) {
    fail(path, 'is missing "droneshipRowId": its booster lands on a droneship');
  }
  const id = readName(value, idPath);
  const droneshipRow = droneshipPositions.get(id);
  if (droneshipRow === undefined) {
    fail(idPath, `no row "${id}" in the table of typical droneship positions`);
  }
  if (droneshipRow.pad.id !== row.pad.id) {
    fail(
      idPath,
      `names a row for missions from "${droneshipRow.pad.id}", not from "${row.pad.id}"`,
    );
  }
  if (
    droneshipRow.directionFlown !== "any" &&
    droneshipRow.directionFlown !== row.directionFlown
  ) {
    fail(
      idPath,
      `names a row for missions flown ${droneshipRow.directionFlown}, not ${row.directionFlown}`,
    );
  }
  return droneshipRow;
}

/**
 * The launch direction a row gives: its orbit's heading from its pad in
 * its direction, derived as the mission records derive theirs
 * (`launchDirectionFromOrbit`), unrounded. The reader has checked that the
 * row has one.
 */
export function knownOrbitLaunchDirection(row: KnownOrbitRow): LaunchDirection {
  return launchDirectionFromOrbit(
    row.targetOrbit,
    row.pad.position.latitudeRad,
    row.directionFlown,
  );
}

/**
 * The typical droneship position a row gives, from the droneship row it
 * names, by `typicalDroneshipPosition`, with the row's own launch
 * direction for a droneship row laid along it; none for a row whose
 * booster does not land on a droneship.
 */
export function knownOrbitDroneship(
  row: KnownOrbitRow,
): TypicalDroneshipPosition | undefined {
  if (row.droneshipRow === undefined) return undefined;
  return typicalDroneshipPosition(row.droneshipRow, {
    launchSite: row.pad,
    launchDirection: knownOrbitLaunchDirection(row),
  });
}

/** What rule 2 needs to know of a mission to find its row. */
export interface MissionForKnownOrbit {
  /** SpaceX's link for the mission, such as `sl-10-42`. */
  readonly link: string;
  readonly launchSite: Site;
  readonly boosterReturn: BoosterReturn;
}

/**
 * The row a mission gets, or why it gets none: no row of a family whose
 * pattern matches its link, for its pad and booster return (`no-row`);
 * such rows, of more than one family, whose patterns overlap
 * (`several-families`); or such rows, none of them the default
 * (`no-default`), as for a family with two rows, one for each direction,
 * neither marked the default. `rows` are the rows that matched.
 */
export type KnownOrbitLookup =
  | { readonly kind: "row"; readonly row: KnownOrbitRow }
  | {
      readonly kind: "none";
      readonly reason: "no-row" | "several-families" | "no-default";
      readonly rows: readonly KnownOrbitRow[];
    };

/**
 * The table's default row for a mission: of the rows for its pad and its
 * booster's return, those whose family's pattern matches its SpaceX link,
 * all of one family, the one marked the default. A mission's direction is
 * not asked for, since SpaceX's files give none before launch.
 */
export function knownOrbitFor(
  table: KnownOrbitTable,
  mission: MissionForKnownOrbit,
): KnownOrbitLookup {
  const rows = [...table.values()].filter(
    (row) =>
      row.pad.id === mission.launchSite.id &&
      row.boosterReturn === mission.boosterReturn &&
      row.family.linkPattern.test(mission.link),
  );
  if (rows.length === 0) return { kind: "none", reason: "no-row", rows };
  if (rows.some(({ family }) => family.id !== rows[0]?.family.id)) {
    return { kind: "none", reason: "several-families", rows };
  }
  const row = rows.find(({ isDefault }) => isDefault);
  return row === undefined
    ? { kind: "none", reason: "no-default", rows }
    : { kind: "row", row };
}
