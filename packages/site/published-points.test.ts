// Guards on the published points, from the real data/: that the trajectory
// file's rounding of a time never moves a built point off its own path.
//
// The file writes times to the millisecond and positions as they are, so a
// point the builder put between two milliseconds was read back up to its
// speed times half a millisecond away: 4.8 m on Artemis I's trans-lunar
// injection burn, where position and velocity then disagreed by up to
// 4.2 m/s over a 2 s step and the thrust they imply reversed 132 times.
// The acceptance bar did not see it. The builder now puts its points on
// whole milliseconds (packages/flight-model/src/builder/flight.ts,
// `pointTimes`). Lasting tests.
//
// A built point is one labeled Predicted; Tracked points are the sources'
// own, read in at their own times.

import type {
  MissionTrajectories,
  TrajectoryPoint,
  Vector3,
} from "@open-launch-tracker/flight-model";
import { parseTrajectoryFile } from "@open-launch-tracker/flight-model";
import { beforeAll, expect, test, vi } from "vitest";
import type { PublishedArea } from "./published-files.js";
import { publishDataFolder } from "./published-files.js";

// Publishing builds every mission's trajectories, Flight 15's among them.
const PUBLISHING_TIMEOUT_MS = 60_000;

/**
 * How far the file's rounding of a time may move a built point that is not
 * on a whole millisecond: what its rounding of positions to the decimeter
 * can move any point, half a decimeter on each axis. Only a solved instant
 * is off a whole millisecond: an aimed burn's cut-off, solved for where the
 * fall comes down, and a capsule's parachute openings, solved for the
 * altitudes they open at. Each moves smoothly with what is solved, so it is
 * left where it falls. Measured on the missions of 2026-11-18, the most any
 * moves is 4.5 cm: Artemis I's drogue parachutes opening at 119 m/s,
 * 0.38 ms from a whole millisecond. A point the builder had merely left
 * between milliseconds moved up to 5.4 m.
 */
const SOLVED_INSTANT_MOVE_M = Math.sqrt(3) * 0.05;

/**
 * How much the file may change, over one step between built points, the
 * difference between the change in position and the time times the mean
 * velocity, from the builder's own points to the file's. The file's
 * rounding alone, of positions to the decimeter and velocities to the
 * millimeter per second, changes it by at most 0.23 m over the widest
 * built step, a minute of coast, and a solved instant's rounding, above,
 * adds under 0.09 m: 0.5 m leaves room over the 0.32 m that sum allows and
 * the 0.16 m measured on the missions of 2026-11-18. With points between
 * milliseconds it changed by 1.5 m on NROL-97 and by 6.4 m to 9.5 m on
 * every other mission. The difference itself is not held to a bound: on a
 * minute of coast the path's own curve makes it 270 m, which the acceptance
 * bar's checks of the builder's points judge.
 */
const STEP_DISAGREEMENT_M = 0.5;

const subtract = (a: Vector3, b: Vector3): Vector3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const size = (a: Vector3): number =>
  Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);

/** Change in position over a step, less the step's time times its mean velocity. */
function stepDisagreement(from: TrajectoryPoint, to: TrajectoryPoint): Vector3 {
  const seconds = to.missionClockSeconds - from.missionClockSeconds;
  const along = (axis: 0 | 1 | 2): number =>
    to.positionM[axis] -
    from.positionM[axis] -
    (seconds * (from.velocityMPerS[axis] + to.velocityMPerS[axis])) / 2;
  return [along(0), along(1), along(2)];
}

const built = (point: TrajectoryPoint): boolean =>
  point.label.kind === "Predicted";

let area: PublishedArea;

beforeAll(async () => {
  vi.stubEnv("SOURCE_DATE_EPOCH", "");
  vi.stubEnv("GENERATED_MISSIONS_FOLDER", "");
  try {
    area = await publishDataFolder();
  } finally {
    vi.unstubAllEnvs();
  }
}, PUBLISHING_TIMEOUT_MS);

/** Every phase of every published mission, as built and as the file holds it. */
function phases(): {
  where: string;
  builtPoints: readonly TrajectoryPoint[];
  writtenPoints: readonly TrajectoryPoint[];
}[] {
  return area.missions.flatMap(({ missionId, trajectories, files }) => {
    const written: MissionTrajectories = parseTrajectoryFile(files[0].text);
    return trajectories.trajectories.flatMap((trajectory, t) =>
      trajectory.phases.map((phase, p) => ({
        where: `${missionId} ${trajectory.vehicleId} phase ${String(p)} "${phase.name}"`,
        builtPoints: phase.points,
        writtenPoints: written.trajectories[t]?.phases[p]?.points ?? [],
      })),
    );
  });
}

test("no built point is moved by the file's rounding of its time more than a position's rounding can move it", () => {
  expect(area.missions.length).toBeGreaterThan(0);
  const moved = phases().flatMap(({ where, builtPoints }) =>
    builtPoints.filter(built).flatMap((point) => {
      const time = point.missionClockSeconds;
      const offSeconds = Math.abs(time - Math.round(time * 1000) / 1000);
      const movedM = size(point.velocityMPerS) * offSeconds;
      return movedM < SOLVED_INSTANT_MOVE_M
        ? []
        : [`${where} at ${String(time)} s: moved ${movedM.toFixed(3)} m`];
    }),
  );
  expect(moved).toEqual([]);
});

test("the file's rounding keeps each built step's change in position with its mean velocity", () => {
  const disagreeing = phases().flatMap(
    ({ where, builtPoints, writtenPoints }) => {
      expect(writtenPoints.length, where).toBe(builtPoints.length);
      return builtPoints.slice(1).flatMap((to, index) => {
        const from = builtPoints[index];
        const writtenFrom = writtenPoints[index];
        const writtenTo = writtenPoints[index + 1];
        if (
          from === undefined ||
          writtenFrom === undefined ||
          writtenTo === undefined ||
          !built(from) ||
          !built(to)
        ) {
          return [];
        }
        const changedM = size(
          subtract(
            stepDisagreement(writtenFrom, writtenTo),
            stepDisagreement(from, to),
          ),
        );
        return changedM <= STEP_DISAGREEMENT_M
          ? []
          : [
              `${where} from ${String(writtenFrom.missionClockSeconds)} s: changed by ${changedM.toFixed(3)} m`,
            ];
      });
    },
  );
  expect(disagreeing).toEqual([]);
});
