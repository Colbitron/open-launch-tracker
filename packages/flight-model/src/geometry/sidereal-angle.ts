// The Greenwich mean sidereal angle: how far Earth has turned from the
// vernal equinox, the direction a published element set's right ascension
// is measured from. Pure, and built only from arithmetic every runtime does
// identically ("Same bytes in every runtime" in this package's README).
// geometry/sun.ts computes Greenwich mean sidereal time on its own, by the
// U.S. Naval Observatory's approximation; the two differ by under a second of
// arc in this century. Making one use the other is a separate change.

const TURN = 2 * Math.PI;
const SECONDS_PER_DAY = 86_400;
const DAYS_PER_JULIAN_CENTURY = 36_525;

/** J2000.0, 2000-01-01 12:00:00, as a Unix instant in milliseconds. */
const J2000_MS = 946_728_000_000;

/**
 * The Greenwich mean sidereal angle at a UTC instant, in [0, 2π), by the
 * IAU 1982 expression (Aoki et al., 1982), as Vallado gives it
 * (Fundamentals of Astrodynamics and Applications, eq. 3-45), in seconds of
 * time: 67 310.548 41 + (876 600 h + 8 640 184.812 866) T + 0.093 104 T²
 * − 6.2 × 10⁻⁶ T³, with T the Julian centuries from J2000.0. It is the
 * angle SGP4's element sets are referred to (their frame, TEME, has its x
 * axis at the mean equinox as this angle places it), so a right ascension
 * from CelesTrak less this angle is a longitude on Earth.
 *
 * UTC is taken for UT1: they differ by under 0.9 s, which turns Earth by
 * under 0.004°. The 876 600 h term is 86 400 s a day exactly, so it is
 * taken as a day's fraction, which keeps the sum small and exact enough.
 */
export function greenwichMeanSiderealAngleRad(utcMs: number): number {
  const days = (utcMs - J2000_MS) / (SECONDS_PER_DAY * 1000);
  const centuries = days / DAYS_PER_JULIAN_CENTURY;
  const seconds =
    67_310.548_41 +
    SECONDS_PER_DAY * (days - Math.floor(days)) +
    8_640_184.812_866 * centuries +
    0.093_104 * centuries * centuries -
    6.2e-6 * centuries * centuries * centuries;
  const angle = ((seconds / SECONDS_PER_DAY) % 1) * TURN;
  const wrapped = angle < 0 ? angle + TURN : angle;
  return wrapped < TURN ? wrapped : 0;
}
