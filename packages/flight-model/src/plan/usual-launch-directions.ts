// An Upcoming mission's launch direction where no source gives one, for rule
// 3 of "Launch direction and target orbit" (docs/spec/flight-model.md),
// "Otherwise show the ascent only as far as staging": the table of each
// pad's usual direction (data/usual-launch-directions.json), its reader, and
// the estimate a mission gets, from Launch Library 2's orbit type where it
// implies a heading from the pad, and otherwise from the pad's usual half of
// the compass. Always an estimate, with that half as its range, so that the
// builder marks approximate every position the heading shapes. Pure.
//
// An ascent drawn only to staging takes an approximate heading from Launch
// Library 2's orbit type when it names one, otherwise from the pad's usual
// direction, marked approximate on the page.

import type { Orbit } from "../geometry/orbit";
import {
  WGS84_GM_M3_PER_S2,
  WGS84_J2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "../geometry/wgs84";
import { acos, integerPower } from "../math/math";
import type { LaunchDirectionHalf } from "../published-files/mission-file/mission-description";
import {
  fail,
  readArray,
  readObject,
  readOneOf,
  readString,
} from "../trajectory-file/read-json";
import { launchAzimuths } from "./launch-azimuths";
import type { LaunchAzimuth } from "./launch-azimuths";
import type { LaunchDirection } from "./mission-plan";
import { at, readName } from "./read-data";
import type { Site, SiteCatalog } from "./sites";

/**
 * The halves a pad's usual direction can be: each is a range from a smaller
 * heading to a larger one, as a record's `estimateRange` is written. North,
 * which runs through 0°, cannot be, and no pad yet needs it.
 */
export type UsualHalf = Exclude<LaunchDirectionHalf, "north">;

const USUAL_HALVES: readonly UsualHalf[] = ["east", "south", "west"];

/** Each half's range of headings, clockwise from north, in degrees. */
const HALF_RANGE_DEG: Readonly<
  Record<UsualHalf, { readonly fromDeg: number; readonly toDeg: number }>
> = {
  east: { fromDeg: 0, toDeg: 180 },
  south: { fromDeg: 90, toDeg: 270 },
  west: { fromDeg: 180, toDeg: 360 },
};

/** One pad's usual direction. */
export interface UsualLaunchDirection {
  readonly pad: Site;
  readonly half: UsualHalf;
  /** The source the entry rests on, which a record written from it names. */
  readonly source: string;
}

/** The table, by pad id. */
export type UsualLaunchDirectionTable = ReadonlyMap<
  string,
  UsualLaunchDirection
>;

/** A string that says something: not empty, nor only spaces. */
function readText(value: unknown, path: string): string {
  const text = readString(value, path);
  if (text.trim() === "") fail(path, "is empty");
  return text;
}

/**
 * Reads data/usual-launch-directions.json, with paths starting
 * `usualLaunchDirections`. Besides the shape of each value, it refuses a pad
 * not in the sites file or given twice, a half other than `east`, `south`
 * or `west`, and an entry without a `source` or a `halfReasoning`. Keys it
 * does not need, such as the counts the entry rests on, are kept for people
 * and not read.
 */
export function readUsualLaunchDirections(
  json: unknown,
  sites: SiteCatalog,
): UsualLaunchDirectionTable {
  const root = "usualLaunchDirections";
  const file = readObject(json, root, ["pads"]);
  const table = new Map<string, UsualLaunchDirection>();
  readArray(file.pads, `${root}.pads`).forEach((value, index) => {
    const path = at(`${root}.pads`, index);
    const entry = readObject(value, path, [
      "padSiteId",
      "half",
      "halfReasoning",
      "source",
    ]);
    const padId = readName(entry.padSiteId, `${path}.padSiteId`);
    const pad = sites.get(padId);
    if (pad === undefined) {
      fail(`${path}.padSiteId`, `"${padId}" is not a site of the sites file`);
    }
    if (table.has(padId))
      fail(`${path}.padSiteId`, `"${padId}" is given twice`);
    readText(entry.halfReasoning, `${path}.halfReasoning`);
    table.set(padId, {
      pad,
      half: readOneOf(entry.half, `${path}.half`, USUAL_HALVES),
      source: readText(entry.source, `${path}.source`),
    });
  });
  return table;
}

/**
 * The orbit types of Launch Library 2 (`mission.orbit.abbrev`) that imply a
 * heading from a pad: `SSO`, a sun-synchronous orbit, and `PO`, a polar
 * one. Launch Library 2 gives the type alone, with no altitude or
 * inclination.
 */
export const HEADING_ORBIT_TYPES = ["SSO", "PO"] as const;

export type HeadingOrbitType = (typeof HEADING_ORBIT_TYPES)[number];

/**
 * The altitude an orbit type's heading is worked out at, which Launch
 * Library 2 does not give: a circular orbit 500 km up, the project's choice
 * of a typical low orbit. The heading over the ground hardly depends on
 * it: from SLC-4E, 191.0° for a sun-synchronous orbit at 300 km and 193.7°
 * at 800 km, 183.0° and 183.3° for a polar one (the package README, "An
 * Upcoming mission drawn only as far as staging").
 */
export const ORBIT_TYPE_ALTITUDE_M = 500_000;

/** A tropical year, in seconds: a sun-synchronous orbit's plane turns once in it. */
const TROPICAL_YEAR_S = 365.242_19 * 86_400;

/**
 * The inclination of a circular sun-synchronous orbit at an altitude: the
 * one at which Earth's oblateness turns the orbit's plane eastward once a
 * tropical year, by the first-order rate of the node,
 * dΩ/dt = −(3/2) n J2 (R/a)² cos i, with n the mean motion √(GM / a³), R
 * WGS 84's equatorial radius and J2 its second zonal harmonic. 97.40° at
 * 500 km.
 */
export function sunSynchronousInclinationRad(altitudeM: number): number {
  const semiMajorAxisM = WGS84_SEMI_MAJOR_AXIS_M + altitudeM;
  const meanMotionRadPerS = Math.sqrt(
    WGS84_GM_M3_PER_S2 / integerPower(semiMajorAxisM, 3),
  );
  const nodeRateRadPerS = (2 * Math.PI) / TROPICAL_YEAR_S;
  return acos(
    -nodeRateRadPerS /
      (1.5 *
        meanMotionRadPerS *
        WGS84_J2 *
        integerPower(WGS84_SEMI_MAJOR_AXIS_M / semiMajorAxisM, 2)),
  );
}

/** The circular orbit an orbit type's heading is worked out on. */
export function orbitOfType(type: HeadingOrbitType): Orbit {
  return {
    perigeeAltitudeM: ORBIT_TYPE_ALTITUDE_M,
    apogeeAltitudeM: ORBIT_TYPE_ALTITUDE_M,
    inclinationRad:
      type === "SSO"
        ? sunSynchronousInclinationRad(ORBIT_TYPE_ALTITUDE_M)
        : Math.PI / 2,
  };
}

/** What a mission gives for its estimate. */
export interface MissionForLaunchDirection {
  readonly launchSite: Site;
  /**
   * Launch Library 2's orbit type for the mission's launch
   * (`mission.orbit.abbrev`), such as `LEO`, `SSO` or `PO`, if its launch is
   * matched and the type is given.
   */
  readonly orbitType?: string;
}

/**
 * An estimated launch direction, always with the pad's half as its range,
 * and how it was found: from the orbit type, or the middle of the half.
 */
export interface ApproximateLaunchDirection {
  readonly launchDirection: LaunchDirection & {
    readonly estimateRange: NonNullable<LaunchDirection["estimateRange"]>;
  };
  readonly half: UsualHalf;
  /** The table's entry the half comes from. */
  readonly usual: UsualLaunchDirection;
  readonly from:
    | {
        readonly kind: "orbit-type";
        readonly orbitType: HeadingOrbitType;
        readonly orbit: Orbit;
      }
    | { readonly kind: "middle-of-half" };
}

const DEG = Math.PI / 180;

function inRange(headingRad: number, half: UsualHalf): boolean {
  const { fromDeg, toDeg } = HALF_RANGE_DEG[half];
  return headingRad >= fromDeg * DEG && headingRad <= toDeg * DEG;
}

/**
 * The launch direction an Upcoming mission is drawn on when no source gives
 * its heading, or none where the table has no entry for its pad:
 *
 * - **From the orbit type.** Where Launch Library 2 gives the mission's
 *   orbit type as `SSO` or `PO` (`HEADING_ORBIT_TYPES`), the heading of a
 *   direct ascent into that orbit (`launchAzimuths`), a sun-synchronous one
 *   at 97.40°, or a polar one at 90°, each circular at 500 km
 *   (`orbitOfType`): of its two headings, the one whose heading over the
 *   ground lies in the pad's half, if one does. From SLC-4E that is the
 *   heading south: 192.0° over the ground and 189.0° inertial for `SSO`,
 *   183.1° and 180° for `PO`.
 * - **Otherwise, the pad's usual half.** Its middle, the same over the
 *   ground and inertial, as NROL-97's quadrant's middle is: 180° for
 *   `south`, from SLC-4E, 90° for `east`, from SLC-40 and LC-39A. Any
 *   other orbit type, such as `LEO`, says nothing of the heading, and
 *   neither does an orbit type whose heading lies outside the half, such as
 *   `SSO` from the Cape, which is flown with a turn this method does not
 *   model.
 *
 * Either way the direction is an estimate (`estimateRange`) whose range is
 * the whole half, `wholeHalf`, so that the builder marks approximate every
 * position the heading shapes and the mission file says the half
 * (`launchDirectionEstimatedAs`). The half bounds every direction the
 * table's source gives for the pad; an orbit type only moves the estimate
 * within it, since Launch Library 2 gives no inclination or altitude.
 */
export function approximateLaunchDirection(
  mission: MissionForLaunchDirection,
  table: UsualLaunchDirectionTable,
): ApproximateLaunchDirection | undefined {
  const usual = table.get(mission.launchSite.id);
  if (usual === undefined) return undefined;
  const { half } = usual;
  const { fromDeg, toDeg } = HALF_RANGE_DEG[half];
  const estimateRange = {
    fromRad: fromDeg * DEG,
    toRad: toDeg * DEG,
    wholeHalf: half,
  };
  const orbitType = HEADING_ORBIT_TYPES.find(
    (type) => type === mission.orbitType,
  );
  if (orbitType !== undefined) {
    const orbit = orbitOfType(orbitType);
    const both = launchAzimuths(orbit, mission.launchSite.position.latitudeRad);
    const within = [both.north, both.south].find(
      (heading: LaunchAzimuth) =>
        inRange(heading.azimuthGroundRelativeRad, half) &&
        inRange(heading.azimuthInertialRad, half),
    );
    if (within !== undefined) {
      return {
        launchDirection: { ...within, estimateRange },
        half,
        usual,
        from: { kind: "orbit-type", orbitType, orbit },
      };
    }
  }
  const middleRad = ((fromDeg + toDeg) / 2) * DEG;
  return {
    launchDirection: {
      azimuthGroundRelativeRad: middleRad,
      azimuthInertialRad: middleRad,
      estimateRange,
    },
    half,
    usual,
    from: { kind: "middle-of-half" },
  };
}
