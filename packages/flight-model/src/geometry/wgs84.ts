// The World Geodetic System 1984 (WGS 84) defining parameters, from
// NIMA Technical Report TR8350.2, "Department of Defense World Geodetic
// System 1984", third edition, amendment 2 (2004), Table 3.1. NGA's later
// standard NGA.STND.0036 (2014) keeps the same values.

/** Semi-major axis (equatorial radius) of the WGS 84 ellipsoid. */
export const WGS84_SEMI_MAJOR_AXIS_M = 6_378_137.0;

/** Flattening of the WGS 84 ellipsoid, defined by its reciprocal. */
export const WGS84_FLATTENING = 1 / 298.257_223_563;

/**
 * Earth's angular velocity about its axis relative to inertial space
 * (7 292 115.0 × 10⁻¹¹ rad/s). Earth turns eastward: counterclockwise seen from
 * above the North Pole.
 */
export const WGS84_EARTH_ROTATION_RATE_RAD_PER_S = 7.292_115e-5;

/**
 * Earth's gravitational constant, GM, including the mass of the atmosphere
 * (3 986 004.418 × 10⁸ m³/s²).
 */
export const WGS84_GM_M3_PER_S2 = 3.986_004_418e14;

// Derived from the defining parameters (TR8350.2, section 3.4).

/** Semi-minor (polar) axis: a(1 − f), about 6 356 752.3142 m. */
export const WGS84_SEMI_MINOR_AXIS_M =
  WGS84_SEMI_MAJOR_AXIS_M * (1 - WGS84_FLATTENING);

/** First eccentricity squared: f(2 − f). */
export const WGS84_ECCENTRICITY_SQUARED =
  WGS84_FLATTENING * (2 - WGS84_FLATTENING);

/**
 * Earth's second zonal harmonic, J2 = −√5·C̄2,0, from the WGS 84 normalized
 * coefficient C̄2,0 = −0.484166774985 × 10⁻³ (TR8350.2, Table 3.3): the
 * flattening of Earth's gravity field, which turns a low orbit's plane
 * westward by several degrees a day.
 */
export const WGS84_J2 = Math.sqrt(5) * 0.484_166_774_985e-3;
