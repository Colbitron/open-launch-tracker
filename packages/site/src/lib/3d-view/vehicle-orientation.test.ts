// Which way a vehicle's model points, by each rule, on the small flights of
// test-flights.ts. CesiumJS takes no part.
import type { Trajectory, Vector3 } from "@open-launch-tracker/flight-model";
import { describe, expect, test } from "vitest";
import { vehicleOrientationAt } from "#lib/3d-view/vehicle-orientation.js";
import type {
  BoosterUnpowered,
  OrientationKind,
} from "#lib/3d-view/vehicle-orientation.js";
import { planVehiclePositions } from "#lib/mission/vehicle-position.js";
import {
  EAST,
  FALL,
  flown,
  ON_PAD,
  UP,
  WEST,
} from "#lib/3d-view/test-flights.js";

const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const degreesBetween = (a: Vector3, b: Vector3) =>
  (Math.acos(Math.min(Math.max(dot(a, b), -1), 1)) * 180) / Math.PI;
const opposite = (a: Vector3): Vector3 => [-a[0], -a[1], -a[2]];
const unit = (a: Vector3): Vector3 => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};

function orientationOf(
  trajectory: Trajectory,
  kind: OrientationKind,
  seconds: number,
  boosterUnpowered?: BoosterUnpowered,
) {
  const orientation = vehicleOrientationAt(
    planVehiclePositions(trajectory),
    kind,
    seconds,
    boosterUnpowered,
  );
  if (orientation === undefined) throw new Error("No orientation.");
  return orientation;
}

test("a vehicle standing before liftoff, or at rest after its landing, is upright", () => {
  const hop = flown(ON_PAD, [
    ["ascent", 10, [20, 0]],
    ["landing", 10, [-40, 0]],
    ["landing", 10, [20, 0]],
  ]);
  expect(dot(orientationOf(hop, "booster", -30).nose, UP)).toBeCloseTo(1, 6);
  expect(dot(orientationOf(hop, "booster", 60).nose, UP)).toBeCloseTo(1, 6);
});

test("under power the nose points the way the vehicle is pushed, not the way it moves", () => {
  // A boostback: moving east and up, pushed west hard enough to turn back.
  const boostback = flown(
    { seconds: 0, at: [80_000, 0], moving: [300, 1000] },
    [["boostback", 20, [0, -60]]],
  );
  const { nose } = orientationOf(boostback, "booster", 5);
  expect(dot(nose, WEST)).toBeGreaterThan(0.98);
  // Held up a little against gravity: about 9.5 against 60.
  expect(dot(nose, UP)).toBeGreaterThan(0.1);
  expect(dot(nose, UP)).toBeLessThan(0.2);
  // And the same once it is moving west.
  expect(
    dot(orientationOf(boostback, "booster", 19).nose, WEST),
  ).toBeGreaterThan(0.98);
});

