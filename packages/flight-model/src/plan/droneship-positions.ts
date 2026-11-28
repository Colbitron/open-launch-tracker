import type { GeodeticPosition } from "../geometry/geodesy";
import { geodesicDestination } from "../geometry/geodesic";
import { LIMITS } from "../trajectory/limits";
import {
  fail,
  readArray,
  readObject,
  readOneOf,
} from "../trajectory-file/read-json";
import type {
  LaunchDirection,
  TypicalDroneshipPosition,
  TypicalPositionBasis,
  TypicalPositionUncertainty,
} from "./mission-plan";
import {
  at,
  readLatitudeRad,
  readLongitudeRad,
  readName,
  readNumberFromTo,
} from "./read-data";
import type { Site, SiteCatalog } from "./sites";

/**
 * The longest distance the data may give along a direction: half the way
 * round the Earth, beyond which the geodesic is no longer the shortest path
 * from the pad. Far beyond any droneship's position.
 */
const MAX_DISTANCE_M = 20_000_000;

/** A launch direction's quadrant, as `launchDirection.direction` gives it. */
export type DirectionFlown =
  "northeast" | "southeast" | "southwest" | "northwest";

/**
 * Where a row puts the droneship: at the center a source published, or at a
 * distance from the pad along the mission's launch direction, inferred.
 */
export type DroneshipPlace =
  | { readonly kind: "published-center"; readonly position: GeodeticPosition }
  | {
      readonly kind: "along-launch-direction";
      readonly downrangeDistanceM: number;
      /** The height of the ship above the ellipsoid. */
      readonly altitudeM: number;
    };

/**
 * One row of the table of typical droneship positions: for missions from
 * one pad, of one kind of orbit, flown in one direction (or in any, where
 * the sources do not divide by direction).
 */
export interface DroneshipPositionRow {
  readonly id: string;
  readonly pad: Site;
  readonly kindOfOrbit: string;
  readonly directionFlown: DirectionFlown | "any";
  readonly basis: TypicalPositionBasis;
  readonly place: DroneshipPlace;
  readonly uncertainty: TypicalPositionUncertainty;
  readonly restsOn: DroneshipRowEvidence;
}

/**
 * What a row rests on. A published row: how many filings give its
 * position. An inferred row: a default distance that Launch Library 2
 * repeats, with how many of its landings carry that default (a fact about
 * the default, not about the row's kind of mission), and, where the
 * the table's sources say, how many missions of the row's own kind there
 * were.
 */
export type DroneshipRowEvidence =
  | { readonly kind: "filings"; readonly filings: number }
  | {
      readonly kind: "launch-library-2-default";
      readonly landingsCarryingDefault: number;
      readonly missionsOfThisKind?: number;
    };

/** The table's rows by `id`, in the order the file lists them. */
export type DroneshipPositionTable = ReadonlyMap<string, DroneshipPositionRow>;

/**
 * A typical position's uncertainty, as a mission record or the table gives
 * it: `{ "kind": "radius", "radiusM": … }`, a radius above 0, or
 * `{ "kind": "unknown" }`, which may carry no radius.
 */
export function readTypicalPositionUncertainty(
  value: unknown,
  path: string,
): TypicalPositionUncertainty {
  const kind = readOneOf(
    readObject(value, path, ["kind"]).kind,
    `${path}.kind`,
    ["radius", "unknown"],
  );
  if (kind === "unknown") {
    if (Object.hasOwn(value as object, "radiusM")) {
      fail(
        `${path}.radiusM`,
        'gives a radius, but the uncertainty is "unknown", so it would not be used',
      );
    }
    return { kind };
  }
  const radiusPath = `${path}.radiusM`;
  const radiusM = readNumberFromTo(
    readObject(value, path, ["radiusM"]).radiusM,
    radiusPath,
    { min: 0, max: MAX_DISTANCE_M },
  );
  if (radiusM === 0) {
    fail(
      radiusPath,
      "must be above 0: a droneship's position is only typical, so it is never exact",
    );
  }
  return { kind, radiusM };
}

/** Whether a typical position is `"published"` or `"inferred"`. */
export function readTypicalPositionBasis(
  value: unknown,
  path: string,
): TypicalPositionBasis {
  return readOneOf(value, path, ["published", "inferred"]);
}

function readHeightM(value: unknown, path: string): number {
  return readNumberFromTo(
    readObject(value, path, ["heightAboveEllipsoidM"]).heightAboveEllipsoidM,
    `${path}.heightAboveEllipsoidM`,
    { min: -LIMITS.maxPositionComponentM, max: LIMITS.maxPositionComponentM },
  );
}

