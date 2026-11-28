import type { CartesianState, Vector3 } from "../geometry/vector";
import { dot, scale, subtract } from "../geometry/vector";
import {
  WGS84_SEMI_MAJOR_AXIS_M,
  WGS84_SEMI_MINOR_AXIS_M,
} from "../geometry/wgs84";
import { missionClockSeconds } from "../mission-clock";
import type { PositionLabel, TrajectoryPoint } from "../trajectory/trajectory";
import type { HorizonsCenter, HorizonsVectorTable } from "./parse-vectors";
import { HorizonsResponseError } from "./parse-vectors";

/**
 * Earth's orientation at one instant, as Horizons gives it: the Earth-fixed
 * frame's x, y and z axes (WGS 84: latitude 0 longitude 0, latitude 0
 * longitude 90° east, the north pole) as unit vectors in the ICRF. Taken at
 * T-zero, these are the axes of this library's `earth-centered-inertial`
 * frame, so it carries precession, nutation, Earth's rotation and polar
 * motion as Horizons models them.
 */
export interface EarthOrientation {
  readonly instantMs: number;
  readonly xAxis: Vector3;
  readonly yAxis: Vector3;
  readonly zAxis: Vector3;
}

/** The four Horizons tables `earthOrientationFromMoonVectors` reads. */
export interface MoonVectorsAtInstant {
  /** The Moon from Earth's center. */
  readonly geocentric: HorizonsVectorTable;
  /** The Moon from the ellipsoid at latitude 0, longitude 0. */
  readonly fromLongitude0Latitude0: HorizonsVectorTable;
  /** The Moon from the ellipsoid at latitude 0, longitude 90° east. */
  readonly fromLongitude90Latitude0: HorizonsVectorTable;
  /** The Moon from the ellipsoid at the north pole. */
  readonly fromNorthPole: HorizonsVectorTable;
}

/**
 * The Moon's geometric position in the ICRF at one instant, in meters, from
 * Earth's center and from three points on the WGS 84 ellipsoid: what four
 * Horizons reads give (`MoonVectorsAtInstant`), as a mission record holds
 * them (`earthOrientationAtTZero`).
 */
export interface MoonPositionsAtInstant {
  readonly instantMs: number;
  readonly fromEarthCenterM: Vector3;
  readonly fromLongitude0Latitude0M: Vector3;
  readonly fromLongitude90Latitude0M: Vector3;
  readonly fromNorthPoleM: Vector3;
}

/**
 * Earth's orientation at an instant from the Moon's position then, from
 * Earth's center and from three points on the WGS 84 ellipsoid. Each
 * point's position in the ICRF is the Moon's geocentric position less its
 * position from the point; divided by its distance from the center, the
 * equatorial or polar radius, it is an axis.
 */
export function earthOrientationFromMoonPositions({
  instantMs,
  fromEarthCenterM,
  fromLongitude0Latitude0M,
  fromLongitude90Latitude0M,
  fromNorthPoleM,
}: MoonPositionsAtInstant): EarthOrientation {
  return {
    instantMs,
    xAxis: scale(
      subtract(fromEarthCenterM, fromLongitude0Latitude0M),
      1 / WGS84_SEMI_MAJOR_AXIS_M,
    ),
    yAxis: scale(
      subtract(fromEarthCenterM, fromLongitude90Latitude0M),
      1 / WGS84_SEMI_MAJOR_AXIS_M,
    ),
    zAxis: scale(
      subtract(fromEarthCenterM, fromNorthPoleM),
      1 / WGS84_SEMI_MINOR_AXIS_M,
    ),
  };
}

/**
 * Earth's orientation at an instant from four Horizons tables of one state
 * each at that instant: the Moon from Earth's center and from three points on
 * the WGS 84 ellipsoid (`earthOrientationFromMoonPositions`). Horizons'
 * states are geometric, with no light time, so the subtraction is exact to
 * Horizons' own digits.
 *
 * This is how Roman's record derived its departure orbit and its comparison
 * with the ephemeris (`data/missions/roman.json`, `departureOrbit.derivation`
 * and `flown.asFlownComparison`), read at T-zero on 2026-11-16.
 */
