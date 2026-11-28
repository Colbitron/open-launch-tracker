import { geodeticFromEarthFixed } from "../geometry/geodesy";
import type { Vector3 } from "../geometry/vector";
import { add, distance, length, scale, subtract } from "../geometry/vector";
import {
  WGS84_ECCENTRICITY_SQUARED,
  WGS84_GM_M3_PER_S2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "../geometry/wgs84";
import {
  interpolatedEndAccelerationsMPerS2,
  interpolatedState,
} from "../trajectory/interpolation";
import { wholeMilliseconds } from "../trajectory/limits";
import type {
  Phase,
  Trajectory,
  TrajectoryPoint,
} from "../trajectory/trajectory";
import { earthFixedStateOf } from "./earth-fixed-state";
import type { AcceptanceTolerances } from "./tolerances";
import type { Violation } from "./violation";
import { exceeds, meters, seconds } from "./violation";

/**
 * Where one phase ends and the next begins, the two points share a time and
 * must agree, compared in the Earth-fixed frame: position within
 * `positionJumpM`, and velocity, as a vector, within `velocityJumpMPerS`.
 */
export function boundaryViolations(
  before: Phase,
  after: Phase,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const end = before.points.at(-1);
  const start = after.points[0];
  if (end === undefined || start === undefined) return [];
  const endState = earthFixedStateOf(end, before);
  const startState = earthFixedStateOf(start, after);
  const where = `where "${before.name}" becomes "${after.name}" at ${seconds(start.missionClockSeconds)}`;
  const violations: Violation[] = [];

  const gapM = distance(endState.positionM, startState.positionM);
  if (exceeds(gapM, tolerances.positionJumpM)) {
    violations.push({
      condition: "plausibility",
      kind: "position-jump",
      message: `Position jumps ${meters(gapM)} ${where}.`,
    });
  }
  const velocityChangeMPerS = distance(
    endState.velocityMPerS,
    startState.velocityMPerS,
  );
  if (exceeds(velocityChangeMPerS, tolerances.velocityJumpMPerS)) {
    violations.push({
      condition: "plausibility",
      kind: "speed-jump",
      message: `Velocity jumps by ${velocityChangeMPerS.toFixed(1)} m/s ${where}, from ${length(endState.velocityMPerS).toFixed(1)} to ${length(startState.velocityMPerS).toFixed(1)} m/s relative to the ground.`,
    });
  }
  return violations;
}

/** Earth's point-mass gravity at a position, μ/r² towards its center. */
function gravityMPerS2(positionM: Vector3): Vector3 {
  const radiusM = length(positionM);
  return scale(positionM, -WGS84_GM_M3_PER_S2 / (radiusM * radiusM * radiusM));
}

/**
 * The largest acceleration of the interpolated path between two points
 * that the phase's rule allows for: the whole acceleration in an
 * Earth-fixed phase, and its difference from gravity in an inertial one.
 * The path's acceleration is linear in time between the points, so in an
 * Earth-fixed phase its largest size is at one end; gravity is not, so in
 * an inertial phase the midpoint is compared too.
 */
function largestAccelerationMPerS2(
  phase: Phase,
  before: TrajectoryPoint,
  after: TrajectoryPoint,
): number {
  const [atBefore, atAfter] = interpolatedEndAccelerationsMPerS2(before, after);
  if (phase.frame === "earth-fixed") {
    return Math.max(length(atBefore), length(atAfter));
  }
  const midpointSeconds =
    (before.missionClockSeconds + after.missionClockSeconds) / 2;
  const { positionM: midpointM } = interpolatedState(
    before,
    after,
    midpointSeconds,
  );
  return Math.max(
    length(subtract(atBefore, gravityMPerS2(before.positionM))),
    length(subtract(atAfter, gravityMPerS2(after.positionM))),
    length(
      subtract(scale(add(atBefore, atAfter), 0.5), gravityMPerS2(midpointM)),
    ),
  );
}

/**
 * Altitude above the WGS 84 ellipsoid of a position in a phase's frame. The
 * frames differ only by a turn about the z axis, which leaves altitude
 * unchanged, so the position needs no conversion.
 */
function altitudeOfM(positionM: Vector3): number {
  return geodeticFromEarthFixed(positionM).altitudeM;
}

/**
 * The smallest radius of curvature of the WGS 84 ellipsoid, the meridian's
 * at the equator, a(1 − e²), less 100 km so that it also bounds the
 * curvature of surfaces of equal altitude down to 100 km underground.
 */
const SMALLEST_CURVATURE_RADIUS_M =
  WGS84_SEMI_MAJOR_AXIS_M * (1 - WGS84_ECCENTRICITY_SQUARED) - 100_000;
/** How far below the lowest altitude found the path can dip unseen. */
const ALTITUDE_SCAN_MISS_M = 1;
/** A guard on the work per interval, far above what a real path needs. */
const MOST_ALTITUDE_SAMPLES = 100_000;

interface LowPoint {
  readonly missionClockSeconds: number;
  readonly altitudeM: number;
}

/**
 * The first time found, strictly between two points, at which the
 * interpolated path is below a floor, if any.
 *
 * This scans finely enough to bound the miss rather than find the true
 * minimum, which has no closed form above an ellipsoid. Along the path,
 * altitude's second derivative is at most |a| + |v|²/ρ, where ρ is the
 * smallest radius of curvature of the surfaces of equal altitude, so
 * between two samples δ apart the altitude cannot dip more than that bound
 * times δ²/8 below the lower of them. Each stretch is halved until that dip
 * would stay above the floor less `ALTITUDE_SCAN_MISS_M`, or a sample is
 * below the floor. A path that dips below the floor by more than that miss
 * is always found.
 */
function lowPointBetween(
  before: TrajectoryPoint,
  after: TrajectoryPoint,
  floorM: number,
): LowPoint | undefined {
  const startSeconds = before.missionClockSeconds;
  const durationSeconds = after.missionClockSeconds - startSeconds;
  const largestAccelerationMPerS2 = Math.max(
    ...interpolatedEndAccelerationsMPerS2(before, after).map(length),
  );
  // Speed changes by at most |a|·t from either end.
  const largestSpeedMPerS =
    (length(before.velocityMPerS) +
      length(after.velocityMPerS) +
      largestAccelerationMPerS2 * durationSeconds) /
    2;
  const altitudeCurvatureMPerS2 =
    largestAccelerationMPerS2 +
    (largestSpeedMPerS * largestSpeedMPerS) / SMALLEST_CURVATURE_RADIUS_M;
  if (!Number.isFinite(altitudeCurvatureMPerS2)) {
    return { missionClockSeconds: startSeconds, altitudeM: Number.NaN };
  }

  const stack = [
    {
      fromSeconds: startSeconds,
      toSeconds: after.missionClockSeconds,
      fromAltitudeM: altitudeOfM(before.positionM),
      toAltitudeM: altitudeOfM(after.positionM),
    },
  ];
  let samples = 0;
  for (let stretch = stack.pop(); stretch; stretch = stack.pop()) {
    const { fromSeconds, toSeconds, fromAltitudeM, toAltitudeM } = stretch;
    const widthSeconds = toSeconds - fromSeconds;
    const lowestPossibleM =
      Math.min(fromAltitudeM, toAltitudeM) -
      (altitudeCurvatureMPerS2 * widthSeconds * widthSeconds) / 8;
    if (lowestPossibleM >= floorM - ALTITUDE_SCAN_MISS_M) continue;
    samples += 1;
    const middleSeconds = fromSeconds + widthSeconds / 2;
    const middleAltitudeM = altitudeOfM(
      interpolatedState(before, after, middleSeconds).positionM,
    );
    if (exceeds(floorM, middleAltitudeM) || samples > MOST_ALTITUDE_SAMPLES) {
      return { missionClockSeconds: middleSeconds, altitudeM: middleAltitudeM };
    }
    stack.push(
      {
        fromSeconds: middleSeconds,
        toSeconds,
        fromAltitudeM: middleAltitudeM,
        toAltitudeM,
      },
      {
        fromSeconds,
        toSeconds: middleSeconds,
        fromAltitudeM,
        toAltitudeM: middleAltitudeM,
      },
    );
  }
  return undefined;
}

/**
 * Within a phase: consecutive points no further apart than the phase's
 * frame allows; the interpolated path's acceleration within
 * `accelerationMPerS2` in an Earth-fixed phase, or within
 * `gravityResidualMPerS2` of gravity in an inertial one; and the vehicle
 * above the surface at every point and everywhere between them.
 */
function withinPhaseViolations(
  phase: Phase,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  const violations: Violation[] = [];
  const inertial = phase.frame === "earth-centered-inertial";
  const spacingLimitSeconds = inertial
    ? tolerances.inertialPointSpacingSeconds
    : tolerances.earthFixedPointSpacingSeconds;
  const floorM = -tolerances.belowEllipsoidM;
  const belowSurface = ({ missionClockSeconds, altitudeM }: LowPoint) => {
    violations.push({
      condition: "plausibility",
      kind: "below-surface",
      message: `In "${phase.name}" at ${seconds(missionClockSeconds)}, altitude is ${meters(altitudeM)}, below the surface.`,
    });
  };
  let widestSpacingMs = 0;
  let widestFromSeconds = Number.NaN;

  phase.points.forEach((point, index) => {
    const altitudeM = altitudeOfM(point.positionM);
    const pointIsLow = exceeds(floorM, altitudeM);
    if (pointIsLow) {
      belowSurface({
        missionClockSeconds: point.missionClockSeconds,
        altitudeM,
      });
    }
    const next = phase.points[index + 1];
    if (next === undefined) return;

    const spacingMs =
      wholeMilliseconds(next.missionClockSeconds) -
      wholeMilliseconds(point.missionClockSeconds);
    if (!(spacingMs <= widestSpacingMs)) {
      widestSpacingMs = spacingMs;
      widestFromSeconds = point.missionClockSeconds;
    }

    const largestMPerS2 = largestAccelerationMPerS2(phase, point, next);
    const limitMPerS2 = inertial
      ? tolerances.gravityResidualMPerS2
      : tolerances.accelerationMPerS2;
    if (exceeds(largestMPerS2, limitMPerS2)) {
      const what = inertial
        ? "the path's acceleration differs from gravity by"
        : "the path accelerates at";
      violations.push({
        condition: "plausibility",
        kind: "acceleration",
        message: `In "${phase.name}" between ${seconds(point.missionClockSeconds)} and ${seconds(next.missionClockSeconds)}, ${what} ${largestMPerS2.toFixed(3)} m/s²; the limit is ${limitMPerS2.toFixed(3)} m/s².`,
      });
    }

    // A low end point is reported above; the path next to it is low too.
    if (!pointIsLow && !exceeds(floorM, altitudeOfM(next.positionM))) {
      const lowPoint = lowPointBetween(point, next, floorM);
      if (lowPoint !== undefined) belowSurface(lowPoint);
    }
  });

  // Spacing is judged with times rounded to the millisecond, as the file
  // writes them, so a trajectory is judged the same before and after a round
  // trip through it, and floating-point noise in the times cannot trip the
  // cap: points every 10 s from 8.24 s, 10.000000000000002 s apart, are
  // exactly 10 000 ms apart. Half a millisecond of slack absorbs the same
  // noise in the limit, as 1.001 s is 1000.9999999999999 ms; a rounded
  // spacing is a whole number of milliseconds, so the slack changes no
  // verdict against a limit of whole milliseconds.
  if (exceeds(widestSpacingMs, spacingLimitSeconds * 1000 + 0.5)) {
    violations.push({
      condition: "plausibility",
      kind: "point-spacing",
      message: `In "${phase.name}", points are up to ${seconds(widestSpacingMs / 1000)} apart, from ${seconds(widestFromSeconds)}; an ${phase.frame} phase allows ${seconds(spacingLimitSeconds)}.`,
    });
  }
  return violations;
}

/**
 * Between its start and end it is physically plausible: no jumps in
 * position or speed, and never below the surface.
 *
 * A jump inside a phase shows as acceleration, and how far a point can sit
 * out of line unseen grows with the square of the spacing between points.
 * So the spacing is capped per frame, and an inertial phase, which is
 * unpowered, must follow gravity closely rather than stay under a flat
 * limit. That bounds an unseen jump whatever spacing the builder chose.
 */
export function plausibilityViolations(
  trajectory: Trajectory,
  tolerances: AcceptanceTolerances,
): readonly Violation[] {
  return trajectory.phases.flatMap((phase, index) => {
    const previous = trajectory.phases[index - 1];
    return [
      ...(previous === undefined
        ? []
        : boundaryViolations(previous, phase, tolerances)),
      ...withinPhaseViolations(phase, tolerances),
    ];
  });
}
