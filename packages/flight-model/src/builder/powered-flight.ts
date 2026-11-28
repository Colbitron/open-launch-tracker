// Powered flight between two Earth-fixed states the builder knows, such as
// an ascent between two profile states. Thrust is steered to arrive at the
// second state exactly; the path is a polynomial in time, so it is smooth
// and fixed by its two ends.

import type { CartesianState } from "../geometry/vector";
import { interpolatedState } from "../trajectory/interpolation";
import type { TrajectoryPoint } from "../trajectory/trajectory";

/** A state on the mission clock, Earth-fixed. */
export interface TimedState {
  readonly missionClockSeconds: number;
  readonly earthFixed: CartesianState;
}

/** A powered path: its Earth-fixed state at any time between its ends. */
export type PoweredPath = (missionClockSeconds: number) => CartesianState;

function asPoint({
  missionClockSeconds,
  earthFixed,
}: TimedState): TrajectoryPoint {
  return {
    missionClockSeconds,
    ...earthFixed,
    label: { kind: "Predicted", approximate: false },
  };
}

/**
 * The cubic through both positions with both velocities, whose acceleration
 * changes steadily (linearly in time) from one end to the other. It is the
 * model's own interpolation rule, so points on it reproduce it exactly at
 * any spacing.
 */
export function steadyPath(from: TimedState, to: TimedState): PoweredPath {
  const before = asPoint(from);
  const after = asPoint(to);
  return (missionClockSeconds) =>
    interpolatedState(before, after, missionClockSeconds);
}
