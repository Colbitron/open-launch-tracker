import {
  WGS84_GM_M3_PER_S2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "@open-launch-tracker/flight-model";
import type { ElementSetFields } from "./orbit-data";

const SECONDS_PER_DAY = 86_400;
const REVOLUTIONS_PER_DAY_PER_RAD_PER_S = SECONDS_PER_DAY / (2 * Math.PI);

/**
 * The fastest mean motion of an object above the Earth's surface, in
 * revolutions a day: about 17.04.
 *
 * An orbit's closest distance to Earth's center is a(1 − e), which is at
 * most its semi-major axis a. For the whole orbit to lie above the surface
 * a(1 − e) must exceed the surface's radius, so a does too. By Kepler's
 * third law n = √(GM / a³), so a smallest a is a largest n: with WGS 84's
 * GM, 3.986 004 418 × 10¹⁴ m³/s², and its equatorial radius, 6 378 137 m,
 * √(3.986 004 418 × 10¹⁴ / 2.594 666 4 × 10²⁰) = 1.239 447 × 10⁻³ rad/s,
 * times 86 400 s / 2π, is 17.043 6 revolutions a day. The equatorial
 * radius is the one the altitudes below are measured from; the polar
 * radius, 21 km less, would allow 17.13, but no object stays in orbit
 * within 21 km of the surface.
 */
export const MAX_MEAN_MOTION_REV_PER_DAY =
  Math.sqrt(WGS84_GM_M3_PER_S2 / WGS84_SEMI_MAJOR_AXIS_M ** 3) *
  REVOLUTIONS_PER_DAY_PER_RAD_PER_S;

/**
 * The radius of the Earth's Hill sphere, about 1.5 million km: a_⊕ ∛(m_⊕ /
 * 3M_☉) = 1.496 × 10¹¹ m × ∛(3.003 × 10⁻⁶ / 3). Beyond it the Sun's pull
 * outweighs the Earth's, so no orbit around the Earth has a larger
 * semi-major axis.
 */
const HILL_SPHERE_RADIUS_M = 1.5e9;

/**
 * The slowest mean motion of an object in orbit around the Earth, in
 * revolutions a day: about 0.0047, a revolution in 212 days. It is the mean
 * motion of an orbit whose semi-major axis is the Hill sphere's radius:
 * √(3.986 004 418 × 10¹⁴ / (1.5 × 10⁹)³) = 3.436 6 × 10⁻⁷ rad/s, times
 * 86 400 s / 2π. Without a lower bound, a mean motion near zero would put
 * the object infinitely far away.
 */
export const MIN_MEAN_MOTION_REV_PER_DAY =
  Math.sqrt(WGS84_GM_M3_PER_S2 / HILL_SPHERE_RADIUS_M ** 3) *
  REVOLUTIONS_PER_DAY_PER_RAD_PER_S;

/**
 * Perigee and apogee altitude, in meters, from an element set's mean motion
 * and eccentricity by the two-body method: the closest and farthest
 * distances from Earth's center less the WGS 84 equatorial radius, the
 * convention of published figures such as "265 by 279 km".
 *
 * Method: two-body. The semi-major axis follows from the mean motion n by
 * Kepler's third law, a = (GM / n²)^(1/3), with n in radians a second and
 * WGS 84's GM; perigee and apogee are a(1 − e) and a(1 + e). This is how
 * data/missions/starship-flight-15.json derived its target orbit, and the
 * same convention as the flight model's `osculatingOrbit`, so values from
 * here compare like with like with both.
 *
 * The other standard method is the one inside the SGP4 propagator
 * (Hoots and Roehrich, Spacetrack Report No. 3, 1980): it treats the mean
 * motion as Kozai's, corrects it for Earth's oblateness (J₂) into Brouwer's
 * mean motion and semi-major axis, and uses WGS 72's constants. The
 * correction is proportional to 3cos²i − 1, so its sign depends on the
 * inclination i: below about 54.7° it gives both altitudes higher than
 * this, by about 4 km at 270 km and 30.5°; at about 54.7° the two agree;
 * above it SGP4's are lower, by about 2 km at 270 km and 70°. It is right
 * only for propagating with SGP4, which nothing here does, and it needs
 * the inclination too. Either is a mean value, and the true distance
 * varies around it by several kilometers in low orbit.
 *
 * Domain: a finite mean motion from `MIN_MEAN_MOTION_REV_PER_DAY` to
 * `MAX_MEAN_MOTION_REV_PER_DAY` and a finite eccentricity from 0 up to but
 * not including 1, the ranges the CelesTrak reader accepts. In it the
 * result is always finite: the semi-major axis lies between the equatorial
 * radius and the Hill sphere's. For anything outside it, including NaN and
 * infinities, the function returns `undefined` rather than a meaningless
 * number. A perigee altitude below 0, which the domain allows when the
 * eccentricity is high, means the orbit would pass below the surface; the
 * reader reports such an element set.
 */
export function twoBodyApsisAltitudesM({
  meanMotionRevPerDay,
  eccentricity,
}: Pick<ElementSetFields, "meanMotionRevPerDay" | "eccentricity">):
  { perigeeAltitudeM: number; apogeeAltitudeM: number } | undefined {
  if (
    !(meanMotionRevPerDay >= MIN_MEAN_MOTION_REV_PER_DAY) ||
    !(meanMotionRevPerDay <= MAX_MEAN_MOTION_REV_PER_DAY) ||
    !(eccentricity >= 0) ||
    !(eccentricity < 1)
  ) {
    return undefined;
  }
  const meanMotionRadPerS =
    meanMotionRevPerDay / REVOLUTIONS_PER_DAY_PER_RAD_PER_S;
  const semiMajorAxisM = Math.cbrt(
    WGS84_GM_M3_PER_S2 / (meanMotionRadPerS * meanMotionRadPerS),
  );
  return {
    perigeeAltitudeM:
      semiMajorAxisM * (1 - eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
    apogeeAltitudeM:
      semiMajorAxisM * (1 + eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
  };
}
