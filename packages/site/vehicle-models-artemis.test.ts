// SLS's and Orion's models over Artemis I and II, as the build publishes
// them: the records' vehicles get their models, Orion's four by its events;
// SLS stands as at launch, the boosters beside the core stage and Orion on
// the ICPS on it, pointing as one, and nothing jumps as Orion's abort
// system goes;
// no model snaps where it is drawn; and Orion comes down heat shield first,
// then hangs upright under its parachutes. It reads the published mission
// data, as vehicle-models-flight-15.test.ts does, and nothing from outside
// the repository.
import { parseTrajectoryFile } from "@open-launch-tracker/flight-model";
import type { Trajectory, Vector3 } from "@open-launch-tracker/flight-model";
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { publishDataFolder } from "./published-files.js";
import {
  ROCKET_STACK_LENGTH_M,
  VEHICLE_MODELS,
  vehicleModelsOf,
} from "./src/lib/3d-view/vehicle-model-catalog.js";
import type {
  VehicleModelChoice,
  VehicleModelId,
} from "./src/lib/3d-view/vehicle-model-catalog.js";
import {
  modelShapeAt,
  placeModels,
  positionsToPlace,
  roomAt,
} from "./src/lib/3d-view/vehicle-model-placing.js";
import {
  EASE_SECONDS,
  upAt,
  vehicleOrientationAt,
} from "./src/lib/3d-view/vehicle-orientation.js";
import {
  planVehiclePositions,
  vehiclePositionAt,
} from "./src/lib/mission/vehicle-position.js";
import type { VehiclePositions } from "./src/lib/mission/vehicle-position.js";

const MISSIONS = ["artemis-i", "artemis-ii"] as const;
const STEP_SECONDS = 0.05;
/**
 * The most a model may turn in a step where it is drawn: 10°. The largest
 * left is the core stage's and the ICPS's as the abort system goes, 7.2°
 * on Artemis I and 9.3° on Artemis II, where the core stage's long burn at
 * steady thrust begins, a jump under the 10° from which one is eased
 * (vehicle-orientation.ts, PHASE_JUMP_DEG). At main engine cutoff, where
 * the thrust its trajectory implies gives way to its velocity, it is 6.8°
 * and 6.1°.
 */
const MOST_DEGREES_A_STEP = 10;
const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const degreesBetween = (a: Vector3, b: Vector3) =>
  (Math.acos(Math.min(Math.max(dot(a, b), -1), 1)) * 180) / Math.PI;

function record(id: string) {
  return JSON.parse(
    readFileSync(
      new URL(`../../data/missions/${id}.json`, import.meta.url),
      "utf8",
    ),
  ) as {
    vehicles: { id: string; kind: string; name: string }[];
    events: {
      name: string;
      vehicleIds: string[];
      missionClockSeconds?: number;
    }[];
  };
}
function modelsOf(id: string) {
  const { vehicles, events } = record(id);
  return vehicleModelsOf(
    vehicles,
    events.flatMap((event) =>
      event.missionClockSeconds === undefined
        ? []
        : [{ ...event, missionClockSeconds: event.missionClockSeconds }],
    ),
  );
}
const eventAt = (id: string, name: string) => {
  const seconds = record(id).events.find(
    (event) => event.name === name,
  )?.missionClockSeconds;
  if (seconds === undefined) throw new Error(`${id} has no ${name}.`);
  return seconds;
};

