import type { Vector3 } from "../geometry/vector";
import { LIMITS, MAX_DATE_MS, wholeMilliseconds } from "./limits";
import type {
  BodyPoint,
  MissionBodies,
  MissionEvent,
  MissionTrajectories,
  Phase,
  Trajectory,
  TrajectoryPoint,
} from "./trajectory";

/**
 * Thrown when trajectories or a trajectory file break the rules of the
 * model, and when the data a trajectory is built from (a mission record, a
 * vehicle profile, the sites or the event-name mapping) is malformed or
 * inconsistent. The message starts with the path to the offending value,
 * such as `trajectories[0].phases[2].points[5]` or
 * `missionRecord.events[12].name`.
 */
export class MalformedTrajectoriesError extends Error {
  override readonly name = "MalformedTrajectoriesError";
  readonly path: string;

  constructor(path: string, problem: string) {
    super(`${path}: ${problem}`);
    this.path = path;
  }
}

function fail(path: string, problem: string): never {
  throw new MalformedTrajectoriesError(path, problem);
}

function seconds(value: number): string {
  return `${String(value)} s`;
}

/** The path of a key under a root, where the root may be empty. */
function child(root: string, key: string): string {
  return root === "" ? key : `${root}.${key}`;
}

function at(path: string, index: number): string {
  return `${path}[${String(index)}]`;
}

/**
 * Checks the rules that sampling and the trajectory file rely on, and
 * throws a `MalformedTrajectoriesError` naming the first one broken:
 *
 * - every number is finite and within `LIMITS`, and every name is
 *   non-empty and no longer than `LIMITS.maxNameLength`;
 * - there are no more events, trajectories, phases or points than `LIMITS`
 *   allows;
 * - trajectories are for distinct vehicles and have at least one phase;
 * - a phase has at least two points in strictly increasing time, at least
 *   `LIMITS.minPointSpacingSeconds` apart with times rounded to the
 *   millisecond as the file writes them, and each phase after the first
 *   begins at the time the one before it ends;
 * - a Tracked label's last measurement is a whole number of milliseconds
 *   that a JavaScript `Date` can hold, or, in its place, the source of its
 *   as-flown data is a name;
 * - an event concerns at least one vehicle, listed once, and a vehicle's
 *   events have distinct names;
 * - a phase's start and end events are events that concern its vehicle;
 * - a body is placed once, its path holds at least two points spaced as a
 *   phase's are, and the inertial frame's axes in the ICRF are unit vectors
 *   at right angles, in a right-handed order, each within 10⁻⁹.
 *
 * Each check is linear in the size of the mission. Whether the trajectory
 * is physically plausible is a separate question, answered by the
 * acceptance bar.
 */
export function assertWellFormed(mission: MissionTrajectories): void {
  checkMission(mission, "");
}

/**
 * As `assertWellFormed`, with every path starting at a root, such as `file`
 * for the trajectory file's reader.
 */
export function checkMission(mission: MissionTrajectories, root: string): void {
  const eventsByVehicle = checkEvents(mission.events, child(root, "events"));
  const trajectoriesPath = child(root, "trajectories");
  const { trajectories } = mission;
  checkCount(trajectories.length, LIMITS.maxTrajectories, trajectoriesPath);
  const vehicleIds = new Set<string>();
  const points = { remaining: LIMITS.maxPoints };
  trajectories.forEach((trajectory, index) => {
    const path = at(trajectoriesPath, index);
    // Checked before the id is quoted in any message below.
    checkTrajectory(trajectory, path, points);
    if (vehicleIds.has(trajectory.vehicleId)) {
      fail(path, `a second trajectory for vehicle "${trajectory.vehicleId}"`);
    }
    vehicleIds.add(trajectory.vehicleId);
    checkEventReferences(
      trajectory,
      eventsByVehicle.get(trajectory.vehicleId) ?? new Set(),
      path,
    );
  });
  if (mission.bodies !== undefined) {
    checkBodies(mission.bodies, child(root, "bodies"), points);
  }
}

