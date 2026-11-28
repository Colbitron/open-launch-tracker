import { at, parseJson, readUtcDateTimeMs } from "../file-json";
import type { ReferenceFrame } from "../geometry/frames";
import type { Vector3 } from "../geometry/vector";
import type {
  BodyPath,
  BodyPoint,
  MissionBodies,
  MissionEvent,
  MissionTrajectories,
  Phase,
  PositionLabel,
  Trajectory,
  TrajectoryEnd,
  TrajectoryPoint,
} from "../trajectory/trajectory";
import { BODY_IDS } from "../trajectory/trajectory";
import { LIMITS } from "../trajectory/limits";
import { checkMission } from "../trajectory/well-formed";
import {
  POINT_COLUMNS,
  TRAJECTORY_FILE_FORMAT,
  TRAJECTORY_FILE_VERSION,
} from "./format";
import {
  describeValue,
  fail,
  readArray,
  readBoolean,
  readFiniteNumber,
  readNumberWithin,
  readObject,
  readOneOf,
  readString,
} from "./read-json";

const FRAMES: readonly ReferenceFrame[] = [
  "earth-fixed",
  "earth-centered-inertial",
];

function readLabel(value: unknown, path: string): PositionLabel {
  const json = readObject(
    value,
    path,
    ["kind", "approximate"],
    ["lastMeasurement", "asFlownSource"],
  );
  const kind = readOneOf(json.kind, `${path}.kind`, ["Predicted", "Tracked"]);
  const approximate = readBoolean(json.approximate, `${path}.approximate`);
  if (kind === "Predicted") {
    if ("lastMeasurement" in json) {
      fail(path, 'a Predicted label has no "lastMeasurement"');
    }
    if ("asFlownSource" in json) {
      fail(path, 'a Predicted label has no "asFlownSource"');
    }
    return { kind, approximate };
  }
  if ("asFlownSource" in json) {
    if ("lastMeasurement" in json) {
      fail(
        path,
        'a Tracked label has "lastMeasurement" or "asFlownSource", not both',
      );
    }
    // Whether it is a name is the model's rule (`checkMission`).
    return {
      kind,
      approximate,
      asFlownSource: readString(json.asFlownSource, `${path}.asFlownSource`),
    };
  }
  if (!("lastMeasurement" in json)) {
    fail(path, 'a Tracked label needs "lastMeasurement" or "asFlownSource"');
  }
  return {
    kind,
    approximate,
    lastMeasurementMs: readUtcDateTimeMs(
      json.lastMeasurement,
      `${path}.lastMeasurement`,
    ),
  };
}

function readEvent(value: unknown, path: string): MissionEvent {
  const json = readObject(value, path, [
    "name",
    "missionClockSeconds",
    "vehicleIds",
  ]);
  return {
    name: readString(json.name, `${path}.name`),
    missionClockSeconds: readNumberWithin(
      json.missionClockSeconds,
      `${path}.missionClockSeconds`,
      LIMITS.maxMissionClockSeconds,
    ),
    vehicleIds: readArray(json.vehicleIds, `${path}.vehicleIds`).map(
      (vehicleId, index) =>
        readString(vehicleId, at(`${path}.vehicleIds`, index)),
    ),
  };
}

function readPoint(
  value: unknown,
  path: string,
  labels: readonly PositionLabel[],
): TrajectoryPoint {
  const columns = readArray(value, path);
  if (columns.length !== POINT_COLUMNS.length) {
    fail(
      path,
      `expected ${String(POINT_COLUMNS.length)} numbers (${POINT_COLUMNS.join(", ")}), got ${String(columns.length)}`,
    );
  }
  const column = (index: number, max: number): number =>
    readNumberWithin(columns[index], at(path, index), max);
  const time = (index: number) => column(index, LIMITS.maxMissionClockSeconds);
  const position = (index: number) =>
    column(index, LIMITS.maxPositionComponentM);
  const velocity = (index: number) =>
    column(index, LIMITS.maxVelocityComponentMPerS);
  const labelIndex = readFiniteNumber(columns[7], at(path, 7));
  const label = Number.isInteger(labelIndex) ? labels[labelIndex] : undefined;
  if (label === undefined) {
    fail(
      at(path, 7),
      `expected the index of one of the ${String(labels.length)} labels, got ${String(labelIndex)}`,
    );
  }
  return {
    missionClockSeconds: time(0),
    positionM: [position(1), position(2), position(3)],
    velocityMPerS: [velocity(4), velocity(5), velocity(6)],
    label,
  };
}

