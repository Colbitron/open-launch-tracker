import type { CartesianState, Vector3 } from "../geometry/vector";
import { add, scale, subtract } from "../geometry/vector";
import type { PositionLabel, TrajectoryPoint } from "./trajectory";

/**
 * The state between two consecutive points of a phase, by cubic Hermite
 * interpolation: the one cubic in time per axis that passes through both
 * positions with both velocities. The velocity is that cubic's derivative,
 * so position and velocity agree, and both are continuous across points.
 * The result is in the phase's frame.
 */
export function interpolatedState(
  before: Omit<TrajectoryPoint, "label">,
  after: Omit<TrajectoryPoint, "label">,
  missionClockSeconds: number,
): CartesianState {
  const durationSeconds =
    after.missionClockSeconds - before.missionClockSeconds;
  const s =
    (missionClockSeconds - before.missionClockSeconds) / durationSeconds;
  const s2 = s * s;
  const s3 = s2 * s;

  // The Hermite basis functions and their derivatives with respect to s.
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  const dh00 = 6 * s2 - 6 * s;
  const dh10 = 3 * s2 - 4 * s + 1;
  const dh01 = -6 * s2 + 6 * s;
  const dh11 = 3 * s2 - 2 * s;

  const combine = (
    c00: number,
    c10: number,
    c01: number,
    c11: number,
  ): Vector3 =>
    add(
      add(
        scale(before.positionM, c00),
        scale(before.velocityMPerS, c10 * durationSeconds),
      ),
      add(
        scale(after.positionM, c01),
        scale(after.velocityMPerS, c11 * durationSeconds),
      ),
    );

  return {
    positionM: combine(h00, h10, h01, h11),
    velocityMPerS: scale(combine(dh00, dh10, dh01, dh11), 1 / durationSeconds),
  };
}

/**
 * The acceleration of the interpolating cubic at its two ends. It changes
 * linearly in between, so its largest size over the interval is at one of
 * these ends.
 */
export function interpolatedEndAccelerationsMPerS2(
  before: TrajectoryPoint,
  after: TrajectoryPoint,
): readonly [atBefore: Vector3, atAfter: Vector3] {
  const durationSeconds =
    after.missionClockSeconds - before.missionClockSeconds;
  const displacementM = subtract(after.positionM, before.positionM);
  const perSecondSquared = 1 / (durationSeconds * durationSeconds);
  // Second derivatives of the Hermite basis at s = 0 and s = 1, divided by
  // the squared duration to turn them into time derivatives.
  const atBefore = subtract(
    scale(displacementM, 6),
    scale(
      add(scale(before.velocityMPerS, 4), scale(after.velocityMPerS, 2)),
      durationSeconds,
    ),
  );
  const atAfter = add(
    scale(displacementM, -6),
    scale(
      add(scale(before.velocityMPerS, 2), scale(after.velocityMPerS, 4)),
      durationSeconds,
    ),
  );
  return [scale(atBefore, perSecondSquared), scale(atAfter, perSecondSquared)];
}

/**
 * The label of a position interpolated between two points: no better known
 * than either. It is Tracked only when both points are, and then carries the
 * later of their last measurements, or, between two points of as-flown data,
 * the earlier point's source; between one of each, the last measurement,
 * the lesser claim. It is approximate when either point is.
 */
export function interpolatedLabel(
  before: PositionLabel,
  after: PositionLabel,
): PositionLabel {
  const approximate = before.approximate || after.approximate;
  if (before.kind === "Tracked" && after.kind === "Tracked") {
    const measured = [before, after].flatMap((label) =>
      label.lastMeasurementMs !== undefined ? [label.lastMeasurementMs] : [],
    );
    if (measured.length === 0 && before.asFlownSource !== undefined) {
      return {
        kind: "Tracked",
        approximate,
        asFlownSource: before.asFlownSource,
      };
    }
    return {
      kind: "Tracked",
      approximate,
      lastMeasurementMs: Math.max(...measured),
    };
  }
  return { kind: "Predicted", approximate };
}
