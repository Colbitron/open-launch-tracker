import { convertState } from "../geometry/frames";
import type { CartesianState } from "../geometry/vector";
import type { Phase, TrajectoryPoint } from "../trajectory/trajectory";

/** A stored point's state in the Earth-fixed frame at its own time. */
export function earthFixedStateOf(
  point: TrajectoryPoint,
  phase: Phase,
): CartesianState {
  return convertState(point, {
    from: phase.frame,
    to: "earth-fixed",
    missionClockSeconds: point.missionClockSeconds,
  });
}
