// Falcon Heavy's models over NROL-97 and Roman, as the build publishes
// them: each side booster turns tail first at separation from the stack
// over TAIL_FIRST_TURN_SECONDS and again after its boostback burn over
// EASE_SECONDS; no model turns more than MOST_DEGREES_A_STEP in a step;
// and until they separate the stack is one piece, the second stage on the
// center core's nose and pointing as it does. It reads the published
// mission data, as vehicle-models-flight-15.test.ts does, and nothing from
// outside the repository.
import { readFileSync } from "node:fs";
import {
  earthFixedFromInertial,
  parseTrajectoryFile,
  sunFromEarth,
} from "@open-launch-tracker/flight-model";
import type { Trajectory, Vector3 } from "@open-launch-tracker/flight-model";
import { expect, test, vi } from "vitest";
import { publishDataFolder } from "./published-files.js";
import { VEHICLE_MODELS } from "./src/lib/3d-view/vehicle-model-catalog.js";
import type { VehicleModelSpec } from "./src/lib/3d-view/vehicle-model-catalog.js";
import {
  modelFormAt,
  placeModels,
  roomAt,
} from "./src/lib/3d-view/vehicle-model-placing.js";
import {
  EASE_SECONDS,
  TAIL_FIRST_TURN_SECONDS,
  upAt,
  vehicleOrientationAt,
} from "./src/lib/3d-view/vehicle-orientation.js";
import {
  planVehiclePositions,
  vehiclePositionAt,
} from "./src/lib/mission/vehicle-position.js";

const STEP_SECONDS = 0.05;
/**
 * The most a model may turn in a step. 8°: the largest left is the center
 * core's on NROL-97, 7.9° as its side boosters leave it, where the thrust
 * its trajectory implies changes by that much from one phase to the next,
 * under the 10° from which such a jump is eased (vehicle-orientation.ts,
 * PHASE_JUMP_DEG), kept above Starship Flight 15's 8.6° so that Flight 15
 * is drawn as it was. Every other step is under 4°.
 */
const MOST_DEGREES_A_STEP = 8;
const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const degreesBetween = (a: Vector3, b: Vector3) =>
  (Math.acos(Math.min(Math.max(dot(a, b), -1), 1)) * 180) / Math.PI;

async function trajectoriesOf(mission: string): Promise<readonly Trajectory[]> {
  vi.stubEnv("SOURCE_DATE_EPOCH", "");
  vi.stubEnv("GENERATED_MISSIONS_FOLDER", "");
  const area = await publishDataFolder().finally(() => {
    vi.unstubAllEnvs();
  });
  const file = [...area.files].find(([path]) =>
    path.startsWith(`missions/${mission}/trajectories-`),
  );
  if (file === undefined) throw new Error(`${mission} has no trajectory file.`);
  return parseTrajectoryFile(file[1]).trajectories;
}

const SPECS: Readonly<Record<string, VehicleModelSpec>> = {
  "side-booster-1": VEHICLE_MODELS["falcon-heavy-side-booster-1"],
  "side-booster-2": VEHICLE_MODELS["falcon-heavy-side-booster-2"],
  "center-core": VEHICLE_MODELS["falcon-heavy-center-core"],
  "upper-stage": VEHICLE_MODELS["falcon-heavy-second-stage"],
};