/**
 * Reads the table of typical droneship positions
 * (`data/droneship-positions.json`, parsed). Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with paths starting `droneshipPositions`. Besides the shape of each
 * value, it rejects:
 *
 * - a row `id` given twice, or two rows for one pad, kind of orbit and
 *   direction flown;
 * - a pad that is not in the sites file;
 * - a `"published"` row without a `center`, or with an
 *   `alongLaunchDirection`; an `"inferred"` row without an
 *   `alongLaunchDirection`, or with a `center`;
 * - a `center` or an `alongLaunchDirection` without a `source`;
 * - a `"published"` row whose `restsOn` does not give `filings`, or gives
 *   `launchLibrary2Default`; an `"inferred"` row whose `restsOn` does not
 *   give `launchLibrary2Default.landingsCarryingIt`, or gives `filings`;
 *   and a count among these, or `missionsOfThisKind.count`, that is not a
 *   whole number of at least 1;
 * - a distance or radius not above 0, or beyond half the way round the
 *   Earth;
 * - a radius on an uncertainty that is `"unknown"`.
 *
 * Keys this reader does not need, such as sources and quotations, are
 * ignored.
 */
export function readDroneshipPositions(
  json: unknown,
  sites: SiteCatalog,
): DroneshipPositionTable {
  const root = "droneshipPositions";
  const file = readObject(json, root, ["height", "rows"]);
  const altitudeM = readHeightM(file.height, `${root}.height`);
  const rows = new Map<string, DroneshipPositionRow>();
  const keys = new Map<string, string>();
  readArray(file.rows, `${root}.rows`).forEach((value, index) => {
    const path = at(`${root}.rows`, index);
    const row = readObject(value, path, [
      "id",
      "padSiteId",
      "kindOfOrbit",
      "directionFlown",
      "basis",
      "uncertainty",
      "restsOn",
    ]);
    const id = readName(row.id, `${path}.id`);
    if (rows.has(id)) fail(`${path}.id`, `"${id}" is given twice`);
    const padId = readName(row.padSiteId, `${path}.padSiteId`);
    const pad = sites.get(padId);
    if (pad === undefined) {
      fail(`${path}.padSiteId`, `no site "${padId}" in the sites file`);
    }
    const kindOfOrbit = readName(row.kindOfOrbit, `${path}.kindOfOrbit`);
    const directionFlown = readOneOf(
      row.directionFlown,
      `${path}.directionFlown`,
      ["northeast", "southeast", "southwest", "northwest", "any"],
    );
    const key = JSON.stringify([padId, kindOfOrbit, directionFlown]);
    const same = keys.get(key);
    if (same !== undefined) {
      fail(
        path,
        `is for the same pad, kind of orbit and direction flown as row "${same}"`,
      );
    }
    keys.set(key, id);
    const basis = readTypicalPositionBasis(row.basis, `${path}.basis`);
    rows.set(id, {
      id,
      pad,
      kindOfOrbit,
      directionFlown,
      basis,
      place: readPlace(value, path, basis, altitudeM),
      uncertainty: readTypicalPositionUncertainty(
        row.uncertainty,
        `${path}.uncertainty`,
      ),
      restsOn: readEvidence(row.restsOn, `${path}.restsOn`, basis),
    });
  });
  return rows;
}

/** A count: a whole number, at least 1. */
function readCount(value: unknown, path: string): number {
  const count = readNumberFromTo(value, path, { min: 1, max: 1_000_000 });
  if (!Number.isInteger(count)) fail(path, "must be a whole number");
  return count;
}

/**
 * What a row rests on: filings for a published row; Launch Library 2's
 * default, and the missions of its kind where known, for an inferred one.
 * Neither may give the other's, which would not be used.
 */
function readEvidence(
  value: unknown,
  path: string,
  basis: TypicalPositionBasis,
): DroneshipRowEvidence {
  const other = basis === "published" ? "launchLibrary2Default" : "filings";
  readObject(value, path, []);
  if (Object.hasOwn(value as object, other)) {
    fail(
      `${path}.${other}`,
      basis === "published"
        ? 'describes a default distance, on which only an "inferred" row rests'
        : 'counts filings, on which only a "published" row rests',
    );
  }
  if (basis === "published") {
    const json = readObject(value, path, ["filings"]);
    return {
      kind: "filings",
      filings: readCount(json.filings, `${path}.filings`),
    };
  }
  const json = readObject(
    value,
    path,
    ["launchLibrary2Default"],
    ["missionsOfThisKind"],
  );
  const defaultPath = `${path}.launchLibrary2Default`;
  const landingsCarryingDefault = readCount(
    readObject(json.launchLibrary2Default, defaultPath, ["landingsCarryingIt"])
      .landingsCarryingIt,
    `${defaultPath}.landingsCarryingIt`,
  );
  if (json.missionsOfThisKind === undefined) {
    return { kind: "launch-library-2-default", landingsCarryingDefault };
  }
  const missionsPath = `${path}.missionsOfThisKind`;
  return {
    kind: "launch-library-2-default",
    landingsCarryingDefault,
    missionsOfThisKind: readCount(
      readObject(json.missionsOfThisKind, missionsPath, ["count"]).count,
      `${missionsPath}.count`,
    ),
  };
}

