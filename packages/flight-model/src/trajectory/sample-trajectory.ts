import { convertState } from "../geometry/frames";
import { geodeticFromEarthFixed } from "../geometry/geodesy";
import type { CartesianState } from "../geometry/vector";
import { length } from "../geometry/vector";
import { interpolatedLabel, interpolatedState } from "./interpolation";
import { MalformedTrajectoriesError } from "./well-formed";
import type {
  BodyPath,
  Phase,
  PositionLabel,
  Trajectory,
  TrajectoryPoint,
} from "./trajectory";

/** Where a vehicle is at one mission-clock time, and how that is known. */
export interface TrajectorySample {
  readonly missionClockSeconds: number;
  /** The phase in force: at a boundary, the phase that begins there. */
  readonly phase: Phase;
  readonly label: PositionLabel;
  /** Position, and velocity relative to the ground, in the Earth-fixed frame. */
  readonly earthFixed: CartesianState;
  /** Altitude above the WGS 84 ellipsoid. */
  readonly altitudeM: number;
  /**
   * Speed relative to the ground, the size of the Earth-fixed velocity,
   * vertical motion included. It is measured the same way in every phase, so
   * it has no jump where the frame changes. A vehicle at rest on the pad has
   * none.
   */
  readonly groundRelativeSpeedMPerS: number;
  /**
   * Speed in the inertial frame, which adds the ground's own motion as Earth
   * turns: a vehicle at rest on the equator has about 465 m/s. Near orbit it
   * is the orbital speed. It too has no jump where the frame changes.
   */
  readonly inertialSpeedMPerS: number;
}

/** The first and last mission-clock times a trajectory covers. */
export interface MissionClockSpan {
  readonly startMissionClockSeconds: number;
  readonly endMissionClockSeconds: number;
}

/**
 * A trajectory's span on the mission clock: the times of its first and last
 * points. `sampleTrajectory` is undefined outside it; docs/published-files.md
 * says what to show there. Throws a `MalformedTrajectoriesError` for a trajectory
 * with no points, which is not well formed.
 */
export function trajectorySpan(trajectory: Trajectory): MissionClockSpan {
  const start = trajectory.phases[0]?.points[0];
  const end = trajectory.phases.at(-1)?.points.at(-1);
  if (start === undefined || end === undefined) {
    throw new MalformedTrajectoriesError(
      "trajectory.phases",
      "must hold at least one phase with points",
    );
  }
  return {
    startMissionClockSeconds: start.missionClockSeconds,
    endMissionClockSeconds: end.missionClockSeconds,
  };
}

/**
 * The index of the last element whose time is at or before a given time, for
 * elements in increasing time with the first at or before it.
 */
function lastAtOrBefore<T>(
  items: readonly T[],
  timeOf: (item: T) => number,
  missionClockSeconds: number,
): number {
  let low = 0;
  let high = items.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const item = items[middle];
    if (item !== undefined && timeOf(item) <= missionClockSeconds) low = middle;
    else high = middle - 1;
  }
  return low;
}

function startSeconds(phase: Phase): number {
  return phase.points[0]?.missionClockSeconds ?? Number.NaN;
}

/**
 * Samples a trajectory at a mission-clock time. Undefined outside the
 * trajectory's span (see `trajectorySpan`), where it says nothing about the
 * vehicle. Throws a `RangeError` for a time that is NaN or infinite, rather
 * than return a sample of nothing.
 *
 * Between two points of a phase the state follows the cubic Hermite rule in
 * `interpolatedState`, worked in the phase's frame and then expressed in the
 * Earth-fixed frame; at a point's own time the result is that point. The
 * label follows `interpolatedLabel`.
 *
 * The trajectory must be well formed, as every trajectory read by
 * `parseTrajectoryFile` is: it is not checked here, since this runs for
 * every vehicle on every frame drawn.
 */