export function earthOrientationFromMoonVectors(
  tables: MoonVectorsAtInstant,
): EarthOrientation {
  const geocentric = onlyState(tables.geocentric, "geocentric");
  expectCenter(tables.geocentric.center, { kind: "body center" }, "geocentric");
  const site = (
    table: HorizonsVectorTable,
    place: HorizonsCenter,
    name: string,
  ): Vector3 => {
    expectCenter(table.center, place, name);
    const state = onlyState(table, name);
    if (state.instantMs !== geocentric.instantMs) {
      throw new HorizonsResponseError(
        `The Moon's table from ${name} is not at the geocentric table's instant.`,
      );
    }
    return state.positionM;
  };
  const at = (
    eastLongitudeDeg: number,
    latitudeDeg: number,
  ): HorizonsCenter => ({
    kind: "site",
    eastLongitudeDeg,
    latitudeDeg,
    altitudeKm: 0,
  });
  return earthOrientationFromMoonPositions({
    instantMs: geocentric.instantMs,
    fromEarthCenterM: geocentric.positionM,
    fromLongitude0Latitude0M: site(
      tables.fromLongitude0Latitude0,
      at(0, 0),
      "longitude 0, latitude 0",
    ),
    fromLongitude90Latitude0M: site(
      tables.fromLongitude90Latitude0,
      at(90, 0),
      "longitude 90° E, latitude 0",
    ),
    fromNorthPoleM: site(tables.fromNorthPole, at(0, 90), "the north pole"),
  });
}

/**
 * A geocentric ICRF state, as Horizons gives it with `REF_PLANE='FRAME'`, in
 * this library's `earth-centered-inertial` frame, whose axes are Earth's at
 * T-zero: each component is the state's projection on one of those axes. Both
 * frames are inertial, so velocity turns with position and gains nothing.
 */
export function inertialFromIcrf(
  state: CartesianState,
  orientationAtTZero: EarthOrientation,
): CartesianState {
  const { xAxis, yAxis, zAxis } = orientationAtTZero;
  const project = (v: Vector3): Vector3 => [
    dot(xAxis, v),
    dot(yAxis, v),
    dot(zAxis, v),
  ];
  return {
    positionM: project(state.positionM),
    velocityMPerS: project(state.velocityMPerS),
  };
}

/**
 * A geocentric Horizons table's states as trajectory points in the
 * `earth-centered-inertial` frame, on the mission clock, each with the given
 * label. Refuses a table measured from a site rather than Earth's center, and
 * an orientation not taken at T-zero.
 */
export function inertialPointsFromHorizons(
  table: HorizonsVectorTable,
  {
    orientationAtTZero,
    tZeroMs,
    label,
  }: {
    readonly orientationAtTZero: EarthOrientation;
    readonly tZeroMs: number;
    readonly label: PositionLabel;
  },
): TrajectoryPoint[] {
  expectCenter(table.center, { kind: "body center" }, table.targetName);
  if (orientationAtTZero.instantMs !== tZeroMs) {
    throw new RangeError(
      "Earth's orientation must be taken at T-zero, the instant the inertial frame's axes are Earth's.",
    );
  }
  return table.states.map((state) => ({
    missionClockSeconds: missionClockSeconds({
      instantMs: state.instantMs,
      tZeroMs,
    }),
    ...inertialFromIcrf(state, orientationAtTZero),
    label,
  }));
}

function onlyState(
  table: HorizonsVectorTable,
  name: string,
): HorizonsVectorTable["states"][number] {
  const [state, ...rest] = table.states;
  if (state === undefined || rest.length > 0 || table.targetId !== "301") {
    throw new HorizonsResponseError(
      `The Moon's table from ${name} must hold one state of the Moon (301).`,
    );
  }
  return state;
}

function expectCenter(
  actual: HorizonsCenter,
  wanted: HorizonsCenter,
  name: string,
): void {
  const same =
    actual.kind === wanted.kind &&
    (actual.kind === "body center" ||
      (wanted.kind === "site" &&
        actual.eastLongitudeDeg === wanted.eastLongitudeDeg &&
        actual.latitudeDeg === wanted.latitudeDeg &&
        // Horizons writes the pole's altitude as 3.91862E-13 km.
        Math.abs(actual.altitudeKm - wanted.altitudeKm) < 1e-9));
  if (!same) {
    throw new HorizonsResponseError(
      `Horizons' table for ${name} is not measured from where it should be.`,
    );
  }
}
