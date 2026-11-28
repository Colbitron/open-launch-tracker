// Whether a vehicle is in Earth's shadow: how much of the Sun's disc it
// sees past Earth, for a model lit by the Sun (vehicle-models.ts, the
// viewer's choice of light, vehicle-display.ts). Plain arithmetic, which
// earth-shadow.test.ts tests.
//
// Earth is the WGS 84 ellipsoid, made a sphere of radius 1 by dividing each
// axis by its own radius; the point and the direction to the Sun are
// divided the same way, which bends angles by at most Earth's flattening,
// a third of a percent. From the point, Earth's disc has an angular radius
// of asin(1 / distance), and the Sun's disc is 0.2666° across in its
// radius, the mean of its 0.262° to 0.271° over the year. The share of
// the Sun seen is one less the overlap of the two discs on the sky over
// the Sun's, each disc taken as a flat circle of its angular radius: so
// through the penumbra at Earth's edge, and also far out, where Earth's
// disc is smaller than the Sun's (beyond about 1.37 million km), and Earth
// hides only part of the Sun even straight in front of it: at 1.5 million
// km on the Sun-Earth line it hides 83%, and 17% is seen. Taking Earth's
// edge as a flat circle is close wherever it matters: near Earth the Sun's
// disc is tiny beside Earth's, and far out both are. Left out: the
// atmosphere's bending of sunlight, which lights a point a little longer
// at dusk, and the Moon's shadow.
import type { Vector3 } from "@open-launch-tracker/flight-model";

const EQUATORIAL_RADIUS_M = 6_378_137;
const POLAR_RADIUS_M = 6_356_752.314_245;
/** The Sun's mean angular radius, seen from Earth. */
const SUN_RADIUS_RAD = (0.2666 * Math.PI) / 180;

/**
 * The share of the Sun's disc seen from a point past Earth, from 0, in
 * Earth's shadow, to 1, in full sunlight. `positionM` is in the Earth-fixed
 * frame, in meters; `towardSun` is the direction to the Sun in that frame.
 */
export function sunlitShare(positionM: Vector3, towardSun: Vector3): number {
  const point: Vector3 = [
    positionM[0] / EQUATORIAL_RADIUS_M,
    positionM[1] / EQUATORIAL_RADIUS_M,
    positionM[2] / POLAR_RADIUS_M,
  ];
  const sunScaled: Vector3 = [
    towardSun[0] / EQUATORIAL_RADIUS_M,
    towardSun[1] / EQUATORIAL_RADIUS_M,
    towardSun[2] / POLAR_RADIUS_M,
  ];
  const distance = Math.hypot(...point);
  const sunLength = Math.hypot(...sunScaled);
  if (distance === 0 || sunLength === 0) return 1;
  // Earth's angular radius from the point; a point on or under the ground
  // sees half the sky hidden.
  const earthRad = Math.asin(Math.min(1, 1 / distance));
  // The angle between the Sun and Earth's center, as seen from the point.
  const cosine =
    -(
      point[0] * sunScaled[0] +
      point[1] * sunScaled[1] +
      point[2] * sunScaled[2]
    ) /
    (distance * sunLength);
  const sunFromCenterRad = Math.acos(Math.min(Math.max(cosine, -1), 1));
  const hidden = discOverlap(earthRad, SUN_RADIUS_RAD, sunFromCenterRad);
  return Math.min(Math.max(1 - hidden / (Math.PI * SUN_RADIUS_RAD ** 2), 0), 1);
}

/**
 * The area two circles of radii `a` and `b`, their centers `apart`, have
 * in common: none where they do not meet, the smaller one's whole where it
 * lies inside the other, and otherwise the two circular segments of their
 * lens.
 */
function discOverlap(a: number, b: number, apart: number): number {
  if (apart >= a + b) return 0;
  if (apart <= Math.abs(a - b)) return Math.PI * Math.min(a, b) ** 2;
  const clamp = (value: number) => Math.min(Math.max(value, -1), 1);
  return (
    a ** 2 *
      Math.acos(clamp((apart ** 2 + a ** 2 - b ** 2) / (2 * apart * a))) +
    b ** 2 *
      Math.acos(clamp((apart ** 2 + b ** 2 - a ** 2) / (2 * apart * b))) -
    0.5 *
      Math.sqrt(
        Math.max(
          (-apart + a + b) *
            (apart + a - b) *
            (apart - a + b) *
            (apart + a + b),
          0,
        ),
      )
  );
}
