// The Falcon 9 models' orientation over Starlink Group 10-42, as the build
// publishes it: the booster turns tail first at stage separation, pitching
// up through the vertical, and stays tail first over its whole coast; the second
// stage coasts along its velocity; and neither ever snaps. The small
// flights of src/lib/3d-view/test-flights.ts cannot show a real Falcon 9
// profile, with its entry and landing burns.
//
// It reads the published mission data, as vehicle-models-flight-15.test.ts
// does, and nothing from outside the repository.
import {
  parseTrajectoryFile,
  readEventCatalog,
} from "@open-launch-tracker/flight-model";
import type { Vector3 } from "@open-launch-tracker/flight-model";
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { publishDataFolder } from "./published-files.js";
import {
  PARTING_EVENTS,
  VEHICLE_MODELS,
  vehicleModelsOf,
} from "./src/lib/3d-view/vehicle-model-catalog.js";
import {
  TAIL_FIRST_TURN_SECONDS,
  TURN_TO_BURN_SECONDS,
  upAt,
  vehicleOrientationAt,
} from "./src/lib/3d-view/vehicle-orientation.js";
import type { OrientationRule } from "./src/lib/3d-view/vehicle-orientation.js";
import {
  planVehiclePositions,
  vehiclePositionAt,
} from "./src/lib/mission/vehicle-position.js";

const STEP_SECONDS = 0.05;
/** The most a nose or a side may turn in a step: 400° a second. */
const MOST_DEGREES_A_STEP = 20;

const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const degreesBetween = (a: Vector3, b: Vector3) =>
  (Math.acos(Math.min(Math.max(dot(a, b), -1), 1)) * 180) / Math.PI;

test("over Starlink Group 10-42, the Falcon 9 booster flies tail first from separation to its landing burn, the second stage coasts along its velocity, and neither snaps", async () => {
  vi.stubEnv("SOURCE_DATE_EPOCH", "");
  vi.stubEnv("GENERATED_MISSIONS_FOLDER", "");
  const area = await publishDataFolder().finally(() => {
    vi.unstubAllEnvs();
  });
  const file = [...area.files].find(([path]) =>
    path.startsWith("missions/sl-10-42/trajectories-"),
  );
  if (file === undefined) throw new Error("SL 10-42 has no trajectory file.");
  const { trajectories } = parseTrajectoryFile(file[1]);
  const specs = {
    booster: VEHICLE_MODELS["falcon-9-booster"],
    "upper-stage": VEHICLE_MODELS["falcon-9-second-stage"],
  };
  for (const [vehicleId, spec] of Object.entries(specs)) {
    const trajectory = trajectories.find((one) => one.vehicleId === vehicleId);
    if (trajectory === undefined) throw new Error(`No ${vehicleId}.`);
    const positions = planVehiclePositions(trajectory);
    const { startMissionClockSeconds: start, endMissionClockSeconds: end } =
      positions.span;
    const at = (seconds: number) =>
      vehicleOrientationAt(
        positions,
        spec.orientation,
        seconds,
        spec.boosterUnpowered,
      );
    // Where each rule's stretch starts and ends.
    const steps = Math.floor((end - start) / STEP_SECONDS);
    const rules: (OrientationRule | undefined)[] = [];
    for (let step = 0; step <= steps; step += 1) {
      rules.push(at(start + step * STEP_SECONDS)?.rule);
    }
    // The first and last step of the stretch each step is in.
    const firstOf: number[] = [];
    rules.forEach((rule, step) => {
      firstOf.push(
        step > 0 && rules[step - 1] === rule ? (firstOf[step - 1] ?? 0) : step,
      );
    });
    const lastOf: number[] = new Array<number>(rules.length).fill(steps);
    for (let step = steps - 1; step >= 0; step -= 1) {
      lastOf[step] =
        rules[step + 1] === rules[step] ? (lastOf[step + 1] ?? steps) : step;
    }
    let largest = { degrees: 0, seconds: start };
    let checked = 0;
    let highestAtSeparation = -1;
    let before = at(start);
    for (let step = 1; step <= steps; step += 1) {
      const seconds = start + step * STEP_SECONDS;
      const now = at(seconds);
      if (before !== undefined && now !== undefined) {
        const degrees = Math.max(
          degreesBetween(before.nose, now.nose),
          degreesBetween(before.windward, now.windward),
        );
        if (degrees > largest.degrees) largest = { degrees, seconds };
      }
      before = now;
      const rule = rules[step];
      if (now === undefined || rule === "thrust" || rule === "upright") {
        continue;
      }
      const first = firstOf[step] ?? step;
      const last = lastOf[step] ?? step;
      const since = (step - first) * STEP_SECONDS;
      const left = (last - step) * STEP_SECONDS;
      if (spec.orientation === "booster" && first * STEP_SECONDS < 160) {
        highestAtSeparation = Math.max(
          highestAtSeparation,
          dot(now.nose, upAt(now.positionM)),
        );
      }
      const position = vehiclePositionAt(positions, seconds);
      if (
        since < TAIL_FIRST_TURN_SECONDS ||
        left < TURN_TO_BURN_SECONDS ||
        position.state !== "flying" ||
        position.sample.groundRelativeSpeedMPerS < 40
      ) {
        continue;
      }
      const velocity = position.sample.earthFixed.velocityMPerS;
      const along = dot(now.nose, velocity) / Math.hypot(...velocity);
      // Tail first: the nose against the velocity. Coasting: along it.
      expect(
        spec.orientation === "booster" ? -along : along,
        `${vehicleId} at T+${seconds.toFixed(2)} s`,
      ).toBeGreaterThan(0.999);
      checked += 1;
    }
    expect(
      largest.degrees,
      `${vehicleId}: turned ${largest.degrees.toFixed(1)}° in the ${String(STEP_SECONDS)} s to T+${largest.seconds.toFixed(2)} s`,
    ).toBeLessThan(MOST_DEGREES_A_STEP);
    // Minutes of coast checked, not a few steps.
    expect(checked * STEP_SECONDS).toBeGreaterThan(100);
    // The booster's turn at separation passes through straight up, and
    // takes TAIL_FIRST_TURN_SECONDS: still turning a second before its
    // end, tail first at it.
    if (spec.orientation === "booster") {
      expect(highestAtSeparation).toBeGreaterThan(0.99);
      const separation = trajectory.phases.find(
        (phase) => phase.name === "coast",
      )?.points[0]?.missionClockSeconds;
      if (separation === undefined) throw new Error("No coast.");
      const tailFirst = (seconds: number) => {
        const now = at(seconds);
        const position = vehiclePositionAt(positions, seconds);
        if (now === undefined || position.state !== "flying") return 0;
        const velocity = position.sample.earthFixed.velocityMPerS;
        return -dot(now.nose, velocity) / Math.hypot(...velocity);
      };
      expect(tailFirst(separation + TAIL_FIRST_TURN_SECONDS - 1)).toBeLessThan(
        0.99,
      );
      expect(tailFirst(separation + TAIL_FIRST_TURN_SECONDS)).toBeGreaterThan(
        0.999,
      );
    }
  }
}, 30_000);