/** Each mission's published trajectories, published once for the file. */
const published = new Map<string, Promise<readonly Trajectory[]>>();
function trajectoriesOf(mission: string): Promise<readonly Trajectory[]> {
  let trajectories = published.get(mission);
  if (trajectories === undefined) {
    trajectories = publishTrajectories(mission);
    published.set(mission, trajectories);
  }
  return trajectories;
}
async function publishTrajectories(
  mission: string,
): Promise<readonly Trajectory[]> {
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

test("the Artemis records' vehicles get SLS's models, and Orion its four, one after another by its events", () => {
  for (const mission of MISSIONS) {
    const orion = (id: VehicleModelId, seconds: number) => ({
      id,
      fromSeconds: seconds,
      baseFromM: 0,
    });
    expect(modelsOf(mission), mission).toEqual({
      "solid-rocket-booster-1": {
        id: "sls-solid-rocket-booster-1",
        carrierSeparationSeconds: eventAt(mission, "side-booster-separation"),
      },
      "solid-rocket-booster-2": {
        id: "sls-solid-rocket-booster-2",
        carrierSeparationSeconds: eventAt(mission, "side-booster-separation"),
      },
      "core-stage": { id: "sls-core-stage" },
      "upper-stage": {
        id: "sls-icps",
        carrierSeparationSeconds: eventAt(mission, "stage-separation"),
      },
      orion: {
        id: "orion-launch",
        carrierSeparationSeconds: eventAt(mission, "deployment"),
        shapes: [
          orion(
            "orion-stowed",
            eventAt(mission, "launch-abort-system-jettison"),
          ),
          orion("orion", eventAt(mission, "solar-arrays-open")),
          {
            id: "orion-crew-module",
            fromSeconds: eventAt(mission, "service-module-jettison"),
            // The crew module's base, its heat shield, 4.46 m up Orion.
            baseFromM: 4.46,
          },
        ],
      },
    } satisfies Record<string, VehicleModelChoice>);
  }
});

/** Every SLS and Orion model as placed at a moment, from 25 km up. */
async function stackOf(mission: string) {
  const trajectories = await trajectoriesOf(mission);
  const choices = modelsOf(mission);
  const own = new Map(
    trajectories.map((trajectory) => [
      trajectory.vehicleId,
      planVehiclePositions(trajectory),
    ]),
  );
  return (seconds: number) => {
    const models = Object.entries(choices).map(([vehicleId, choice]) => {
      const first = VEHICLE_MODELS[choice.id];
      const { spec, form } = modelShapeAt(
        first,
        choice.shapes,
        choice.fairingSeparationSeconds,
        seconds,
      );
      const carrierId = Object.entries(choices).find(
        ([, other]) => other.id === first.ridesOn,
      )?.[0];
      const ownPositions = own.get(vehicleId);
      const positions = positionsToPlace(
        ownPositions,
        carrierId === undefined ? undefined : own.get(carrierId),
        choice.carrierSeparationSeconds,
        seconds,
      );
      const by =
        positions === ownPositions || carrierId === undefined
          ? spec
          : VEHICLE_MODELS[choices[carrierId]?.id ?? first.id];
      const orientation =
        positions &&
        vehicleOrientationAt(
          positions,
          by.orientation,
          seconds,
          by.boosterUnpowered,
          by.flownBy,
        );
      return {
        vehicleId,
        spec,
        form,
        orientation,
        roomM:
          positions === undefined || orientation === undefined
            ? 0
            : roomAt(positions, orientation.positionM),
      };
    });
    const core = models.find(({ vehicleId }) => vehicleId === "core-stage");
    const positionM = core?.orientation?.positionM;
    if (positionM === undefined) throw new Error("No core stage.");
    const up = upAt(positionM);
    return placeModels(
      models,
      {
        positionM: [
          positionM[0] + up[0] * 25_000,
          positionM[1] + up[1] * 25_000,
          positionM[2] + up[2] * 25_000,
        ],
        metersPerPixelAtAMeter: 8.02e-4,
      },
      140,
    );
  };
}

/** The placed model of a vehicle. */
const placedOf =
  (placed: ReturnType<Awaited<ReturnType<typeof stackOf>>>) => (id: string) => {
    const one = placed.find(({ vehicleId }) => vehicleId === id);
    if (one === undefined) throw new Error(`${id} is not placed.`);
    return one;
  };
type Placed = ReturnType<ReturnType<typeof placedOf>>;
/** A rider on its carrier's nose, pointing as it does. */
const expectOn = (rider: Placed, carrier: Placed, seconds: number) => {
  const height =
    (carrier.form.lengthM - (rider.spec.ridesIntoM ?? 0)) * carrier.scale;
  expect(rider.nose, `T+${String(seconds)} s`).toEqual(carrier.nose);
  for (let axis = 0; axis < 3; axis += 1) {
    expect(rider.baseM[axis], `T+${String(seconds)} s`).toBeCloseTo(
      (carrier.baseM[axis] ?? 0) + (carrier.nose[axis] ?? 0) * height,
      3,
    );
  }
};

test.each(MISSIONS)(
  "over %s, SLS stands as at launch, the boosters beside the core stage and Orion on the ICPS on it, 98.46 m, pointing as one, and nothing jumps as the abort system goes",
  async (mission) => {
    const stackAt = await stackOf(mission);
    const jettison = eventAt(mission, "launch-abort-system-jettison");
    let before: ReturnType<typeof stackAt> | undefined;
    for (const seconds of [
      3,
      60,
      ...Array.from({ length: 121 }, (_, step) => jettison - 1 + step * 0.05),
    ]) {
      const placed = stackAt(seconds);
      const at = placedOf(placed);
      const core = at("core-stage");
      const icps = at("upper-stage");
      const orion = at("orion");
      // Three deep, on SLS's own trajectories, where the ICPS's would point
      // it otherwise than the core stage's: each on the nose of the one
      // below, pointing as the core stage does.
      expectOn(icps, core, seconds);
      expectOn(orion, icps, seconds);
      expect(orion.nose, `T+${String(seconds)} s`).toEqual(core.nose);
      expect(orion.windward, `T+${String(seconds)} s`).toEqual(core.windward);
      // The ICPS's base 65.7 m up and Orion's 79.9 m, as they stand at
      // launch, and the whole stack the 98.46 m its scale is set for.
      const above = (model: Placed) =>
        dot(subtract(model.baseM, core.baseM), core.nose) / core.scale;
      expect(above(icps)).toBeCloseTo(65.7, 6);
      expect(above(orion)).toBeCloseTo(79.9, 6);
      if (seconds < jettison) {
        expect(above(orion) + orion.form.lengthM).toBeCloseTo(
          ROCKET_STACK_LENGTH_M.sls,
          6,
        );
        expect(ROCKET_STACK_LENGTH_M.sls).toBeCloseTo(98.46, 9);
      }
      if (seconds < eventAt(mission, "side-booster-separation")) {
        for (const id of ["solid-rocket-booster-1", "solid-rocket-booster-2"]) {
          const booster = at(id);
          expect(booster.nose).toEqual(core.nose);
          // Bases level, beside the core stage.
          expect(
            dot(subtract(booster.baseM, core.baseM), core.nose),
          ).toBeCloseTo(0, 3);
        }
      }
      // As the abort system goes and Orion's next model takes its place,
      // no model slides along its length by more than a fraction of a
      // pixel in a twentieth of a second.
      if (before !== undefined && seconds > jettison - 1) {
        for (const id of ["core-stage", "upper-stage", "orion"]) {
          const now = at(id);
          const was = placedOf(before)(id);
          expect(
            (Math.abs(now.positionFromBaseM - was.positionFromBaseM) *
              now.scale) /
              now.metersPerPixel,
            `${id} at T+${seconds.toFixed(2)} s`,
          ).toBeLessThan(0.2);
        }
      }
      before = placed;
    }
  },
  30_000,
);

const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const subtract = (a: Vector3, b: Vector3): Vector3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];

