// A body's positions from NASA/JPL Horizons, for the view centered on it:
// the Moon's, for Artemis I and II (docs/spec/3d-view.md, "View centers").
// The data folder keeps them in `data/body-positions/<mission id>.json`,
// which a script writes from a Horizons table saved by hand
// (packages/flight-model/README.md, "The Moon's positions"). Like a
// followed payload's Tracked positions they are geocentric states in the
// ICRF, kept as Horizons gave them, with Earth's orientation at the
// mission's T-zero that turns them into this library's inertial frame: the
// same axes as the mission's Orion, so that the two agree.

import type { Vector3 } from "../geometry/vector";
import { BODY_IDS } from "../trajectory/trajectory";
import type { BodyId, BodyPath } from "../trajectory/trajectory";
import { missionClockSeconds } from "../mission-clock";
import { at } from "../plan/read-data";
import {
  describeValue,
  fail,
  readArray,
  readObject,
  readString,
} from "../trajectory-file/read-json";
import type { EarthOrientation } from "./icrf";
import { inertialFromIcrf } from "./icrf";
import type { HorizonsState, HorizonsVectorTable } from "./parse-vectors";
import { HorizonsResponseError } from "./parse-vectors";
import {
  MISSION_ID,
  readOrientation,
  readState,
  TRACKED_STATE_COLUMNS,
} from "./tracked-positions";

/** Each body's Horizons id: the Moon is 301. */
export const HORIZONS_BODY_IDS: Readonly<Record<BodyId, string>> = {
  moon: "301",
};

/** A body's positions over a mission, as the data folder keeps them. */
export interface BodyPositions {
  /** The mission's identity, which the data file is named after. */
  readonly missionId: string;
  readonly bodyId: BodyId;
  /** Earth's orientation at T-zero, which turns the states into the inertial frame. */
  readonly orientationAtTZero: EarthOrientation;
  /**
   * Horizons' geocentric states of the body in the ICRF, as it gave them,
   * in meters and meters per second, in strictly increasing time.
   */
  readonly states: readonly HorizonsState[];
}

/**
 * A body's positions from a Horizons table of it: every state, as given.
 * The table must be of the body (`HORIZONS_BODY_IDS`), measured from
 * Earth's center, and the orientation taken at T-zero; otherwise a
 * `HorizonsResponseError` or a `RangeError` is thrown. No state is left
 * out: the Moon's 6-hour states are already as few as the site's
 * interpolation needs (the package README, "The Moon's positions").
 */
export function bodyPositionsFromTable(
  table: HorizonsVectorTable,
  {
    missionId,
    bodyId,
    orientationAtTZero,
    tZeroMs,
  }: {
    readonly missionId: string;
    readonly bodyId: BodyId;
    readonly orientationAtTZero: EarthOrientation;
    readonly tZeroMs: number;
  },
): BodyPositions {
  if (table.targetId !== HORIZONS_BODY_IDS[bodyId]) {
    throw new HorizonsResponseError(
      `The table is of target ${table.targetId}, not ${HORIZONS_BODY_IDS[bodyId]}, the ${bodyId}.`,
    );
  }
  if (table.center.kind !== "body center") {
    throw new HorizonsResponseError(
      "The table must be measured from Earth's center.",
    );
  }
  if (orientationAtTZero.instantMs !== tZeroMs) {
    throw new RangeError(
      "Earth's orientation must be taken at T-zero, the instant the inertial frame's axes are Earth's.",
    );
  }
  if (table.states.length < 2) {
    throw new HorizonsResponseError("The table must hold at least two states.");
  }
  return { missionId, bodyId, orientationAtTZero, states: table.states };
}

/**
 * A body's path, as a trajectory file holds it: its states turned into the
 * inertial frame of the mission's T-zero by Earth's orientation then, on the
 * mission clock.
 */
export function bodyPathOf(positions: BodyPositions): BodyPath {
  const { orientationAtTZero } = positions;
  return {
    bodyId: positions.bodyId,
    points: positions.states.map((state) => ({
      missionClockSeconds: missionClockSeconds({
        instantMs: state.instantMs,
        tZeroMs: orientationAtTZero.instantMs,
      }),
      ...inertialFromIcrf(state, orientationAtTZero),
    })),
  };
}

/** The inertial frame's axes in the ICRF, as a trajectory file holds them. */
export function inertialAxesInIcrf(
  orientation: EarthOrientation,
): readonly [Vector3, Vector3, Vector3] {
  return [orientation.xAxis, orientation.yAxis, orientation.zAxis];
}

const ROOT = "bodyPositions";

/**
 * Reads a data file of a body's positions (`data/body-positions/<mission
 * id>.json`, parsed). Throws a `MalformedTrajectoriesError` naming the
 * first problem and where it is, with paths starting `bodyPositions`: a key
 * missing, a body it does not know, an instant that is not a real UTC
 * date-time, axes that are not unit vectors at right angles in a
 * right-handed order, a state of the wrong length or beyond the model's
 * limits, fewer than two states, or states not in strictly increasing
 * time. Keys this reader does not need, such as `about`, the source and
 * the prose, are ignored.
 */
export function readBodyPositions(json: unknown): BodyPositions {
  const file = readObject(json, ROOT, [
    "missionId",
    "bodyId",
    "earthOrientationAtTZero",
    "ephemeris",
  ]);
  const missionId = readString(file.missionId, `${ROOT}.missionId`);
  if (!MISSION_ID.test(missionId)) {
    fail(
      `${ROOT}.missionId`,
      `expected a mission's identity, lowercase letters and digits joined by single hyphens, got ${describeValue(missionId)}`,
    );
  }
  const name = readString(file.bodyId, `${ROOT}.bodyId`);
  const bodyId = BODY_IDS.find((known) => known === name);
  if (bodyId === undefined) {
    fail(
      `${ROOT}.bodyId`,
      `expected one of ${BODY_IDS.join(", ")}, got ${describeValue(name)}`,
    );
  }
  const orientationPath = `${ROOT}.earthOrientationAtTZero`;
  const orientation = readObject(
    file.earthOrientationAtTZero,
    orientationPath,
    ["utc", "xAxis", "yAxis", "zAxis"],
  );
  const ephemeris = readObject(file.ephemeris, `${ROOT}.ephemeris`, [
    "stateColumns",
    "states",
  ]);
  const columnsPath = `${ROOT}.ephemeris.stateColumns`;
  const columns = readArray(ephemeris.stateColumns, columnsPath);
  if (
    columns.length !== TRACKED_STATE_COLUMNS.length ||
    columns.some((column, index) => column !== TRACKED_STATE_COLUMNS[index])
  ) {
    fail(columnsPath, `must be ${JSON.stringify(TRACKED_STATE_COLUMNS)}`);
  }
  const statesPath = `${ROOT}.ephemeris.states`;
  const states = readArray(ephemeris.states, statesPath).map((value, index) =>
    readState(value, at(statesPath, index)),
  );
  if (states.length < 2) fail(statesPath, "must hold at least two states");
  states.forEach((state, index) => {
    const before = states[index - 1];
    if (before !== undefined && !(state.instantMs > before.instantMs)) {
      fail(at(statesPath, index), "is not later than the state before it");
    }
  });
  return {
    missionId,
    bodyId,
    orientationAtTZero: readOrientation(orientation, orientationPath),
    states,
  };
}