function readPhase(
  value: unknown,
  path: string,
  labels: readonly PositionLabel[],
): Phase {
  const json = readObject(
    value,
    path,
    ["name", "frame", "points"],
    ["startEvent", "endEvent"],
  );
  const points = readArray(json.points, `${path}.points`).map((point, index) =>
    readPoint(point, at(`${path}.points`, index), labels),
  );
  return {
    name: readString(json.name, `${path}.name`),
    frame: readOneOf(json.frame, `${path}.frame`, FRAMES),
    ...(json.startEvent === undefined
      ? {}
      : { startEvent: readString(json.startEvent, `${path}.startEvent`) }),
    ...(json.endEvent === undefined
      ? {}
      : { endEvent: readString(json.endEvent, `${path}.endEvent`) }),
    points,
  };
}

/**
 * A trajectory's end. A kind this reader does not know is read as `other`,
 * a trajectory that does not end at rest, with nothing else of it kept.
 */
function readEnd(value: unknown, path: string): TrajectoryEnd {
  const { kind } = readObject(value, path, ["kind"]);
  const known = readString(kind, `${path}.kind`);
  if (known === "fixed-site") return { kind: "fixed-site" };
  if (known !== "droneship") return { kind: "other" };
  const json = readObject(
    value,
    path,
    ["kind", "basis"],
    ["uncertaintyRadiusM"],
  );
  return {
    kind: "droneship",
    ...(json.uncertaintyRadiusM === undefined
      ? {}
      : {
          uncertaintyRadiusM: readFiniteNumber(
            json.uncertaintyRadiusM,
            `${path}.uncertaintyRadiusM`,
          ),
        }),
    basis: readString(json.basis, `${path}.basis`),
  };
}

function readTrajectory(
  value: unknown,
  path: string,
  labels: readonly PositionLabel[],
): Trajectory {
  const json = readObject(value, path, ["vehicleId", "phases"], ["end"]);
  return {
    vehicleId: readString(json.vehicleId, `${path}.vehicleId`),
    ...(json.end === undefined
      ? {}
      : { end: readEnd(json.end, `${path}.end`) }),
    phases: readArray(json.phases, `${path}.phases`).map((phase, index) =>
      readPhase(phase, at(`${path}.phases`, index), labels),
    ),
  };
}

function readBodyPoint(value: unknown, path: string): BodyPoint {
  const columns = readArray(value, path);
  if (columns.length !== POINT_COLUMNS.length - 1) {
    fail(
      path,
      `expected ${String(POINT_COLUMNS.length - 1)} numbers (${POINT_COLUMNS.slice(0, -1).join(", ")}), got ${String(columns.length)}`,
    );
  }
  const column = (index: number, max: number): number =>
    readNumberWithin(columns[index], at(path, index), max);
  const position = (index: number) =>
    column(index, LIMITS.maxPositionComponentM);
  const velocity = (index: number) =>
    column(index, LIMITS.maxVelocityComponentMPerS);
  return {
    missionClockSeconds: column(0, LIMITS.maxMissionClockSeconds),
    positionM: [position(1), position(2), position(3)],
    velocityMPerS: [velocity(4), velocity(5), velocity(6)],
  };
}

function readAxis(value: unknown, path: string): Vector3 {
  const items = readArray(value, path);
  if (items.length !== 3) fail(path, "expected three numbers");
  return [
    readNumberWithin(items[0], at(path, 0), 1),
    readNumberWithin(items[1], at(path, 1), 1),
    readNumberWithin(items[2], at(path, 2), 1),
  ];
}