test.each(MISSIONS)(
  "over %s, no SLS model or Orion turns more than 10° in a twentieth of a second where it is drawn, and Orion comes down heat shield first, then hangs upright",
  async (mission) => {
    const trajectories = await trajectoriesOf(mission);
    const choices = modelsOf(mission);
    for (const trajectory of trajectories) {
      const choice = choices[trajectory.vehicleId];
      if (choice === undefined) continue;
      const positions = planVehiclePositions(trajectory);
      const specAt = (seconds: number) =>
        modelShapeAt(
          VEHICLE_MODELS[choice.id],
          choice.shapes,
          undefined,
          seconds,
        ).spec;
      const at = (seconds: number) => {
        const spec = specAt(seconds);
        return vehicleOrientationAt(
          positions,
          spec.orientation,
          seconds,
          spec.boosterUnpowered,
          spec.flownBy,
        );
      };
      // A rider is drawn with its carrier's orientation until it parts
      // (vehicle-model-placing.ts), so its own is checked from then.
      const { startMissionClockSeconds: start, endMissionClockSeconds: end } =
        positions.span;
      const from = Math.max(start, choice.carrierSeparationSeconds ?? start);
      // In 0.05 s steps for 20 s about each phase's start, where rules and
      // thrust change, and in steps of 0.05 s every 20 s between.
      const edges = trajectory.phases.flatMap(({ points }) => {
        const seconds = points[0]?.missionClockSeconds;
        return seconds === undefined ? [] : [seconds];
      });
      const sweeps: [number, number][] = edges.map((seconds) => [
        Math.max(from, seconds - 10),
        Math.min(end, seconds + 10),
      ]);
      for (let seconds = from; seconds < end; seconds += 20) {
        sweeps.push([seconds, Math.min(end, seconds + STEP_SECONDS)]);
      }
      for (const [sweepFrom, sweepTo] of sweeps) {
        let before = at(sweepFrom);
        for (
          let seconds = sweepFrom + STEP_SECONDS;
          seconds <= sweepTo;
          seconds += STEP_SECONDS
        ) {
          const now = at(seconds);
          if (before !== undefined && now !== undefined) {
            expect(
              degreesBetween(before.nose, now.nose),
              `${mission} ${trajectory.vehicleId} at T+${seconds.toFixed(2)} s`,
            ).toBeLessThan(MOST_DEGREES_A_STEP);
          }
          before = now;
        }
      }
      if (trajectory.vehicleId !== "orion") continue;
      // Heat shield first from entry interface, its nose against its
      // velocity, until the drogues open; upright under its parachutes.
      const entry = eventAt(mission, "entry");
      const descent = trajectory.phases.find(({ name }) => name === "descent")
        ?.points[0]?.missionClockSeconds;
      if (descent === undefined) throw new Error("No descent.");
      for (
        let seconds = entry + EASE_SECONDS;
        seconds < descent;
        seconds += 10
      ) {
        const position = vehiclePositionAt(positions, seconds);
        if (position.state !== "flying") throw new Error("Not flying.");
        const velocity = position.sample.earthFixed.velocityMPerS;
        expect(
          -dot(at(seconds)?.nose ?? [0, 0, 0], velocity) /
            Math.hypot(...velocity),
          `${mission} T+${seconds.toFixed(0)} s`,
        ).toBeGreaterThan(0.999);
        expect(specAt(seconds).id).toBe("orion-crew-module");
        // Rolled by that same velocity: its windward side in the upright
        // plane it flies in over the ground, to within 0.06°, as its roll
        // is eased between its trajectory's points. Falling nearly
        // straight down, under 20 m/s across the ground, it flies in no
        // such plane and keeps its roll (vehicle-orientation.ts,
        // RollReference).
        const across = cross(
          upAt(position.sample.earthFixed.positionM),
          velocity,
        );
        if (Math.hypot(...across) >= 20) {
          expect(
            Math.abs(
              dot(at(seconds)?.windward ?? [1, 0, 0], across) /
                Math.hypot(...across),
            ),
            `${mission} T+${seconds.toFixed(0)} s`,
          ).toBeLessThan(1e-3);
        }
      }
      for (let seconds = descent + EASE_SECONDS; seconds < end; seconds += 10) {
        const orientation = at(seconds);
        expect(
          dot(
            orientation?.nose ?? [0, 0, 0],
            upAt(orientation?.positionM ?? [1, 0, 0]),
          ),
          `${mission} T+${seconds.toFixed(0)} s`,
        ).toBeGreaterThan(0.999);
      }
    }
  },
  60_000,
);

