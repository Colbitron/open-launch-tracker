// The vehicle models' orientation over the whole of Starship Flight 15, as
// the build publishes it: neither vehicle's model ever spins about its own
// length, and the ship falls with its windward side to the air. The small
// flights of src/lib/3d-view/test-flights.ts cannot show that; the real
// one, with its burns, its turns and its 21 hours of coast, can.
//
// It reads the published mission data: the trajectory file the build
// makes from data/missions/ (`publishDataFolder`), so it follows any change
// to Flight 15's data or to the flight model. Nothing is read from outside
// the repository. It sweeps about 1.5 million steps for each rule, a few
// seconds alone, so it has 30 s, like the other heavy tests.
import { parseTrajectoryFile } from "@open-launch-tracker/flight-model";
import type { Vector3 } from "@open-launch-tracker/flight-model";
import { expect, test, vi } from "vitest";
import { publishDataFolder } from "./published-files.js";
import {
  EASE_SECONDS,
  upAt,
  vehicleOrientationAt,
} from "./src/lib/3d-view/vehicle-orientation.js";
import type {
  BoosterUnpowered,
  OrientationKind,
} from "./src/lib/3d-view/vehicle-orientation.js";
import {
  planVehiclePositions,
  vehiclePositionAt,
} from "./src/lib/mission/vehicle-position.js";

const STEP_SECONDS = 0.05;
/** The most a windward side may turn in a step: 400° a second. A snap is a third of a turn or more in one. */
const MOST_DEGREES_A_STEP = 20;

/** The fastest a ship may roll about its own length as it comes down. */
const MOST_ROLL_DEGREES_A_SECOND = 10;
/**
 * The fastest its nose may turn as it falls windward side first: its
 * heading held, it does not sweep round as its slow drift over the ground
 * turns (vehicle-orientation.ts, HEADING_FROM_VELOCITY_ABOVE_M_PER_S).
 */
const MOST_FALL_TURN_DEGREES_A_SECOND = 3;
const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const degreesBetween = (a: Vector3, b: Vector3) =>
  (Math.acos(
    Math.min(Math.max(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1), 1),
  ) *
    180) /
  Math.PI;