/** The bodies' paths, and the axes that turn their orientations. */
function checkBodies(
  bodies: MissionBodies,
  path: string,
  points: { remaining: number },
): void {
  const axesPath = `${path}.inertialAxesInIcrf`;
  const [x, y, z] = bodies.inertialAxesInIcrf;
  bodies.inertialAxesInIcrf.forEach((axis, index) => {
    checkVector(axis, 1, at(axesPath, index));
  });
  const dot = (a: Vector3, b: Vector3) =>
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const off = (value: number) => !(Math.abs(value) <= 1e-9);
  if ([x, y, z].some((axis) => off(dot(axis, axis) - 1))) {
    fail(axesPath, "must be three unit vectors");
  }
  if (off(dot(x, y)) || off(dot(x, z)) || off(dot(y, z))) {
    fail(axesPath, "must be at right angles");
  }
  const crossed: Vector3 = [
    x[1] * y[2] - x[2] * y[1],
    x[2] * y[0] - x[0] * y[2],
    x[0] * y[1] - x[1] * y[0],
  ];
  if (off(dot(crossed, z) - 1)) {
    fail(axesPath, "must be right-handed: x × y = z");
  }
  const pathsPath = `${path}.paths`;
  const seen = new Set<string>();
  bodies.paths.forEach((body, index) => {
    const bodyPath = at(pathsPath, index);
    if (seen.has(body.bodyId)) {
      fail(bodyPath, `a second path for body "${body.bodyId}"`);
    }
    seen.add(body.bodyId);
    points.remaining -= body.points.length;
    if (points.remaining < 0) {
      fail(
        `${bodyPath}.points`,
        `brings the mission past ${String(LIMITS.maxPoints)} points, the most allowed`,
      );
    }
    checkBodyPoints(body.points, `${bodyPath}.points`);
  });
}

function checkBodyPoints(points: readonly BodyPoint[], path: string): void {
  if (points.length < 2) fail(path, "must hold at least two points");
  points.forEach((point, index) => {
    const pointPath = at(path, index);
    checkMissionClockSeconds(
      point.missionClockSeconds,
      `${pointPath}.missionClockSeconds`,
    );
    checkVector(
      point.positionM,
      LIMITS.maxPositionComponentM,
      `${pointPath}.positionM`,
    );
    checkVector(
      point.velocityMPerS,
      LIMITS.maxVelocityComponentMPerS,
      `${pointPath}.velocityMPerS`,
    );
    const previous = points[index - 1];
    if (previous === undefined) return;
    const spacingMs =
      wholeMilliseconds(point.missionClockSeconds) -
      wholeMilliseconds(previous.missionClockSeconds);
    if (spacingMs < wholeMilliseconds(LIMITS.minPointSpacingSeconds)) {
      fail(
        pointPath,
        `is ${seconds(point.missionClockSeconds - previous.missionClockSeconds)} after the point before it, with times rounded to the millisecond; at least ${seconds(LIMITS.minPointSpacingSeconds)} needed`,
      );
    }
  });
}

/**
 * Checks the rules above that concern one trajectory alone, leaving out
 * those about events, and throws a `MalformedTrajectoriesError` naming the
 * first one broken, with a path starting `trajectory`.
 */
export function assertWellFormedTrajectory(trajectory: Trajectory): void {
  checkTrajectory(trajectory, "trajectory", { remaining: LIMITS.maxPoints });
}

/**
 * Checks the rules above that concern events alone, and throws a
 * `MalformedTrajectoriesError` naming the first one broken, with paths
 * starting at the given root.
 */
export function assertWellFormedEvents(
  events: readonly MissionEvent[],
  root = "events",
): void {
  checkEvents(events, root);
}