test.each(MISSIONS)(
  "over %s, the ICPS's nose, along the thrust the curve through its positions implies, turns under a degree in a twentieth of a second through the whole of both its burns",
  async (mission) => {
    // Its thrust was once measured from its published velocities, since
    // through its positions it turned end for end 142 times in Artemis I's
    // trans-lunar injection burn: the builder's points lay between
    // milliseconds, and the file's rounding moved them off their path.
    // They are on whole milliseconds now, and this holds what let that
    // way of measuring go: under 0.3° in a step.
    const trajectory = (await trajectoriesOf(mission)).find(
      ({ vehicleId }) => vehicleId === "upper-stage",
    );
    if (trajectory === undefined) throw new Error("No upper stage.");
    const positions = planVehiclePositions(trajectory);
    const spec = VEHICLE_MODELS["sls-icps"];
    const noseAt = (seconds: number) =>
      vehicleOrientationAt(
        positions,
        spec.orientation,
        seconds,
        spec.boosterUnpowered,
        spec.flownBy,
      )?.nose;
    const burns = trajectory.phases.filter(({ name }) => name.endsWith("burn"));
    expect(burns).toHaveLength(2);
    for (const { points } of burns) {
      // Clear of the turn from its coast's direction at the burn's start.
      const from = (points[0]?.missionClockSeconds ?? 0) + EASE_SECONDS;
      const to = points.at(-1)?.missionClockSeconds ?? 0;
      let before = noseAt(from);
      for (
        let seconds = from + STEP_SECONDS;
        seconds < to;
        seconds += STEP_SECONDS
      ) {
        const now = noseAt(seconds);
        if (before === undefined || now === undefined) {
          throw new Error(`No orientation at T+${seconds.toFixed(2)} s.`);
        }
        const turned = degreesBetween(before, now);
        if (!(turned < 1)) {
          expect(turned, `T+${seconds.toFixed(2)} s`).toBeLessThan(1);
        }
        before = now;
      }
    }
  },
  60_000,
);

