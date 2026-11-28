const MILLISECONDS_PER_SECOND = 1000;

/**
 * An instant and the T-zero to place it against, both UTC instants in
 * milliseconds since the Unix epoch, as returned by `Date.prototype.getTime()`
 * or `Date.parse()`. They are named so a call cannot swap them.
 */
export interface MissionClockInput {
  instantMs: number;
  tZeroMs: number;
}

/**
 * Places an instant on the mission clock: the seconds from T-zero to that
 * instant, negative before liftoff and positive after.
 */
export function missionClockSeconds({
  instantMs,
  tZeroMs,
}: MissionClockInput): number {
  if (!Number.isFinite(instantMs) || !Number.isFinite(tZeroMs)) {
    throw new RangeError("Both the instant and T-zero must be finite times.");
  }
  return (instantMs - tZeroMs) / MILLISECONDS_PER_SECOND;
}