function checkCount(count: number, max: number, path: string): void {
  if (count > max) {
    fail(
      path,
      `holds ${String(count)} entries; at most ${String(max)} allowed`,
    );
  }
}

function checkName(name: string, path: string): void {
  // The length is checked first, so that no message quotes a long name.
  if (name.length > LIMITS.maxNameLength) {
    fail(
      path,
      `is ${String(name.length)} characters long; at most ${String(LIMITS.maxNameLength)} allowed`,
    );
  }
  if (name.trim() === "") fail(path, "must be a non-empty name");
}

function checkWithin(value: number, max: number, path: string): void {
  if (!Number.isFinite(value)) fail(path, "must be a finite number");
  if (Math.abs(value) > max) {
    fail(
      path,
      `is ${String(value)}; at most ${String(max)} either way allowed`,
    );
  }
}

function checkMissionClockSeconds(value: number, path: string): void {
  checkWithin(value, LIMITS.maxMissionClockSeconds, path);
}

function checkVector(vector: Vector3, max: number, path: string): void {
  vector.forEach((component, axis) => {
    checkWithin(component, max, at(path, axis));
  });
}

/** Returns the event names that concern each vehicle. */
function checkEvents(
  events: readonly MissionEvent[],
  root: string,
): ReadonlyMap<string, ReadonlySet<string>> {
  checkCount(events.length, LIMITS.maxEvents, root);
  const namesByVehicle = new Map<string, Set<string>>();
  events.forEach((event, index) => {
    const path = at(root, index);
    checkName(event.name, `${path}.name`);
    checkMissionClockSeconds(
      event.missionClockSeconds,
      `${path}.missionClockSeconds`,
    );
    const idsPath = `${path}.vehicleIds`;
    if (event.vehicleIds.length === 0) {
      fail(idsPath, "must name at least one vehicle");
    }
    checkCount(event.vehicleIds.length, LIMITS.maxVehicleIdsPerEvent, idsPath);
    // A set, not indexOf, so the check stays linear in the number of ids.
    const seen = new Set<string>();
    event.vehicleIds.forEach((vehicleId, vehicleIndex) => {
      const vehiclePath = at(idsPath, vehicleIndex);
      checkName(vehicleId, vehiclePath);
      if (seen.has(vehicleId)) {
        fail(vehiclePath, `names vehicle "${vehicleId}" twice`);
      }
      seen.add(vehicleId);
      const names = namesByVehicle.get(vehicleId) ?? new Set();
      if (names.has(event.name)) {
        fail(
          path,
          `vehicle "${vehicleId}" already has an event named "${event.name}"`,
        );
      }
      namesByVehicle.set(vehicleId, names.add(event.name));
    });
  });
  return namesByVehicle;
}

function checkTrajectory(
  trajectory: Trajectory,
  path: string,
  points: { remaining: number },
): void {
  checkName(trajectory.vehicleId, `${path}.vehicleId`);
  const phasesPath = `${path}.phases`;
  if (trajectory.phases.length === 0) {
    fail(phasesPath, "must hold at least one phase");
  }
  checkCount(
    trajectory.phases.length,
    LIMITS.maxPhasesPerTrajectory,
    phasesPath,
  );
  let previousEnd: TrajectoryPoint | undefined;
  trajectory.phases.forEach((phase, index) => {
    const phasePath = at(phasesPath, index);
    points.remaining -= phase.points.length;
    if (points.remaining < 0) {
      fail(
        `${phasePath}.points`,
        `brings the mission past ${String(LIMITS.maxPoints)} points, the most allowed`,
      );
    }
    checkPhase(phase, phasePath);
    const start = phase.points[0];
    if (
      previousEnd !== undefined &&
      start?.missionClockSeconds !== previousEnd.missionClockSeconds
    ) {
      fail(
        `${phasePath}.points[0]`,
        `begins at ${seconds(start?.missionClockSeconds ?? Number.NaN)}, but the phase before it ends at ${seconds(previousEnd.missionClockSeconds)}`,
      );
    }
    previousEnd = phase.points.at(-1);
  });
  if (trajectory.end?.kind === "droneship") {
    const { uncertaintyRadiusM, basis } = trajectory.end;
    if (uncertaintyRadiusM !== undefined) {
      const radiusPath = `${path}.end.uncertaintyRadiusM`;
      checkWithin(uncertaintyRadiusM, HALF_WAY_ROUND_M, radiusPath);
      if (uncertaintyRadiusM <= 0) fail(radiusPath, "must be above 0");
    }
    checkName(basis, `${path}.end.basis`);
  }
}