/**
 * The bodies a file places: each one this reader knows, with the axes that
 * turn their orientations. A body it does not know is left out, since the
 * set is open (`BODY_IDS`); the rules are the model's (`checkMission`).
 */
function readBodies(value: unknown, path: string): MissionBodies {
  const json = readObject(value, path, ["inertialAxesInIcrf", "paths"]);
  const axesPath = `${path}.inertialAxesInIcrf`;
  const axes = readArray(json.inertialAxesInIcrf, axesPath);
  if (axes.length !== 3) fail(axesPath, "expected three axes");
  const pathsPath = `${path}.paths`;
  const paths = readArray(json.paths, pathsPath);
  if (paths.length > LIMITS.maxTrajectories) {
    fail(
      pathsPath,
      `holds ${String(paths.length)} entries; at most ${String(LIMITS.maxTrajectories)} allowed`,
    );
  }
  return {
    inertialAxesInIcrf: [
      readAxis(axes[0], at(axesPath, 0)),
      readAxis(axes[1], at(axesPath, 1)),
      readAxis(axes[2], at(axesPath, 2)),
    ],
    paths: paths.flatMap((item, index): BodyPath[] => {
      const bodyPath = at(pathsPath, index);
      const body = readObject(item, bodyPath, ["bodyId", "points"]);
      const name = readString(body.bodyId, `${bodyPath}.bodyId`);
      const bodyId = BODY_IDS.find((known) => known === name);
      if (bodyId === undefined) return [];
      return [
        {
          bodyId,
          points: readArray(body.points, `${bodyPath}.points`).map(
            (point, pointIndex) =>
              readBodyPoint(point, at(`${bodyPath}.points`, pointIndex)),
          ),
        },
      ];
    }),
  };
}

/**
 * Reads a trajectory file from untrusted text. Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * whether in the JSON, in the file's shape, or in the model's rules and
 * limits (see `assertWellFormed`). Every path starts at `file`, such as
 * `file.trajectories[0].phases[2].points[5]`. Physical plausibility is not
 * checked.
 */
export function parseTrajectoryFile(text: string): MissionTrajectories {
  const file = readObject(
    parseJson(text),
    "file",
    ["format", "version", "pointColumns", "labels", "events", "trajectories"],
    ["bodies"],
  );
  if (file.format !== TRAJECTORY_FILE_FORMAT) {
    fail(
      "file.format",
      `expected "${TRAJECTORY_FILE_FORMAT}", got ${describeValue(file.format)}`,
    );
  }
  if (file.version !== TRAJECTORY_FILE_VERSION) {
    fail(
      "file.version",
      `this reader understands version ${String(TRAJECTORY_FILE_VERSION)} only, got ${describeValue(file.version)}`,
    );
  }
  const columns = readArray(file.pointColumns, "file.pointColumns");
  if (
    columns.length !== POINT_COLUMNS.length ||
    columns.some((column, index) => column !== POINT_COLUMNS[index])
  ) {
    fail("file.pointColumns", `expected ${JSON.stringify(POINT_COLUMNS)}`);
  }

  const labelsJson = readArray(file.labels, "file.labels");
  if (labelsJson.length > LIMITS.maxPoints) {
    fail(
      "file.labels",
      `holds ${String(labelsJson.length)} entries; at most ${String(LIMITS.maxPoints)} allowed`,
    );
  }
  const labels = labelsJson.map((label, index) =>
    readLabel(label, at("file.labels", index)),
  );
  const mission: MissionTrajectories = {
    events: readArray(file.events, "file.events").map((event, index) =>
      readEvent(event, at("file.events", index)),
    ),
    trajectories: readArray(file.trajectories, "file.trajectories").map(
      (trajectory, index) =>
        readTrajectory(trajectory, at("file.trajectories", index), labels),
    ),
    ...(file.bodies === undefined
      ? {}
      : { bodies: readBodies(file.bodies, "file.bodies") }),
  };
  checkMission(mission, "file");
  return mission;
}
