import type { Vector3 } from "./vector";
import { add, dot, scale } from "./vector";
import {
  WGS84_ECCENTRICITY_SQUARED,
  WGS84_FLATTENING,
  WGS84_SEMI_MAJOR_AXIS_M,
  WGS84_SEMI_MINOR_AXIS_M,
} from "./wgs84";
import { atan2, cos, hypot, sin } from "../math/math";

/**
 * A place given by geodetic latitude and longitude on the WGS 84 ellipsoid
 * and altitude above that ellipsoid, measured along the ellipsoid's normal.
 * The ellipsoid lies up to about 110 m above or below sea level.
 */
export interface GeodeticPosition {
  /** Positive north of the equator, in [−π/2, π/2]. */
  readonly latitudeRad: number;
  /** Positive east of the prime meridian, in (−π, π]. */
  readonly longitudeRad: number;
  readonly altitudeM: number;
}

const A = WGS84_SEMI_MAJOR_AXIS_M;
const B = WGS84_SEMI_MINOR_AXIS_M;
const E2 = WGS84_ECCENTRICITY_SQUARED;
const SECOND_ECCENTRICITY_SQUARED = E2 / (1 - E2);

/** Radius of curvature in the prime vertical at a geodetic latitude. */
function primeVerticalRadiusM(latitudeRad: number): number {
  const sinLatitude = sin(latitudeRad);
  return A / Math.sqrt(1 - E2 * sinLatitude * sinLatitude);
}

/** The Earth-fixed Cartesian position of a geodetic position. */
export function earthFixedFromGeodetic({
  latitudeRad,
  longitudeRad,
  altitudeM,
}: GeodeticPosition): Vector3 {
  const n = primeVerticalRadiusM(latitudeRad);
  const cosLatitude = cos(latitudeRad);
  return [
    (n + altitudeM) * cosLatitude * cos(longitudeRad),
    (n + altitudeM) * cosLatitude * sin(longitudeRad),
    (n * (1 - E2) + altitudeM) * sin(latitudeRad),
  ];
}

// Bowring's iteration converges to well under a millimeter in two steps
// anywhere from the ground to deep space; the cap only guards the loop.
const MAX_ITERATIONS = 10;
const CONVERGED_RAD = 1e-14;

/**
 * The geodetic position of an Earth-fixed Cartesian position, by Bowring's
 * iteration on the parametric latitude (B. R. Bowring, "Transformation from
 * spatial to geographical coordinates", Survey Review 23 (181), 1976). It is
 * accurate at the poles and the equator, but meaningless within a few tens of
 * kilometers of Earth's center, where no trajectory goes.
 */
export function geodeticFromEarthFixed(positionM: Vector3): GeodeticPosition {
  const [x, y, z] = positionM;
  const p = hypot(x, y);

  let parametricLatitudeRad = atan2(A * z, B * p);
  let latitudeRad = parametricLatitudeRad;
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    const sinParametric = sin(parametricLatitudeRad);
    const cosParametric = cos(parametricLatitudeRad);
    latitudeRad = atan2(
      z +
        SECOND_ECCENTRICITY_SQUARED *
          B *
          sinParametric *
          sinParametric *
          sinParametric,
      p - E2 * A * cosParametric * cosParametric * cosParametric,
    );
    const next = atan2(
      (1 - WGS84_FLATTENING) * sin(latitudeRad),
      cos(latitudeRad),
    );
    if (Math.abs(next - parametricLatitudeRad) < CONVERGED_RAD) break;
    parametricLatitudeRad = next;
  }

  // This form of the altitude stays accurate at the poles, where p is zero.
  const sinLatitude = sin(latitudeRad);
  const altitudeM =
    p * cos(latitudeRad) +
    z * sinLatitude -
    A * Math.sqrt(1 - E2 * sinLatitude * sinLatitude);

  // atan2 gives −π on the negative x axis when y is −0; the range is
  // (−π, π], so that point is at π.
  const longitudeRad = atan2(y, x);
  return {
    latitudeRad,
    longitudeRad: longitudeRad === -Math.PI ? Math.PI : longitudeRad,
    altitudeM,
  };
}

/**
 * A vector given by its east, north and up components at a place, such as
 * a velocity read from a published figure. Up is along the ellipsoid's
 * normal, north along the meridian, and east completes a right-handed set.
 */
export type EastNorthUp = readonly [east: number, north: number, up: number];

/** The east, north and up unit vectors at a place, in the Earth-fixed frame. */
function eastNorthUpAxes({
  latitudeRad,
  longitudeRad,
}: GeodeticPosition): readonly [east: Vector3, north: Vector3, up: Vector3] {
  const sinLatitude = sin(latitudeRad);
  const cosLatitude = cos(latitudeRad);
  const sinLongitude = sin(longitudeRad);
  const cosLongitude = cos(longitudeRad);
  return [
    [-sinLongitude, cosLongitude, 0],
    [-sinLatitude * cosLongitude, -sinLatitude * sinLongitude, cosLatitude],
    [cosLatitude * cosLongitude, cosLatitude * sinLongitude, sinLatitude],
  ];
}

/**
 * An Earth-fixed velocity, relative to the ground, from its east, north and
 * up components at a place. Only the place's latitude and longitude matter.
 */
export function earthFixedVelocityFromEastNorthUp(
  [eastMPerS, northMPerS, upMPerS]: EastNorthUp,
  at: GeodeticPosition,
): Vector3 {
  const [east, north, up] = eastNorthUpAxes(at);
  return add(
    add(scale(east, eastMPerS), scale(north, northMPerS)),
    scale(up, upMPerS),
  );
}

/**
 * The east, north and up components at a place of an Earth-fixed velocity:
 * the inverse of `earthFixedVelocityFromEastNorthUp`.
 */
export function eastNorthUpFromEarthFixedVelocity(
  velocityMPerS: Vector3,
  at: GeodeticPosition,
): EastNorthUp {
  const [east, north, up] = eastNorthUpAxes(at);
  return [
    dot(velocityMPerS, east),
    dot(velocityMPerS, north),
    dot(velocityMPerS, up),
  ];
}