/**
 * A row's place: a published row gives a `center`, an inferred one an
 * `alongLaunchDirection` distance, and neither may give the other's, which
 * would not be used.
 */
function readPlace(
  value: unknown,
  path: string,
  basis: TypicalPositionBasis,
  altitudeM: number,
): DroneshipPlace {
  const own = basis === "published" ? "center" : "alongLaunchDirection";
  const other = basis === "published" ? "alongLaunchDirection" : "center";
  if (Object.hasOwn(value as object, other)) {
    fail(
      `${path}.${other}`,
      basis === "published"
        ? 'is a distance along the launch direction, which only an "inferred" row gives; a "published" row is at its "center"'
        : 'is a published center, which only a "published" row gives; an "inferred" row is laid "alongLaunchDirection"',
    );
  }
  const json = readObject(value, path, [own]);
  if (basis === "published") {
    const centerPath = `${path}.center`;
    const center = readObject(json.center, centerPath, [
      "latitudeDeg",
      "longitudeDeg",
      "source",
    ]);
    readName(center.source, `${centerPath}.source`);
    return {
      kind: "published-center",
      position: {
        latitudeRad: readLatitudeRad(
          center.latitudeDeg,
          `${centerPath}.latitudeDeg`,
        ),
        longitudeRad: readLongitudeRad(
          center.longitudeDeg,
          `${centerPath}.longitudeDeg`,
        ),
        altitudeM,
      },
    };
  }
  const alongPath = `${path}.alongLaunchDirection`;
  const distancePath = `${alongPath}.downrangeDistanceM`;
  const along = readObject(json.alongLaunchDirection, alongPath, [
    "downrangeDistanceM",
    "source",
  ]);
  readName(along.source, `${alongPath}.source`);
  const downrangeDistanceM = readNumberFromTo(
    along.downrangeDistanceM,
    distancePath,
    { min: 0, max: MAX_DISTANCE_M },
  );
  if (downrangeDistanceM === 0) fail(distancePath, "must be above 0");
  return { kind: "along-launch-direction", downrangeDistanceM, altitudeM };
}

/** What a mission gives a row to resolve it. */
export interface MissionForDroneshipRow {
  /** The mission's launch site, which must be the row's pad. */
  readonly launchSite: Site;
  /**
   * Needed only by a row inferred along the launch direction, which uses
   * its heading over the ground.
   */
  readonly launchDirection?: LaunchDirection;
}

/**
 * The typical droneship position a row gives for a mission, with its
 * uncertainty and basis, as a mission record's `droneship` planned end
 * holds them: a published row's center; or, for an inferred row, the
 * point its distance from the pad along the mission's launch direction
 * over the ground, on the WGS 84 ellipsoid (the geodesic that leaves the
 * pad at that azimuth). Throws a `RangeError`, naming the row, for a
 * mission launched from another pad than the row's, since a distance from
 * one pad laid from another would be wrong by the distance between them,
 * and, for an inferred row, for a mission with no launch direction or a
 * heading over the ground that is not a finite number. It does not check
 * that the row's kind of orbit and direction flown fit the mission:
 * choosing the row is the caller's.
 */
export function typicalDroneshipPosition(
  row: DroneshipPositionRow,
  mission: MissionForDroneshipRow,
): TypicalDroneshipPosition {
  if (mission.launchSite.id !== row.pad.id) {
    throw new RangeError(
      `row "${row.id}" is for missions from "${row.pad.id}", not from "${mission.launchSite.id}"`,
    );
  }
  const { uncertainty, basis, place } = row;
  if (place.kind === "published-center") {
    return { typicalPosition: place.position, uncertainty, basis };
  }
  const azimuthRad = mission.launchDirection?.azimuthGroundRelativeRad;
  if (azimuthRad === undefined) {
    throw new RangeError(
      `row "${row.id}" is laid along the launch direction, but the mission gives no launch direction`,
    );
  }
  if (!Number.isFinite(azimuthRad)) {
    throw new RangeError(
      `row "${row.id}" is laid along the launch direction, but the mission's heading over the ground is ${String(azimuthRad)}, not a finite number`,
    );
  }
  const point = geodesicDestination(
    row.pad.position,
    azimuthRad,
    place.downrangeDistanceM,
  );
  return {
    typicalPosition: { ...point, altitudeM: place.altitudeM },
    uncertainty,
    basis,
  };
}
