// The ship once came down on its booster, still shown on the tower that both
// are caught at.
import type { Trajectory } from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import { abovePad, flown, ON_PAD } from "#lib/3d-view/test-flights.js";
import {
  CLEARED_AFTER_SECONDS,
  planMissionVehicles,
  vehiclePositionAt,
} from "#lib/mission/vehicle-position.js";

const BOOSTER_LANDS = 20;

/** Stands on the pad, or so far east of it, until it "lands" at a time. */
function landing(vehicleId: string, atSeconds: number, eastM = 0): Trajectory {
  const { phases } = flown({ ...ON_PAD, at: [0, eastM] }, [
    ["landing", atSeconds, [0, 0]],
  ]);
  return { vehicleId, phases, end: { kind: "fixed-site" } };
}

test.each([
  { name: "at its place, later", ship: [90_000, 0], cleared: true },
  { name: "elsewhere", ship: [90_000, 5000], cleared: false },
  { name: "at its place, too soon", ship: [600, 0], cleared: false },
] as const)(
  "a booster at rest, with a ship landing $name: cleared $cleared",
  ({ ship: [shipLands, eastM], cleared }) => {
    const [booster, ship] = planMissionVehicles({
      events: [],
      trajectories: [
        landing("booster", BOOSTER_LANDS),
        landing("ship", shipLands, eastM),
      ],
    });
    if (booster === undefined || ship === undefined) throw new Error("Lost.");
    const clearedAt = BOOSTER_LANDS + CLEARED_AFTER_SECONDS;
    expect(vehiclePositionAt(booster, clearedAt - 1).state).toBe("at-rest");
    expect(vehiclePositionAt(booster, clearedAt).state).toBe(
      cleared ? "past-end" : "at-rest",
    );
    // The last to land stays.
    expect(vehiclePositionAt(ship, 200_000)).toMatchObject({
      state: "at-rest",
      sample: { earthFixed: { positionM: abovePad(0, eastM) } },
    });
  },
);