describe("a booster with no power", () => {
  // An arc: climbing at 600 m/s and going east at 300, it tops out after
  // 63 s and by 200 s falls 77° below level.
  const arc = flown({ seconds: 0, at: [80_000, 0], moving: [600, 300] }, [
    ["coast", 200, FALL],
  ]);
  const velocityAt = (seconds: number): Vector3 =>
    unit([600 + FALL[0] * seconds, 300, 0]);
  const TOP_SECONDS = 600 / -FALL[0];

  test("flies nose first to the top of its arc, then turns engines first as it falls", () => {
    // Climbing: along its velocity.
    expect(
      degreesBetween(orientationOf(arc, "booster", 20).nose, velocityAt(20)),
    ).toBeLessThan(1);
    // At the top: level, nose toward where it is going.
    const top = orientationOf(arc, "booster", TOP_SECONDS).nose;
    expect(dot(top, EAST)).toBeGreaterThan(0.999);
    expect(Math.abs(dot(top, UP))).toBeLessThan(0.02);
    // Part of the way down, 56° below level: pitched up, near upright.
    expect(dot(orientationOf(arc, "booster", 110).nose, UP)).toBeGreaterThan(
      0.9,
    );
    // Falling steeply: engines first, its nose against its velocity.
    expect(
      degreesBetween(
        orientationOf(arc, "booster", 200).nose,
        opposite(velocityAt(200)),
      ),
    ).toBeLessThan(1);
  });

  test("never snaps: it turns a little in every half second, whichever rule draws it", () => {
    for (const rule of [
      "nose-first-then-tail-first",
      "nose-first",
      "tail-first",
    ] as const) {
      let before = orientationOf(arc, "booster", 0, rule);
      for (let seconds = 0.5; seconds <= 200; seconds += 0.5) {
        const now = orientationOf(arc, "booster", seconds, rule);
        expect(degreesBetween(before.nose, now.nose)).toBeLessThan(5);
        // Nor does it spin about its own length, as its nose passes
        // straight up: its windward side turns with its nose.
        expect(degreesBetween(before.windward, now.windward)).toBeLessThan(5);
        before = now;
      }
    }
  });

  test("the other reading flies nose first all the way down", () => {
    expect(
      degreesBetween(
        orientationOf(arc, "booster", 200, "nose-first").nose,
        velocityAt(200),
      ),
    ).toBeLessThan(1);
  });

  test("turns to a burn before it starts, and from one after it ends, without a snap", () => {
    // Up and east, five seconds with no power, a burn back west, an arc.
    const flight = flown(ON_PAD, [
      ["ascent", 60, [20, 10]],
      ["coast", 5, FALL],
      ["boostback", 20, [0, -60]],
      ["coast", 100, FALL],
    ]);
    // Pointing the way the burn will push as its engines light.
    expect(
      dot(orientationOf(flight, "booster", 64.9).nose, WEST),
    ).toBeGreaterThan(0.95);
    let before = orientationOf(flight, "booster", 55).nose;
    for (let seconds = 55.25; seconds <= 185; seconds += 0.25) {
      const { nose } = orientationOf(flight, "booster", seconds);
      // A booster turning right round in five seconds turns 14° in a
      // quarter of one at its fastest; a snap would be far more.
      expect(degreesBetween(before, nose)).toBeLessThan(20);
      before = nose;
    }
  });
});

describe("a ship with no power", () => {
  test("coasts nose first with its windward side to Earth", () => {
    const coast = flown({ seconds: 0, at: [270_000, 0], moving: [0, 7500] }, [
      ["coast", 20, FALL],
    ]);
    const { nose, windward } = orientationOf(coast, "ship", 2);
    expect(dot(nose, EAST)).toBeGreaterThan(0.999);
    expect(dot(windward, UP)).toBeLessThan(-0.999);
  });

  test("comes down windward side first, its nose 60° up from its velocity, and square to it once slow", () => {
    const fast = flown({ seconds: 0, at: [90_000, 0], moving: [-500, 7000] }, [
      ["entry", 20, [0, 0]],
    ]);
    const entering = orientationOf(fast, "ship", 10);
    const velocity = unit([-500, 7000, 0]);
    expect(degreesBetween(entering.nose, velocity)).toBeCloseTo(60, 0);
    expect(dot(entering.nose, UP)).toBeGreaterThan(0);
    // Its windward side meets the air.
    expect(dot(entering.windward, velocity)).toBeGreaterThan(0.8);

    const slow = flown({ seconds: 0, at: [5000, 0], moving: [-100, 10] }, [
      ["entry", 20, [0, 0]],
    ]);
    const falling = orientationOf(slow, "ship", 10);
    // Square to its velocity, which is nearly straight down: nearly level.
    expect(degreesBetween(falling.nose, unit([-100, 10, 0]))).toBeCloseTo(
      90,
      0,
    );
    expect(dot(falling.windward, UP)).toBeLessThan(-0.99);
  });
});
