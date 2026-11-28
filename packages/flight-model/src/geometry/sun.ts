import type { MissionClockInput } from "../mission-clock";
import { cos, sin } from "../math/math";
import type { Vector3 } from "./vector";
import { cross, dot, length, scale, subtract } from "./vector";
import { WGS84_GM_M3_PER_S2 } from "./wgs84";

/** Where the Sun is from Earth's center at an instant. */
export interface SunFromEarth {
  /** A unit vector in the `earth-centered-inertial` frame. */
  readonly direction: Vector3;
  readonly distanceM: number;
}

/**
 * The Sun-Earth L2 point and the Sun-Earth rotating frame's axes at an
 * instant, in the `earth-centered-inertial` frame: x from Earth directly away
 * from the Sun, z toward the ecliptic's north pole, and y = z × x, the way
 * Earth moves along its orbit, so the axes are right-handed. The origin is
 * the L2 point on the x axis.
 */
export interface SunEarthL2Frame {
  readonly originM: Vector3;
  readonly xAxis: Vector3;
  readonly yAxis: Vector3;
  readonly zAxis: Vector3;
}

const DEGREE = Math.PI / 180;
const MILLISECONDS_PER_DAY = 86_400_000;
// 2000 January 1, 12:00 UT, the epoch J2000.0, as a Unix instant.
const J2000_MS = Date.UTC(2000, 0, 1, 12);

// The astronomical unit, in meters: IAU 2012 Resolution B2.
const ASTRONOMICAL_UNIT_M = 149_597_870_700;

// General precession in longitude, 5028.796195″ per Julian century (IAU 2006,
// Capitaine et al. 2003), in degrees per day.
const PRECESSION_DEG_PER_DAY = 5028.796_195 / 3600 / 36_525;

// The constant of aberration, 20.49552″ (IAU 1976 System of Astronomical
// Constants), in degrees.
const ABERRATION_DEG = 20.495_52 / 3600;

// The Sun's and the Moon's gravitational parameters, in m³/s², from JPL's
// planetary ephemeris DE440 (Park et al. 2021); Earth's is WGS 84's.
const SUN_GM_M3_PER_S2 = 1.327_124_400_41e20;
const MOON_GM_M3_PER_S2 = 4.902_800_118e12;

/**
 * Where the Sun is from Earth's center at an instant, in the inertial frame
 * of a mission's T-zero.
 *
 * The Sun's place comes from the low-precision formulas of The Astronomical
 * Almanac (U.S. Naval Observatory and HM Nautical Almanac Office, published
 * yearly; Section C, "Low precision formulas for the Sun"), stated there to
 * give the Sun's apparent coordinates to 0.01° from 1950 to 2050. Which
 * edition and page these coefficients were taken from was not checked against
 * a copy. With n the days from
 * J2000.0 (here in UTC, which is under 70 s, or 0.001° of the Sun's motion,
 * from the TT the Almanac means):
 *
 * - mean longitude L = 280.460° + 0.9856474° n
 * - mean anomaly g = 357.528° + 0.9856003° n
 * - ecliptic longitude λ = L + 1.915° sin g + 0.020° sin 2g; latitude 0
 * - obliquity ε = 23.439° − 0.0000004° n
 * - distance R = 1.00014 − 0.01671 cos g − 0.00014 cos 2g astronomical units
 *
 * λ and ε are referred to the equator and equinox of the date. This
 * library's inertial frame keeps Earth's axes at T-zero, so the longitude is
 * carried back to T-zero's equinox by the general precession over the time
 * between, and the equinox is placed against the prime meridian at T-zero by
 * Greenwich mean sidereal time, from the U.S. Naval Observatory's
 * approximation, GMST = 18.697374558 h + 24.06570982441908 h × D, with D the
 * days from J2000.0 in UT1 (here UTC, which is within 0.9 s of it), stated to
 * lose 0.1 s a century. Nutation, up to 17″, is left out, as the Almanac's
 * formulas leave it.
 *
 * The formulas give the Sun's apparent place, where its light shows it, which
 * aberration puts 20.5″ behind its geometric place along the ecliptic. The
 * Sun-Earth line, and L2 on it, is geometric, as Horizons' tables are, so the
 * constant of aberration, 20.49552″ (IAU 1976), is added back to λ. Against
 * Horizons' Sun from 2026-08-30 to 2027-01-17, the direction is within
 * 0.0064° (0.0119° without that step) and the distance within 9,700 km.
 */