export function sampleTrajectory(
  trajectory: Trajectory,
  missionClockSeconds: number,
): TrajectorySample | undefined {
  if (!Number.isFinite(missionClockSeconds)) {
    throw new RangeError("The mission-clock time must be a finite number.");
  }
  const { phases } = trajectory;
  const firstPhase = phases[0];
  const end = phases.at(-1)?.points.at(-1);
  if (firstPhase === undefined || end === undefined) return undefined;
  if (
    missionClockSeconds < startSeconds(firstPhase) ||
    missionClockSeconds > end.missionClockSeconds
  ) {
    return undefined;
  }

  const phase =
    phases[lastAtOrBefore(phases, startSeconds, missionClockSeconds)] ??
    firstPhase;
  const { points } = phase;
  const index = lastAtOrBefore(
    points,
    (point) => point.missionClockSeconds,
    missionClockSeconds,
  );
  const before = points[index];
  const after = points[index + 1];
  if (before === undefined) return undefined;

  const { state, label } = stateAndLabel(before, after, missionClockSeconds);
  const earthFixed = convertState(state, {
    from: phase.frame,
    to: "earth-fixed",
    missionClockSeconds,
  });
  const inertial = convertState(state, {
    from: phase.frame,
    to: "earth-centered-inertial",
    missionClockSeconds,
  });
  return {
    missionClockSeconds,
    phase,
    label,
    earthFixed,
    altitudeM: geodeticFromEarthFixed(earthFixed.positionM).altitudeM,
    groundRelativeSpeedMPerS: length(earthFixed.velocityMPerS),
    inertialSpeedMPerS: length(inertial.velocityMPerS),
  };
}

function stateAndLabel(
  before: TrajectoryPoint,
  after: TrajectoryPoint | undefined,
  missionClockSeconds: number,
): { state: CartesianState; label: PositionLabel } {
  if (
    after === undefined ||
    missionClockSeconds === before.missionClockSeconds
  ) {
    const { positionM, velocityMPerS } = before;
    return { state: { positionM, velocityMPerS }, label: before.label };
  }
  return {
    state: interpolatedState(before, after, missionClockSeconds),
    label: interpolatedLabel(before.label, after.label),
  };
}

/** A body's span on the mission clock: the times of its path's first and last points. */
export function bodySpan(body: BodyPath): MissionClockSpan {
  const start = body.points[0];
  const end = body.points.at(-1);
  if (start === undefined || end === undefined) {
    throw new MalformedTrajectoriesError(
      "body.points",
      "must hold at least two points",
    );
  }
  return {
    startMissionClockSeconds: start.missionClockSeconds,
    endMissionClockSeconds: end.missionClockSeconds,
  };
}

/**
 * Where a body is at a mission-clock time, from Earth's center, in the
 * inertial frame: between two points of its path by the same cubic
 * Hermite rule as a trajectory (`interpolatedState`), and at a point's own
 * time that point. Undefined outside its span, where nothing places it.
 * Throws a `RangeError` for a time that is NaN or infinite. The path must
 * be well formed, as every one `parseTrajectoryFile` reads is.
 */
export function sampleBody(
  body: BodyPath,
  missionClockSeconds: number,
): CartesianState | undefined {
  if (!Number.isFinite(missionClockSeconds)) {
    throw new RangeError("The mission-clock time must be a finite number.");
  }
  const { points } = body;
  const first = points[0];
  const last = points.at(-1);
  if (
    first === undefined ||
    last === undefined ||
    missionClockSeconds < first.missionClockSeconds ||
    missionClockSeconds > last.missionClockSeconds
  ) {
    return undefined;
  }
  const index = lastAtOrBefore(
    points,
    (point) => point.missionClockSeconds,
    missionClockSeconds,
  );
  const before = points[index];
  const after = points[index + 1];
  if (before === undefined) return undefined;
  if (
    after === undefined ||
    missionClockSeconds === before.missionClockSeconds
  ) {
    return { positionM: before.positionM, velocityMPerS: before.velocityMPerS };
  }
  return interpolatedState(before, after, missionClockSeconds);
}