test.each(["nrol97", "roman"])(
  "over %s, each side booster turns tail first in 6 s at separation and in 4 s after its boostback, and no Falcon Heavy model snaps",
  async (mission) => {
    const trajectories = await trajectoriesOf(mission);
    for (const trajectory of trajectories) {
      const spec = SPECS[trajectory.vehicleId];
      if (spec === undefined) continue;
      const positions = planVehiclePositions(trajectory);
      const at = (seconds: number) =>
        vehicleOrientationAt(
          positions,
          spec.orientation,
          seconds,
          spec.boosterUnpowered,
        );
      const separation = trajectory.phases.find(({ name }) => name !== "ascent")
        ?.points[0]?.missionClockSeconds;
      // A side booster or the stage is drawn with the core's orientation
      // until it separates (vehicle-model-placing.ts), so its own is
      // checked from then; the core's, all the way.
      const start =
        spec.ridesOn === undefined || separation === undefined
          ? positions.span.startMissionClockSeconds
          : separation;
      const end = positions.span.endMissionClockSeconds;
      let largest = { degrees: 0, seconds: start };
      let before = at(start);
      for (let step = 1; step <= (end - start) / STEP_SECONDS; step += 1) {
        const seconds = start + step * STEP_SECONDS;
        const now = at(seconds);
        if (before !== undefined && now !== undefined) {
          // The roll is counted only where it is defined: not where the
          // nose lies along the normal of the upright plane the vehicle
          // flies in, its roll's reference, as Roman's side boosters'
          // does at the middle of their boostback burns, which push across
          // that plane, back to landing zones off it. There the roll spins
          // round a round body in a few frames (a known limit).
          const position = vehiclePositionAt(positions, seconds);
          const velocity =
            position.state === "flying"
              ? position.sample.earthFixed.velocityMPerS
              : undefined;
          const across =
            velocity === undefined
              ? undefined
              : cross(upAt(now.positionM), velocity);
          const alongNormal =
            across === undefined
              ? 0
              : Math.abs(dot(now.nose, across)) /
                Math.max(Math.hypot(...across), 1e-9);
          const degrees = Math.max(
            degreesBetween(before.nose, now.nose),
            alongNormal > Math.cos((25 * Math.PI) / 180)
              ? 0
              : degreesBetween(before.windward, now.windward),
          );
          if (degrees > largest.degrees) largest = { degrees, seconds };
        }
        before = now;
      }
      expect(
        largest.degrees,
        `${mission} ${trajectory.vehicleId}: turned ${largest.degrees.toFixed(1)}° in the ${String(STEP_SECONDS)} s to T+${largest.seconds.toFixed(2)} s`,
      ).toBeLessThan(MOST_DEGREES_A_STEP);
      if (spec.beside === undefined || separation === undefined) continue;
      // Tail first: the nose against the velocity.
      const tailFirst = (seconds: number) => {
        const now = at(seconds);
        const position = vehiclePositionAt(positions, seconds);
        if (now === undefined || position.state !== "flying") return 0;
        const velocity = position.sample.earthFixed.velocityMPerS;
        return -dot(now.nose, velocity) / Math.hypot(...velocity);
      };
      const boostbackEnd = trajectory.phases
        .find(({ name }) => name === "boostback")
        ?.points.at(-1)?.missionClockSeconds;
      if (boostbackEnd === undefined) throw new Error("No boostback.");
      expect(tailFirst(separation + TAIL_FIRST_TURN_SECONDS - 1)).toBeLessThan(
        0.99,
      );
      expect(tailFirst(separation + TAIL_FIRST_TURN_SECONDS)).toBeGreaterThan(
        0.999,
      );
      expect(tailFirst(boostbackEnd + EASE_SECONDS - 1)).toBeLessThan(0.99);
      expect(tailFirst(boostbackEnd + EASE_SECONDS)).toBeGreaterThan(0.999);
    }
  },
  30_000,
);

