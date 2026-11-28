/**
 * The sizes the model accepts, checked by `assertWellFormed` and so by the
 * trajectory file's reader and writer. They keep everything that is accepted
 * safe to sample and to write back: with them no interpolated number can
 * overflow, every time and position survives the file's rounding, and an
 * error message never repeats more than a short name.
 *
 * Each is far beyond any mission we show. Raising one is a change to the
 * trajectory file (see the package README), so a reader of an older version
 * may refuse a file that uses it.
 */
export const LIMITS = {
  /**
   * The largest mission-clock time, before or after T-zero: about 31.7
   * years. At this size a time still holds to well under a millisecond.
   */
  maxMissionClockSeconds: 1e9,
  /**
   * The largest position component in either frame: ten million kilometers,
   * about seven times the distance to the Sun-Earth L2 point.
   */
  maxPositionComponentM: 1e10,
  /**
   * The largest velocity component in either frame: 1000 km/s. That leaves
   * room for an Earth-fixed velocity far from Earth, which includes the
   * ground's apparent motion, ω r, about 730 km/s at the largest position.
   */
  maxVelocityComponentMPerS: 1e6,
  /**
   * The smallest gap between consecutive points of a phase, with both times
   * rounded to the millisecond as the trajectory file writes them (see
   * `wholeMilliseconds`): one step of that rounding. So no point the reader
   * accepts is merged with its neighbor when written, and the interpolated
   * velocity stays finite.
   */
  minPointSpacingSeconds: 0.001,
  /** The most events in a mission. */
  maxEvents: 10_000,
  /** The most vehicles one event may concern. */
  maxVehicleIdsPerEvent: 1_000,
  /** The most trajectories in a mission, one per vehicle. */
  maxTrajectories: 1_000,
  /** The most phases in one trajectory. */
  maxPhasesPerTrajectory: 1_000,
  /**
   * The most points in all of a mission's trajectories together, about 80 MB
   * of trajectory file. A file holds at most this many labels too.
   */
  maxPoints: 1_000_000,
  /** The longest name, vehicle id or event name, in UTF-16 code units. */
  maxNameLength: 200,
} as const;

/**
 * The range of instants a JavaScript `Date` can hold, in milliseconds either
 * side of the Unix epoch (ECMAScript, section "Time Values and Time Range").
 */
export const MAX_DATE_MS = 8.64e15;

/**
 * A mission-clock time in whole milliseconds, rounded exactly as the
 * trajectory file's writer rounds it (`DECIMAL_PLACES.missionClockSeconds`
 * is 3). Rules about how far apart two times are judge these, so that a
 * trajectory is judged the same before and after a round trip through the
 * file: a time read back from a file rounds to the same whole number.
 */
export function wholeMilliseconds(missionClockSeconds: number): number {
  return Math.round(missionClockSeconds * 1000);
}