test("over the whole of Starship Flight 15, no model's windward side turns more than 20° in a twentieth of a second, the ship keeps its heat shield down through its deorbit burn, falls with it to the air, and neither spins nor tumbles as it comes down", async () => {
  // The data folder's own missions, at the moment the test runs.
  vi.stubEnv("SOURCE_DATE_EPOCH", "");
  vi.stubEnv("GENERATED_MISSIONS_FOLDER", "");
  const area = await publishDataFolder().finally(() => {
    vi.unstubAllEnvs();
  });
  const file = [...area.files].find(([path]) =>
    path.startsWith("missions/starship-flight-15/trajectories-"),
  );
  if (file === undefined) throw new Error("Flight 15 has no trajectory file.");
  const { trajectories } = parseTrajectoryFile(file[1]);
  const kinds: Record<string, OrientationKind> = {
    booster: "booster",
    ship: "ship",
  };
  const rules: BoosterUnpowered[] = [
    "nose-first-then-tail-first",
    "nose-first",
    "tail-first",
  ];
  expect(trajectories.map(({ vehicleId }) => vehicleId).sort()).toEqual([
    "booster",
    "ship",
  ]);
  for (const trajectory of trajectories) {
    const kind = kinds[trajectory.vehicleId];
    if (kind === undefined) continue;
    const positions = planVehiclePositions(trajectory);
    const { startMissionClockSeconds: start, endMissionClockSeconds: end } =
      positions.span;
    // The rule is a booster's alone: a ship is pointed the same under each.
    for (const rule of kind === "booster" ? rules : rules.slice(0, 1)) {
      let largest = { degrees: 0, seconds: start };
      // Where a ship falls windward side first, the least its windward
      // side leans into its velocity, as a cosine, once it has turned to
      // that rule.
      let leastIntoTheAir = { cosine: 1, seconds: start };
      let fallFrom: number | undefined;
      let fallSteps = 0;
      let before = vehicleOrientationAt(positions, kind, start, rule);
      const steps = Math.floor((end - start) / STEP_SECONDS);
      for (let step = 1; step <= steps; step += 1) {
        const seconds = start + step * STEP_SECONDS;
        const now = vehicleOrientationAt(positions, kind, seconds, rule);
        if (before !== undefined && now !== undefined) {
          const degrees = degreesBetween(before.windward, now.windward);
          if (degrees > largest.degrees) largest = { degrees, seconds };
        }
        if (now?.rule === "windward-first") {
          fallFrom ??= seconds;
          const position = vehiclePositionAt(positions, seconds);
          if (
            seconds - fallFrom >= EASE_SECONDS &&
            position.state !== "past-end" &&
            position.state !== "lost" &&
            position.state !== "before-start"
          ) {
            const velocity = position.sample.earthFixed.velocityMPerS;
            const cosine =
              (now.windward[0] * velocity[0] +
                now.windward[1] * velocity[1] +
                now.windward[2] * velocity[2]) /
              Math.hypot(...velocity);
            fallSteps += 1;
            if (cosine < leastIntoTheAir.cosine) {
              leastIntoTheAir = { cosine, seconds };
            }
          }
        } else {
          fallFrom = undefined;
        }
        before = now;
      }
      expect(
        largest.degrees,
        `${trajectory.vehicleId}, ${rule}: the windward side turned ${largest.degrees.toFixed(1)}° in the ${String(STEP_SECONDS)} s to T+${largest.seconds.toFixed(2)} s`,
      ).toBeLessThan(MOST_DEGREES_A_STEP);
      // A ship falls windward side first after its deorbit burn; a booster
      // never does.
      expect(fallSteps > 0).toBe(kind === "ship");
      // Its heat shield to the air all the way down, from the moment it
      // has turned from its deorbit burn to the catch's flip.
      expect(
        leastIntoTheAir.cosine,
        `${trajectory.vehicleId}: falling windward side first, its windward side was ${((Math.acos(leastIntoTheAir.cosine) * 180) / Math.PI).toFixed(1)}° from its velocity at T+${leastIntoTheAir.seconds.toFixed(2)} s`,
      ).toBeGreaterThan(0);
    }
    // Rolled a half turn as its nose turns, the ship keeps its heat shield
    // down through its deorbit burn (SHIELD_DOWN_ROLL_RAD): at the burn's
    // middle its windward side faces Earth.
    const burn = trajectory.phases.find(({ name }) => name === "deorbit burn");
    if (kind === "ship") {
      const from = burn?.points[0]?.missionClockSeconds;
      const to = burn?.points.at(-1)?.missionClockSeconds;
      if (from === undefined || to === undefined) {
        throw new Error("The ship has no deorbit burn.");
      }
      const middle = vehicleOrientationAt(positions, kind, (from + to) / 2);
      if (middle === undefined) throw new Error("No ship at the burn.");
      const up = upAt(middle.positionM);
      expect(
        middle.windward[0] * up[0] +
          middle.windward[1] * up[1] +
          middle.windward[2] * up[2],
      ).toBeLessThan(-0.99);
      // From the end of its turn after the burn to the catch, through its
      // fall and its landing flip, it never rolls about its own length
      // faster than MOST_ROLL_DEGREES_A_SECOND: the flip is a pitch.
      let fastest = { degrees: 0, seconds: to };
      let swiftest = { degrees: 0, seconds: to };
      let rolled = vehicleOrientationAt(positions, kind, to + EASE_SECONDS);
      for (
        let seconds = to + EASE_SECONDS + STEP_SECONDS;
        seconds <= end + 1;
        seconds += STEP_SECONDS
      ) {
        const now = vehicleOrientationAt(positions, kind, seconds);
        if (rolled !== undefined && now !== undefined) {
          // The windward side's turn about the nose, apart from its pitch.
          const side = cross(now.nose, now.windward);
          const degrees =
            (Math.abs(
              Math.atan2(
                -dot(rolled.windward, side),
                dot(rolled.windward, now.windward),
              ),
            ) *
              180) /
            Math.PI /
            STEP_SECONDS;
          if (degrees > fastest.degrees) fastest = { degrees, seconds };
          // And its nose, falling windward side first, once turned to it.
          if (
            rolled.rule === "windward-first" &&
            now.rule === "windward-first"
          ) {
            const turning =
              degreesBetween(rolled.nose, now.nose) / STEP_SECONDS;
            if (seconds > to + 2 * EASE_SECONDS && turning > swiftest.degrees) {
              swiftest = { degrees: turning, seconds };
            }
          }
        }
        rolled = now;
      }
      expect(
        fastest.degrees,
        `the ship rolled ${fastest.degrees.toFixed(1)}° a second at T+${fastest.seconds.toFixed(2)} s`,
      ).toBeLessThan(MOST_ROLL_DEGREES_A_SECOND);
      expect(
        swiftest.degrees,
        `falling, the ship's nose turned ${swiftest.degrees.toFixed(1)}° a second at T+${swiftest.seconds.toFixed(2)} s`,
      ).toBeLessThan(MOST_FALL_TURN_DEGREES_A_SECOND);
    }
  }
}, 30_000);
