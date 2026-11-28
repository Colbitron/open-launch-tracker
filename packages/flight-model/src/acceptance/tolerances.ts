/**
 * The numbers behind the acceptance bar's words, set from the Flight 15
 * prototype's trajectories and recorded, each with its reason, under
 * "Acceptance bar" in docs/spec/flight-model.md; the package README's "The
 * acceptance bar" gives what each built trajectory came to against them.
 * They hold a trajectory to its own published events and to physics, not to
 * a webcast. Change a value here and in the spec together.
 */
export interface AcceptanceTolerances {
  /**
   * How far an event may be from its published time; covers rounding. Both
   * times are first rounded to the millisecond, as the trajectory file writes
   * them, so a trajectory accepted before a round trip through the file is
   * accepted after it.
   */
  readonly eventTimeSeconds: number;
  /** "Exactly" at a fixed site: the launch pad, a landing zone or a tower. */
  readonly fixedSiteM: number;
  /** "Approximately" at a droneship. */
  readonly droneshipM: number;
  /** How far perigee and apogee altitude may be from the target orbit's. */
  readonly orbitAltitudeM: number;
  /** How far inclination may be from the target orbit's. */
  readonly orbitInclinationRad: number;
  /**
   * How far a departure orbit's C3, counted with Earth's oblateness, may
   * be from its target's. Perigee and inclination are held by
   * `orbitAltitudeM` and `orbitInclinationRad`.
   */
  readonly departureC3M2PerS2: number;
  /**
   * The largest speed relative to the ground at which a vehicle counts as
   * at rest: at the start, on the launch pad, and at the end on a fixed site
   * or a droneship.
   */
  readonly atRestMPerS: number;
  /** The largest gap in position where one phase ends and the next begins. */
  readonly positionJumpM: number;
  /**
   * The largest change in velocity where one phase ends and the next
   * begins, compared as vectors in the Earth-fixed frame, so that a turn
   * counts as well as a change of speed.
   */
  readonly velocityJumpMPerS: number;
  /**
   * The widest gap between consecutive points of an Earth-fixed phase, with
   * times rounded to the millisecond as the file writes them. With
   * `accelerationMPerS2` it bounds how far a point can sit out of line with
   * its neighbors unseen: about 1 667 m with the defaults (see the package
   * README).
   */
  readonly earthFixedPointSpacingSeconds: number;
  /**
   * The widest gap between consecutive points of an inertial phase, with
   * times rounded as above. With `gravityResidualMPerS2` it bounds a point
   * out of line to about 480 m with the defaults; cubic Hermite
   * interpolation itself strays by 6 m at this spacing on a 400 km orbit
   * (see the package README).
   */
  readonly inertialPointSpacingSeconds: number;
  /**
   * The largest acceleration the interpolated path may show in an
   * Earth-fixed phase, which may be powered or in the atmosphere. A point
   * out of line with its neighbors shows as a spike in acceleration.
   */
  readonly accelerationMPerS2: number;
  /**
   * In an inertial phase, which is unpowered flight above the atmosphere,
   * how far the interpolated path's acceleration may differ from Earth's
   * point-mass gravity, μ/r² towards its center. It covers Earth's
   * oblateness (up to about 0.03 m/s² in low orbit), the Moon's pull on a
   * vehicle passing it at several thousand kilometers (about 0.06 m/s²) and
   * the interpolation's own error at the widest spacing (0.013 m/s²).
   */
  readonly gravityResidualMPerS2: number;
  /**
   * How far below the WGS 84 ellipsoid a position may go and still count as
   * above the surface. Sea level lies up to about 110 m below the
   * ellipsoid, and we have no terrain model.
   */
  readonly belowEllipsoidM: number;
  /**
   * How far apart two vehicles may be before they separate, when their
   * trajectories should coincide. Builders give both the same points, so
   * this only covers arithmetic.
   */
  readonly coincidenceM: number;
  /** How far apart their velocities may be before they separate. */
  readonly coincidenceMPerS: number;
}

export const ACCEPTANCE_TOLERANCES: AcceptanceTolerances = {
  // One step of the file's rounding: a point and an event a hair apart can
  // round to neighboring milliseconds, such as 72.4996 s and 72.4994 s.
  eventTimeSeconds: 0.001,
  fixedSiteM: 1,
  droneshipM: 2_000,
  // Osculating and published mean altitudes differ by up to some tens of
  // kilometers in low orbit, mostly because of Earth's oblateness: Flight
  // 15's coast swings up to 10.9 km from its mean target.
  orbitAltitudeM: 20_000,
  orbitInclinationRad: (0.2 * Math.PI) / 180,
  // 0.001 km²/s². The builder's coast and this check count C3 in the same
  // field, with Earth's oblateness, where it is constant along a coast, so
  // the check can catch only a fault in the burn's solve or the file's
  // rounding: a C3 check on a solved burn tests the solver, not the
  // physics. It is 1,000 times the solver's own tolerance, 0.000001
  // km²/s², and about 50 times the most the file's rounding of positions
  // to the decimeter and velocities to the millimeter per second can move
  // C3 at a departure's end, about 0.00002 km²/s² (it moved Roman's second
  // stage's by 0.0000063). Roman's ephemeris from NASA/JPL Horizons, in a
  // fuller field with the Sun and Moon, says only how steady the target
  // is: within 0.00010 km²/s² of its first value through the half hour
  // after the deployment, spread over 0.00017 in all.
  departureC3M2PerS2: 1_000,
  atRestMPerS: 1,
  // The builder's phases meet exactly. After the file, where the frame
  // changes at a join, rounding a point's time by up to half a millisecond
  // moves its Earth-fixed position by Earth's rotation rate times its
  // distance from the axis times that, about 0.23 m near the ground, to
  // which rounding both positions to the decimeter adds up to 0.17 m. That
  // term grows with distance from Earth and passes 10 m from rounding alone
  // at about 270 000 km, so look at this again before a mission changes
  // frame far from Earth, as the Moon and L2 missions will.
  positionJumpM: 10,
  velocityJumpMPerS: 1,
  earthFixedPointSpacingSeconds: 10,
  inertialPointSpacingSeconds: 120,
  // About 10 g: above any launch vehicle's ascent or a booster's entry.
  accelerationMPerS2: 100,
  gravityResidualMPerS2: 0.2,
  belowEllipsoidM: 120,
  coincidenceM: 1,
  coincidenceMPerS: 0.1,
};