test("far out, Orion points along its velocity in the inertial frame, not the turning Earth's", async () => {
  const trajectories = await trajectoriesOf("artemis-i");
  const orion = trajectories.find(({ vehicleId }) => vehicleId === "orion");
  if (orion === undefined) throw new Error("No Orion.");
  const positions: VehiclePositions = planVehiclePositions(orion);
  // On its way to the Moon, 300 000 km out, where over the ground it
  // moves 22 km/s with the turning Earth and in space 1 km/s.
  const seconds = 200_000;
  const position = vehiclePositionAt(positions, seconds);
  if (position.state !== "flying") throw new Error("Not flying.");
  const { positionM, velocityMPerS } = position.sample.earthFixed;
  const turning: Vector3 = [
    -7.292115e-5 * positionM[1],
    7.292115e-5 * positionM[0],
    0,
  ];
  const inSpace: Vector3 = [
    velocityMPerS[0] + turning[0],
    velocityMPerS[1] + turning[1],
    velocityMPerS[2],
  ];
  const spec = VEHICLE_MODELS.orion;
  const nose = vehicleOrientationAt(
    positions,
    spec.orientation,
    seconds,
    spec.boosterUnpowered,
    spec.flownBy,
  )?.nose;
  expect(degreesBetween(nose ?? [0, 0, 0], inSpace)).toBeLessThan(0.01);
  expect(degreesBetween(nose ?? [0, 0, 0], velocityMPerS)).toBeGreaterThan(90);
}, 30_000);
