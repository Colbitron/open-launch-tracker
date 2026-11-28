// The launch plane: the vertical plane through the launch pad along the
// launch direction over the ground, in which vehicle profiles give their
// states. Downrange distance runs along the great circle through the pad in
// that direction, on a sphere of Earth's mean radius, with the WGS 84
// latitude and longitude treated as that sphere's coordinates. That differs
// from distance along the ellipsoid by under half a percent, far less than
// any profile's uncertainty, and keeps the geometry to a few lines.

import type { GeodeticPosition } from "../geometry/geodesy";
import {
  earthFixedFromGeodetic,
  earthFixedVelocityFromEastNorthUp,
  eastNorthUpFromEarthFixedVelocity,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import type { CartesianState, Vector3 } from "../geometry/vector";
import { add, cross, dot, scale } from "../geometry/vector";
import {
  WGS84_SEMI_MAJOR_AXIS_M,
  WGS84_SEMI_MINOR_AXIS_M,
} from "../geometry/wgs84";
import type {
  LaunchPlanePosition,
  LaunchPlaneState,
} from "../plan/vehicle-profile";
import { asin, atan2, cos, hypot, sin } from "../math/math";

/**
 * Earth's mean radius, (2a + b) / 3 for the WGS 84 ellipsoid, about
 * 6 371 008.8 m: the IUGG's mean radius R₁ (H. Moritz, "Geodetic Reference
 * System 1980", Journal of Geodesy 74 (2000), section 5).
 */
export const MEAN_EARTH_RADIUS_M =
  (2 * WGS84_SEMI_MAJOR_AXIS_M + WGS84_SEMI_MINOR_AXIS_M) / 3;

/** Where the launch plane starts and which way it runs. */
export interface LaunchPlane {
  readonly launchPad: GeodeticPosition;
  /** The launch direction over the ground, clockwise from north. */
  readonly azimuthRad: number;
}

/** Where a position lies relative to the launch plane. */
export interface LaunchPlaneCoordinates extends LaunchPlanePosition {
  /** Distance from the plane over the ground, positive to the right. */
  readonly crossrangeDistanceM: number;
}

/** The unit vector on the sphere at a latitude and longitude. */
function unitVector(latitudeRad: number, longitudeRad: number): Vector3 {
  const cosLatitude = cos(latitudeRad);
  return [
    cosLatitude * cos(longitudeRad),
    cosLatitude * sin(longitudeRad),
    sin(latitudeRad),
  ];
}

/** The east and north unit vectors at a unit vector on the sphere. */
function eastAndNorth(at: Vector3): readonly [east: Vector3, north: Vector3] {
  const east: Vector3 =
    hypot(at[0], at[1]) === 0
      ? [0, 1, 0]
      : scale([-at[1], at[0], 0], 1 / hypot(at[0], at[1]));
  return [east, cross(at, east)];
}

/** The pad's unit vector and the launch direction's, tangent to the sphere. */
function planeAxes(
  plane: LaunchPlane,
): readonly [pad: Vector3, ahead: Vector3] {
  const pad = unitVector(
    plane.launchPad.latitudeRad,
    plane.launchPad.longitudeRad,
  );
  const [east, north] = eastAndNorth(pad);
  return [
    pad,
    add(
      scale(east, sin(plane.azimuthRad)),
      scale(north, cos(plane.azimuthRad)),
    ),
  ];
}

/**
 * The plane through the pad that passes through a place ahead of it: its
 * azimuth is the heading at the pad of the great circle to the place, on
 * the sphere the plane is drawn on, so the place lies in it, at no distance
 * from it. Undefined unless the place lies ahead of the pad along `plane`,
 * less than 90° from its direction as seen from the pad, and on the pad's
 * side of the globe, less than a quarter turn around it: the pad itself
 * and its antipode have no heading to them, and a place abeam of or behind
 * the pad would turn the plane across or against the way the vehicles fly.
 * Both tests are exact, so a place at the pad's own coordinates, or at
 * its antipode, never gets a heading made of rounding.
 */
export function launchPlaneTowards(
  plane: LaunchPlane,
  place: GeodeticPosition,
): LaunchPlane | undefined {
  const [pad, ahead] = planeAxes(plane);
  const to = unitVector(place.latitudeRad, place.longitudeRad);
  const atThePad =
    place.latitudeRad === plane.launchPad.latitudeRad &&
    place.longitudeRad === plane.launchPad.longitudeRad;
  const along = add(to, scale(pad, -dot(to, pad)));
  if (atThePad || !(dot(to, pad) > 0) || !(dot(along, ahead) > 0)) {
    return undefined;
  }
  const [east, north] = eastAndNorth(pad);
  return {
    launchPad: plane.launchPad,
    azimuthRad: atan2(dot(along, east), dot(along, north)),
  };
}

/** The place, and the heading of travel along the plane, at a distance. */
function alongPlane(
  plane: LaunchPlane,
  { altitudeM, downrangeDistanceM }: LaunchPlanePosition,
): { readonly place: GeodeticPosition; readonly headingRad: number } {
  const [pad, ahead] = planeAxes(plane);
  const angleRad = downrangeDistanceM / MEAN_EARTH_RADIUS_M;
  const at = add(scale(pad, cos(angleRad)), scale(ahead, sin(angleRad)));
  const travel = add(scale(pad, -sin(angleRad)), scale(ahead, cos(angleRad)));
  const [east, north] = eastAndNorth(at);
  return {
    place: {
      latitudeRad: asin(Math.max(-1, Math.min(1, at[2]))),
      longitudeRad: atan2(at[1], at[0]),
      altitudeM,
    },
    headingRad: atan2(dot(travel, east), dot(travel, north)),
  };
}

/** The Earth-fixed position of a place in the launch plane. */
export function earthFixedPositionInLaunchPlane(
  plane: LaunchPlane,
  position: LaunchPlanePosition,
): Vector3 {
  return earthFixedFromGeodetic(alongPlane(plane, position).place);
}

/**
 * The Earth-fixed state of a state in the launch plane: its velocity, of
 * the given speed relative to the ground, points along the plane in the
 * launch direction, tilted up by the flight-path angle from the local
 * horizontal.
 */
export function earthFixedStateInLaunchPlane(
  plane: LaunchPlane,
  state: LaunchPlaneState,
): CartesianState {
  const { place, headingRad } = alongPlane(plane, state);
  const horizontalMPerS =
    state.groundRelativeSpeedMPerS * cos(state.flightPathAngleRad);
  return {
    positionM: earthFixedFromGeodetic(place),
    velocityMPerS: earthFixedVelocityFromEastNorthUp(
      [
        horizontalMPerS * sin(headingRad),
        horizontalMPerS * cos(headingRad),
        state.groundRelativeSpeedMPerS * sin(state.flightPathAngleRad),
      ],
      place,
    ),
  };
}

/**
 * Where an Earth-fixed position lies relative to the launch plane: its
 * altitude, its distance along the plane from the pad, and its distance
 * from the plane. The inverse of `earthFixedPositionInLaunchPlane` for a
 * position in the plane.
 */
export function launchPlaneCoordinates(
  plane: LaunchPlane,
  positionM: Vector3,
): LaunchPlaneCoordinates {
  const { latitudeRad, longitudeRad, altitudeM } =
    geodeticFromEarthFixed(positionM);
  const at = unitVector(latitudeRad, longitudeRad);
  const [pad, ahead] = planeAxes(plane);
  const right = cross(ahead, pad);
  return {
    altitudeM,
    downrangeDistanceM:
      MEAN_EARTH_RADIUS_M * atan2(dot(at, ahead), dot(at, pad)),
    crossrangeDistanceM:
      MEAN_EARTH_RADIUS_M * asin(Math.max(-1, Math.min(1, dot(at, right)))),
  };
}

/** The vertical speed of an Earth-fixed state, along the ellipsoid's normal. */
export function verticalSpeedMPerS({
  positionM,
  velocityMPerS,
}: CartesianState): number {
  return eastNorthUpFromEarthFixedVelocity(
    velocityMPerS,
    geodeticFromEarthFixed(positionM),
  )[2];
}