test("the mission records' vehicles get their models: Starlink Group 10-42 both Falcon 9 models, NROL-97 and Roman Falcon Heavy's four, Roman its own, each fairing going at its separation", () => {
  // Read from the hand-written records, so that a vehicle renamed there
  // does not switch the models off unseen. The generated missions' names
  // (packages/flight-model/src/generating/assemble-mission-record.ts,
  // VEHICLE_NAMES) are the same, pinned by that package's own test, which
  // points here.
  const record = (id: string) =>
    JSON.parse(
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
  const modelsOf = (id: string) => {
    const { vehicles, events } = record(id);
    return vehicleModelsOf(
      vehicles,
      events.flatMap((event) =>
        event.missionClockSeconds === undefined
          ? []
          : [{ ...event, missionClockSeconds: event.missionClockSeconds }],
      ),
    );
  };
  expect(modelsOf("sl-10-42")).toEqual({
    booster: { id: "falcon-9-booster" },
    "upper-stage": {
      id: "falcon-9-second-stage",
      fairingSeparationSeconds: 179,
      carrierSeparationSeconds: 149,
    },
  });
  const falconHeavy = (fairingSeparationSeconds: number) => ({
    "side-booster-1": {
      id: "falcon-heavy-side-booster-1",
      carrierSeparationSeconds: 147,
    },
    "side-booster-2": {
      id: "falcon-heavy-side-booster-2",
      carrierSeparationSeconds: 147,
    },
    "center-core": { id: "falcon-heavy-center-core" },
    // NROL-97's has no trajectory, and is drawn on the core until this.
    "upper-stage": {
      id: "falcon-heavy-second-stage",
      fairingSeparationSeconds,
      carrierSeparationSeconds: 234,
    },
  });
  expect(modelsOf("nrol97")).toEqual(falconHeavy(257));
  // And Roman Space Telescope, a payload, its own, riding on nothing.
  expect(modelsOf("roman")).toEqual({
    ...falconHeavy(255),
    "roman-space-telescope": { id: "roman" },
  });
});

test("the events a rider parts from its carrier at are every event the event-name mapping marks as separating vehicles, and the deployments", () => {
  const catalog = readEventCatalog(
    JSON.parse(
      readFileSync(
        new URL("../../data/event-names.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  const separating = [...catalog.events.values()]
    .filter(({ separatesVehicles }) => separatesVehicles)
    .map(({ name }) => name);
  expect(
    [...PARTING_EVENTS].filter((name) => !name.startsWith("deployment")).sort(),
  ).toEqual(separating.sort());
  for (const name of PARTING_EVENTS)
    expect(catalog.events.has(name)).toBe(true);
});
