// A launch direction from a target orbit, by the method the mission records
// of sl-10-42 and Starship Flight 15 give for their own headings, in their
// `launchDirection.derivation`: a direct ascent into the orbit's plane,
// sin Az = cos i / cos φ with the pad's geodetic latitude φ, whose two
// solutions the direction word chooses between, and the heading over the
// ground found by taking Earth's eastward turning away from the orbital
// speed at the orbit's semi-major axis. Pure.

import type { Orbit } from "../geometry/orbit";
import {
  WGS84_EARTH_ROTATION_RATE_RAD_PER_S,
  WGS84_GM_M3_PER_S2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "../geometry/wgs84";
import { asin, atan2, cos, sin } from "../math/math";
import type { DirectionFlown } from "./droneship-positions";
import type { LaunchDirection } from "./mission-plan";

const TURN = 2 * Math.PI;
const RIGHT_ANGLE = Math.PI / 2;

/**
 * How far beyond 1 the sine of the heading may come out and still be read
 * as 1, a heading due east or due west. Where the inclination equals the
 * pad's latitude, or 180° less it, the sine is exactly 1 in exact
 * arithmetic, but the rounding of the two cosines can put it a few parts in
 * 10¹⁶ beyond: latitude 53° and inclination 127° give 1 + 2.2e-16. Clamping
 * within 1e-12 keeps that case, and moves no heading by more than about
 * √(2 × 1e-12), 1.4e-6 rad (0.00008°), far below the 0.5° the records
 * round to; an orbit further below the latitude is still refused.
 */
const SINE_TOLERANCE = 1e-12;

/** One heading a direct ascent into an orbit's plane can leave a pad on. */
export interface LaunchAzimuth {
  /** The heading in the inertial frame, clockwise from north, in [0, 2π). */
  readonly azimuthInertialRad: number;
  /** The heading over the ground, clockwise from north, in [0, 2π). */
  readonly azimuthGroundRelativeRad: number;
}

/**
 * The two headings a direct ascent into an orbit can leave a pad on: one
 * heading north, which puts the pad on the orbit's ascending half, and one
 * heading south, which puts it on the descending half. East of north and of
 * south for a prograde orbit, west for a retrograde one.
 */
export interface LaunchAzimuths {
  readonly north: LaunchAzimuth;
  readonly south: LaunchAzimuth;
}

function wrapped(angleRad: number): number {
  const angle = angleRad % TURN;
  return angle < 0 ? angle + TURN : angle;
}

/**
 * Both launch headings into an orbit from a pad at a geodetic latitude,
 * as sl-10-42's and Flight 15's records derive theirs. The inertial
 * heading solves sin Az = cos i / cos φ. The heading over the ground is
 * that of the orbital velocity less Earth's turning: the speed is the
 * circular speed at the orbit's semi-major axis, √(GM / a), with a the WGS
 * 84 equatorial radius plus the mean of the perigee and apogee altitudes,
 * and Earth's turning is ω·a·cos φ eastward, at the same radius. Neither
 * is rounded; the records round theirs to 0.5°.
 *
 * Throws a `RangeError` for an orbit no direct ascent from that latitude
 * reaches (beyond the tolerance `SINE_TOLERANCE` gives the equal case), one inclined less than the latitude's size from the equator
 * (or, retrograde, from the opposite direction): reaching it would need a
 * turn of the plane during the ascent, which this method does not model.
 */
export function launchAzimuths(
  orbit: Orbit,
  padLatitudeRad: number,
): LaunchAzimuths {
  const sine = cos(orbit.inclinationRad) / cos(padLatitudeRad);
  if (!(Math.abs(sine) <= 1 + SINE_TOLERANCE)) {
    throw new RangeError(
      `no direct ascent from latitude ${degrees(padLatitudeRad)}° reaches an orbit inclined ${degrees(orbit.inclinationRad)}°`,
    );
  }
  const northRad = asin(Math.max(-1, Math.min(1, sine)));
  const semiMajorAxisM =
    WGS84_SEMI_MAJOR_AXIS_M +
    (orbit.perigeeAltitudeM + orbit.apogeeAltitudeM) / 2;
  const speedMPerS = Math.sqrt(WGS84_GM_M3_PER_S2 / semiMajorAxisM);
  const turningMPerS =
    WGS84_EARTH_ROTATION_RATE_RAD_PER_S * semiMajorAxisM * cos(padLatitudeRad);
  const heading = (inertialRad: number): LaunchAzimuth => ({
    azimuthInertialRad: wrapped(inertialRad),
    azimuthGroundRelativeRad: wrapped(
      atan2(
        speedMPerS * sin(inertialRad) - turningMPerS,
        speedMPerS * cos(inertialRad),
      ),
    ),
  });
  return { north: heading(northRad), south: heading(Math.PI - northRad) };
}

/**
 * The launch direction into an orbit that a direction word chooses, as
 * `launchDirection.direction` gives one: `northeast` or `northwest` the
 * heading north, `southeast` or `southwest` the heading south
 * (`launchAzimuths`). It has no `estimateRange`: a heading derived from an
 * orbit gives none. Throws a `RangeError`, besides `launchAzimuths`'s, for
 * a word whose east or west the orbit contradicts: east for a retrograde
 * orbit, west for a prograde one. A polar orbit, exactly 90°, takes either.
 */
export function launchDirectionFromOrbit(
  orbit: Orbit,
  padLatitudeRad: number,
  direction: DirectionFlown,
): LaunchDirection {
  const east = direction === "northeast" || direction === "southeast";
  const { inclinationRad } = orbit;
  if (
    (east && inclinationRad > RIGHT_ANGLE) ||
    (!east && inclinationRad < RIGHT_ANGLE)
  ) {
    throw new RangeError(
      `"${direction}" heads ${east ? "east" : "west"}, but an orbit inclined ${degrees(inclinationRad)}° is ${east ? "retrograde" : "prograde"}, so it is reached heading ${east ? "west" : "east"}`,
    );
  }
  const both = launchAzimuths(orbit, padLatitudeRad);
  return direction === "northeast" || direction === "northwest"
    ? both.north
    : both.south;
}

function degrees(angleRad: number): string {
  return String(Math.round((angleRad * 180 * 1e4) / Math.PI) / 1e4);
}
