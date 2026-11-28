import { rounded } from "../file-json";
import type {
  BodyPoint,
  MissionTrajectories,
  Phase,
  PositionLabel,
  Trajectory,
  TrajectoryPoint,
} from "../trajectory/trajectory";
import { assertWellFormed } from "../trajectory/well-formed";
import { parseTrajectoryFile } from "./parse";
import type {
  BodyPointJson,
  LabelJson,
  PhaseJson,
  PointJson,
  TrajectoryEndJson,
  TrajectoryFileJson,
} from "./format";
import {
  DECIMAL_PLACES,
  POINT_COLUMNS,
  TRAJECTORY_FILE_FORMAT,
  TRAJECTORY_FILE_VERSION,
} from "./format";

function labelJson(label: PositionLabel): LabelJson {
  if (label.kind === "Predicted") {
    return { kind: label.kind, approximate: label.approximate };
  }
  return label.asFlownSource !== undefined
    ? {
        kind: label.kind,
        approximate: label.approximate,
        asFlownSource: label.asFlownSource,
      }
    : {
        kind: label.kind,
        approximate: label.approximate,
        lastMeasurement: new Date(label.lastMeasurementMs).toISOString(),
      };
}

/** Collects each distinct label once, in order of first use. */
function labelTable(mission: MissionTrajectories): {
  labels: readonly LabelJson[];
  indexOf: (label: PositionLabel) => number;
} {
  const labels: LabelJson[] = [];
  const indexByKey = new Map<string, number>();
  const indexOf = (label: PositionLabel): number => {
    const json = labelJson(label);
    const key = JSON.stringify(json);
    const known = indexByKey.get(key);
    if (known !== undefined) return known;
    indexByKey.set(key, labels.length);
    labels.push(json);
    return labels.length - 1;
  };
  for (const trajectory of mission.trajectories) {
    for (const phase of trajectory.phases) {
      for (const point of phase.points) indexOf(point.label);
    }
  }
  return { labels, indexOf };
}

/**
 * A point as a trajectory file holds it: its time, position and velocity
 * rounded as `DECIMAL_PLACES` states. A reader of the file gets these very
 * numbers back.
 */
export function pointAsWritten(point: TrajectoryPoint): TrajectoryPoint {
  const { positionM: p, velocityMPerS: v } = point;
  const position = DECIMAL_PLACES.positionM;
  const velocity = DECIMAL_PLACES.velocityMPerS;
  return {
    missionClockSeconds: rounded(
      point.missionClockSeconds,
      DECIMAL_PLACES.missionClockSeconds,
    ),
    positionM: [
      rounded(p[0], position),
      rounded(p[1], position),
      rounded(p[2], position),
    ],
    velocityMPerS: [
      rounded(v[0], velocity),
      rounded(v[1], velocity),
      rounded(v[2], velocity),
    ],
    label: point.label,
  };
}

function pointJson(point: TrajectoryPoint, labelIndex: number): PointJson {
  const {
    missionClockSeconds,
    positionM: p,
    velocityMPerS: v,
  } = pointAsWritten(point);
  return [missionClockSeconds, p[0], p[1], p[2], v[0], v[1], v[2], labelIndex];
}

function bodyPointJson(point: BodyPoint): BodyPointJson {
  const {
    missionClockSeconds,
    positionM: p,
    velocityMPerS: v,
  } = pointAsWritten({
    ...point,
    label: { kind: "Predicted", approximate: false },
  });
  return [missionClockSeconds, p[0], p[1], p[2], v[0], v[1], v[2]];
}

function phaseJson(
  phase: Phase,
  indexOf: (label: PositionLabel) => number,
): PhaseJson {
  return {
    name: phase.name,
    frame: phase.frame,
    ...(phase.startEvent === undefined ? {} : { startEvent: phase.startEvent }),
    ...(phase.endEvent === undefined ? {} : { endEvent: phase.endEvent }),
    points: phase.points.map((point) => pointJson(point, indexOf(point.label))),
  };
}

/**
 * A trajectory's `end`, where it has one that a file can carry: a kind a
 * reader did not know (`other`) is not written back, since what it was is
 * not kept.
 */
function endJson(trajectory: Trajectory): { end?: TrajectoryEndJson } {
  const { end } = trajectory;
  if (end === undefined || end.kind === "other") return {};
  if (end.kind === "fixed-site") return { end: { kind: "fixed-site" } };
  return {
    end: {
      kind: "droneship",
      ...(end.uncertaintyRadiusM === undefined
        ? {}
        : {
            uncertaintyRadiusM: rounded(
              end.uncertaintyRadiusM,
              DECIMAL_PLACES.positionM,
            ),
          }),
      basis: end.basis,
    },
  };
}

/**
 * Writes one mission's trajectories and events as a version-1 trajectory
 * file: compact JSON with numbers rounded as `DECIMAL_PLACES` states.
 *
 * Throws a `MalformedTrajectoriesError` rather than write a file no reader
 * would accept: for trajectories that break the model's rules, such as two
 * points that round to the same millisecond, and, as a backstop, for any
 * that rounding would break. The second check reads the finished file back.
 */
export function serializeTrajectoryFile(mission: MissionTrajectories): string {
  assertWellFormed(mission);
  const { labels, indexOf } = labelTable(mission);
  const file: TrajectoryFileJson = {
    format: TRAJECTORY_FILE_FORMAT,
    version: TRAJECTORY_FILE_VERSION,
    pointColumns: POINT_COLUMNS,
    labels,
    events: mission.events.map((event) => ({
      name: event.name,
      missionClockSeconds: rounded(
        event.missionClockSeconds,
        DECIMAL_PLACES.missionClockSeconds,
      ),
      vehicleIds: event.vehicleIds,
    })),
    trajectories: mission.trajectories.map((trajectory) => ({
      vehicleId: trajectory.vehicleId,
      ...endJson(trajectory),
      phases: trajectory.phases.map((phase) => phaseJson(phase, indexOf)),
    })),
    ...(mission.bodies === undefined
      ? {}
      : {
          bodies: {
            inertialAxesInIcrf: [
              [...mission.bodies.inertialAxesInIcrf[0]],
              [...mission.bodies.inertialAxesInIcrf[1]],
              [...mission.bodies.inertialAxesInIcrf[2]],
            ],
            paths: mission.bodies.paths.map(({ bodyId, points }) => ({
              bodyId,
              points: points.map(bodyPointJson),
            })),
          },
        }),
  };
  const text = JSON.stringify(file);
  parseTrajectoryFile(text);
  return text;
}
