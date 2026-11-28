/**
 * Splits a mission-clock time into the whole days, hours, minutes and
 * seconds that the mission clock shows, and which side of T-zero it is on.
 * The display and the address both build on it, so they always agree.
 *
 * The time is rounded down to a whole second, so each shown second lasts
 * exactly one second and the count runs …, T-00:00:01, T+00:00:00,
 * T+00:00:01, …: -0.5 s shows as one second before T-zero, and 0.5 s as
 * T-zero itself. T-zero counts as after it.
 */
export interface MissionClockParts {
  /** True before T-zero; false at T-zero and after. */
  readonly beforeTZero: boolean;
  readonly days: number;
  /** 0 to 23. */
  readonly hours: number;
  /** 0 to 59. */
  readonly minutes: number;
  /** 0 to 59. */
  readonly seconds: number;
}

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;

/**
 * @throws {RangeError} if `missionSeconds` is not finite. The replay clock
 *   never produces such a value, so it is a bug.
 */
export function missionClockParts(missionSeconds: number): MissionClockParts {
  if (!Number.isFinite(missionSeconds)) {
    throw new RangeError("A mission-clock time must be finite.");
  }
  const whole = Math.floor(missionSeconds);
  const size = Math.abs(whole);
  return {
    beforeTZero: whole < 0,
    days: Math.floor(size / SECONDS_PER_DAY),
    hours: Math.floor((size % SECONDS_PER_DAY) / SECONDS_PER_HOUR),
    minutes: Math.floor((size % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE),
    seconds: size % SECONDS_PER_MINUTE,
  };
}