export function sunFromEarth({
  instantMs,
  tZeroMs,
}: MissionClockInput): SunFromEarth {
  const n = daysFromJ2000(instantMs);
  const g = degreesToRadians(357.528 + 0.985_600_3 * n);
  const longitudeDeg =
    280.46 +
    0.985_647_4 * n +
    1.915 * sin(g) +
    0.02 * sin(2 * g) +
    ABERRATION_DEG -
    PRECESSION_DEG_PER_DAY * (n - daysFromJ2000(tZeroMs));
  const distanceAu = 1.000_14 - 0.016_71 * cos(g) - 0.000_14 * cos(2 * g);

  const longitude = degreesToRadians(longitudeDeg);
  const obliquity = obliquityRad(tZeroMs);
  const ofEquinox: Vector3 = [
    cos(longitude),
    cos(obliquity) * sin(longitude),
    sin(obliquity) * sin(longitude),
  ];
  return {
    direction: fromEquinoxAtTZero(ofEquinox, tZeroMs),
    distanceM: distanceAu * ASTRONOMICAL_UNIT_M,
  };
}

/**
 * The Sun-Earth L2 point and the Sun-Earth rotating frame's axes at an
 * instant, in the inertial frame of a mission's T-zero (`SunEarthL2Frame`).
 * The Sun's place is `sunFromEarth`'s. The point lies beyond Earth, away from
 * the Sun, where the circular restricted three-body problem puts L2 for the
 * Sun and the Earth and Moon together at the Sun's distance at that instant:
 * 1.48 to 1.53 million km, varying by 1.7 % either way with Earth's distance
 * from the Sun: docs/spec/3d-view.md's "about 1.5 million km", where the point
 * really is that day, computed rather than fixed. It is placed from Earth's
 * center, as the spec places it; the three-body problem places it from the Earth-Moon barycenter, which
 * lies up to 4,700 km from Earth's center toward the Moon.
 */
export function sunEarthL2Frame(input: MissionClockInput): SunEarthL2Frame {
  const sun = sunFromEarth(input);
  const xAxis = scale(sun.direction, -1);
  const pole = fromEquinoxAtTZero(
    [0, -sin(obliquityRad(input.tZeroMs)), cos(obliquityRad(input.tZeroMs))],
    input.tZeroMs,
  );
  // The formula puts the Sun on the ecliptic, so the pole is already at right
  // angles to x but for rounding; remove what rounding leaves.
  const zUnnormalized = subtract(pole, scale(xAxis, dot(pole, xAxis)));
  const zAxis = scale(zUnnormalized, 1 / length(zUnnormalized));
  return {
    originM: scale(xAxis, l2DistanceFraction() * sun.distanceM),
    xAxis,
    yAxis: cross(zAxis, xAxis),
    zAxis,
  };
}

/**
 * L2's distance beyond the smaller body, as a fraction of the two bodies'
 * distance apart, in the circular restricted three-body problem: the root γ
 * of (1 − μ) / (1 + γ)² + μ / γ² = 1 − μ + γ, with μ the smaller body's share
 * of the mass, by Newton's method from 0.01, near Hill's (μ / 3)^(1/3). For
 * the Sun and the Earth and Moon, γ = 0.01008.
 */
function l2DistanceFraction(): number {
  const smaller = WGS84_GM_M3_PER_S2 + MOON_GM_M3_PER_S2;
  const mu = smaller / (SUN_GM_M3_PER_S2 + smaller);
  let gamma = 0.01;
  for (let step = 0; step < 20; step += 1) {
    const big = 1 + gamma;
    const residual =
      (1 - mu) / (big * big) + mu / (gamma * gamma) - (1 - mu + gamma);
    const slope =
      (-2 * (1 - mu)) / (big * big * big) -
      (2 * mu) / (gamma * gamma * gamma) -
      1;
    gamma -= residual / slope;
  }
  return gamma;
}

function daysFromJ2000(instantMs: number): number {
  if (!Number.isFinite(instantMs)) {
    throw new RangeError("The instant must be a finite time.");
  }
  return (instantMs - J2000_MS) / MILLISECONDS_PER_DAY;
}

function degreesToRadians(degrees: number): number {
  return (degrees - 360 * Math.floor(degrees / 360)) * DEGREE;
}

/** The Almanac's mean obliquity of the ecliptic at T-zero. */
function obliquityRad(tZeroMs: number): number {
  return (23.439 - 0.000_000_4 * daysFromJ2000(tZeroMs)) * DEGREE;
}

/**
 * A vector given against the equator and equinox at T-zero, in the inertial
 * frame, whose x axis is the prime meridian at T-zero: turned about the pole
 * by Greenwich mean sidereal time, the equinox's angle west of the meridian.
 */
function fromEquinoxAtTZero(v: Vector3, tZeroMs: number): Vector3 {
  const siderealHours =
    18.697_374_558 + 24.065_709_824_419_08 * daysFromJ2000(tZeroMs);
  const angle = degreesToRadians(15 * siderealHours);
  const cosAngle = cos(angle);
  const sinAngle = sin(angle);
  return [
    cosAngle * v[0] + sinAngle * v[1],
    -sinAngle * v[0] + cosAngle * v[1],
    v[2],
  ];
}