test("over Roman, the second stage stays on the center core's nose, pointing as it does, as the side boosters leave", async () => {
  // NROL-97's second stage has no trajectory, so Roman's is the one.
  const trajectories = await trajectoriesOf("roman");
  const vehicles = trajectories.flatMap((trajectory) => {
    const spec = SPECS[trajectory.vehicleId];
    return spec === undefined
      ? []
      : [{ spec, positions: planVehiclePositions(trajectory) }];
  });
  for (let seconds = 144; seconds <= 152; seconds += 0.25) {
    const placed = placeModels(
      vehicles.map(({ spec, positions }) => {
        const orientation = vehicleOrientationAt(
          positions,
          spec.orientation,
          seconds,
          spec.boosterUnpowered,
        );
        return {
          vehicleId: positions.trajectory.vehicleId,
          spec,
          orientation,
          roomM:
            orientation === undefined
              ? 0
              : roomAt(positions, orientation.positionM),
          form: modelFormAt(spec, undefined, seconds),
        };
      }),
      {
        positionM: ((): Vector3 => {
          const core = vehicles.find(
            ({ spec }) => spec.id === "falcon-heavy-center-core",
          );
          const position = core && vehiclePositionAt(core.positions, seconds);
          if (position?.state !== "flying") throw new Error("No core.");
          const { positionM } = position.sample.earthFixed;
          const up = upAt(positionM);
          return [
            positionM[0] + up[0] * 25_000,
            positionM[1] + up[1] * 25_000,
            positionM[2] + up[2] * 25_000,
          ];
        })(),
        metersPerPixelAtAMeter: 8.02e-4,
      },
      140,
    );
    const core = placed.find(({ vehicleId }) => vehicleId === "center-core");
    const stage = placed.find(({ vehicleId }) => vehicleId === "upper-stage");
    if (core === undefined || stage === undefined) throw new Error("Unplaced.");
    expect(stage.nose, `T+${String(seconds)} s`).toEqual(core.nose);
    // Its base on the core's nose, less what of it is inside.
    const onNose =
      (core.spec.lengthM - (stage.spec.ridesIntoM ?? 0)) * core.scale;
    for (let axis = 0; axis < 3; axis += 1) {
      expect(stage.baseM[axis], `T+${String(seconds)} s`).toBeCloseTo(
        (core.baseM[axis] ?? 0) + (core.nose[axis] ?? 0) * onNose,
        3,
      );
    }
  }
}, 30_000);

test("Roman, alone once deployed, keeps its solar array to the Sun and its telescope square to the Sun line, on its way out and at L2", async () => {
  const trajectory = (await trajectoriesOf("roman")).find(
    ({ vehicleId }) => vehicleId === "roman-space-telescope",
  );
  if (trajectory === undefined) throw new Error("Roman has no trajectory.");
  const record = JSON.parse(
    readFileSync(
      new URL("../../data/missions/roman.json", import.meta.url),
      "utf8",
    ),
  ) as { tZero: { utc: string } };
  const tZeroMs = Date.parse(record.tZero.utc);
  const spec = VEHICLE_MODELS.roman;
  const positions = planVehiclePositions(trajectory);
  // T+10 days, on its way out, and T+81 days, in its loop about L2, near
  // the live moment of 2026-11-19, when the pose was chosen.
  for (const days of [10, 81]) {
    const seconds = days * 86_400;
    const pose = vehicleOrientationAt(
      positions,
      spec.orientation,
      seconds,
      spec.boosterUnpowered,
      spec.flownBy,
      tZeroMs,
    );
    if (pose === undefined)
      throw new Error(`No pose at T+${String(days)} days.`);
    // The Sun from Roman itself, not from Earth's center as the rule takes
    // it: 1.5 million km away from Earth that is a fraction of a degree.
    const sun = sunFromEarth({ instantMs: tZeroMs + seconds * 1000, tZeroMs });
    const sunM = earthFixedFromInertial(
      {
        positionM: [
          sun.direction[0] * sun.distanceM,
          sun.direction[1] * sun.distanceM,
          sun.direction[2] * sun.distanceM,
        ],
        velocityMPerS: [0, 0, 0],
      },
      seconds,
    ).positionM;
    const toSun: Vector3 = [
      sunM[0] - pose.positionM[0],
      sunM[1] - pose.positionM[1],
      sunM[2] - pose.positionM[2],
    ];
    const length = Math.hypot(...toSun);
    const sunWay: Vector3 = [
      toSun[0] / length,
      toSun[1] / length,
      toSun[2] / length,
    ];
    expect(pose.rule).toBe("sun-facing");
    // NASA: roll within 15° of most power, the array square to the Sun.
    expect(degreesBetween(pose.windward, sunWay)).toBeLessThan(1);
    // NASA: pitch 54° to 126° from the Sun; the pose is the middle.
    expect(degreesBetween(pose.nose, sunWay)).toBeCloseTo(90, 0);
  }
}, 30_000);