/** Half the way round the Earth, the furthest a droneship can be from its typical position. */
const HALF_WAY_ROUND_M = 20_037_509;

function checkPhase(phase: Phase, path: string): void {
  checkName(phase.name, `${path}.name`);
  for (const key of ["startEvent", "endEvent"] as const) {
    const eventName = phase[key];
    if (eventName !== undefined) checkName(eventName, `${path}.${key}`);
  }
  if (phase.points.length < 2) {
    fail(`${path}.points`, "must hold at least two points");
  }
  phase.points.forEach((point, index) => {
    const pointPath = at(`${path}.points`, index);
    checkMissionClockSeconds(
      point.missionClockSeconds,
      `${pointPath}.missionClockSeconds`,
    );
    checkVector(
      point.positionM,
      LIMITS.maxPositionComponentM,
      `${pointPath}.positionM`,
    );
    checkVector(
      point.velocityMPerS,
      LIMITS.maxVelocityComponentMPerS,
      `${pointPath}.velocityMPerS`,
    );
    if (
      point.label.kind === "Tracked" &&
      point.label.asFlownSource !== undefined
    ) {
      checkName(point.label.asFlownSource, `${pointPath}.label.asFlownSource`);
    } else if (point.label.kind === "Tracked") {
      const { lastMeasurementMs } = point.label;
      if (
        !Number.isInteger(lastMeasurementMs) ||
        Math.abs(lastMeasurementMs) > MAX_DATE_MS
      ) {
        fail(
          `${pointPath}.label.lastMeasurementMs`,
          `must be a whole number of milliseconds within ${String(MAX_DATE_MS)} of the Unix epoch, got ${String(lastMeasurementMs)}`,
        );
      }
    }
    const previous = phase.points[index - 1];
    if (
      previous !== undefined &&
      point.missionClockSeconds <= previous.missionClockSeconds
    ) {
      fail(
        pointPath,
        `is at ${seconds(point.missionClockSeconds)}, not after the point before it at ${seconds(previous.missionClockSeconds)}`,
      );
    }
    if (previous !== undefined) {
      // Judged in whole milliseconds, as the file writes times, so that the
      // writer can write every phase this accepts.
      const spacingMs =
        wholeMilliseconds(point.missionClockSeconds) -
        wholeMilliseconds(previous.missionClockSeconds);
      if (spacingMs < wholeMilliseconds(LIMITS.minPointSpacingSeconds)) {
        fail(
          pointPath,
          `is ${seconds(point.missionClockSeconds - previous.missionClockSeconds)} after the point before it, ${seconds(spacingMs / 1000)} with times rounded to the millisecond; at least ${seconds(LIMITS.minPointSpacingSeconds)} needed`,
        );
      }
    }
  });
}

function checkEventReferences(
  trajectory: Trajectory,
  eventNames: ReadonlySet<string>,
  path: string,
): void {
  trajectory.phases.forEach((phase, index) => {
    for (const key of ["startEvent", "endEvent"] as const) {
      const eventName = phase[key];
      if (eventName !== undefined && !eventNames.has(eventName)) {
        fail(
          `${at(`${path}.phases`, index)}.${key}`,
          `no event named "${eventName}" concerns vehicle "${trajectory.vehicleId}"`,
        );
      }
    }
  });
}
