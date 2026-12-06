// Which vehicles can be the view center at a moment, which one a page
// opens on, and where a center stands at each edge: before the mission
// clock starts, before the start of a trajectory that starts in orbit, past
// the end of a trajectory, and from a reported loss.
import {
  inertialFromEarthFixed,
  sampleTrajectory,
} from "@open-launch-tracker/flight-model";
import type { Vector3, VehicleKind } from "@open-launch-tracker/flight-model";
import { describe, expect, test } from "vitest";
import type { FrameCenter } from "#lib/3d-view/frame-center.js";
import type { ReportedLoss } from "#lib/mission/mission-to-show.js";
import {
  BOOSTER,
  INSERTION_SECONDS,
  LANDING_SECONDS,
  ORBIT_END_SECONDS,
  SHIP,
} from "#lib/mission/view-center-mission.js";
import {
  canBeCentered,
  centerFromPick,
  centerStandingAt,
  EARTH_CENTER,
  inPickOrder,
  L2_CENTER,
  openingCenter,
} from "#lib/mission/view-center.js";
import type { ViewCenter } from "#lib/mission/view-center.js";
import {
  planVehiclePositions,
  vehiclePositionAt,
} from "#lib/mission/vehicle-position.js";

const LOSS: ReportedLoss = {
  vehicleId: "ship",
  missionClockSeconds: ORBIT_END_SECONDS,
  reportedBy: "hand-correction",
};
const booster = planVehiclePositions(BOOSTER);
const ship = planVehiclePositions(SHIP);
const lostShip = planVehiclePositions(SHIP, LOSS);
const ON_BOOSTER: ViewCenter = { kind: "vehicle", vehicleId: "booster" };
const ON_SHIP: ViewCenter = { kind: "vehicle", vehicleId: "ship" };

describe("which vehicles can be the view center", () => {
  test("one with a position at the moment on show, and no other", () => {
    // Standing at its first point before its trajectory starts, flying, and
    // at rest where its trajectory ends on the ground.
    expect(canBeCentered(booster, -3000)).toBe(true);
    expect(canBeCentered(booster, 150)).toBe(true);
    expect(canBeCentered(booster, LANDING_SECONDS + 5000)).toBe(true);
    // Past the end of a trajectory that ends in orbit, and once reported
    // lost: no position, and no marker on the globe.
    expect(canBeCentered(ship, ORBIT_END_SECONDS)).toBe(true);
    expect(canBeCentered(ship, ORBIT_END_SECONDS + 1)).toBe(false);
    expect(canBeCentered(lostShip, ORBIT_END_SECONDS)).toBe(false);
    // No mission clock, or no trajectory.
    expect(canBeCentered(booster, undefined)).toBe(false);
    expect(canBeCentered(booster, Number.NaN)).toBe(false);
    expect(canBeCentered(undefined, 150)).toBe(false);
  });
});

describe("where a center stands at a moment", () => {
  const vehicles = [booster, ship];

  test("the target is the library's position for that vehicle, at rest or not yet started as where its marker is, and with no mission clock, or no such trajectory, there is none", () => {
    expect(centerStandingAt(vehicles, EARTH_CENTER, 150)).toEqual({
      at: "earth",
    });
    const standing = centerStandingAt(vehicles, ON_SHIP, 150);
    expect(standing).toMatchObject({ at: "vehicle", vehicleId: "ship" });
    expect(standing.at === "vehicle" && standing.sample).toEqual(
      sampleTrajectory(SHIP, 150),
    );
    // At rest, or not yet started: where its marker is.
    const before = centerStandingAt(vehicles, ON_BOOSTER, -3000);
    expect(before.at === "vehicle" && before.sample).toEqual(
      sampleTrajectory(BOOSTER, 0),
    );
    const after = centerStandingAt(vehicles, ON_BOOSTER, 9000);
    expect(after.at === "vehicle" && after.sample).toEqual(
      sampleTrajectory(BOOSTER, LANDING_SECONDS),
    );
    // With no mission clock, or no such trajectory: no target.
    expect(centerStandingAt(vehicles, ON_SHIP, undefined)).toEqual({
      at: "nowhere",
      vehicleId: "ship",
    });
    expect(centerStandingAt([booster], ON_SHIP, 150).at).toBe("nowhere");
    expect(centerStandingAt([], ON_BOOSTER, 150).at).toBe("nowhere");
  });

  test("a vehicle with no position stays the center, where its trajectory ends, and is with the vehicle again when the mission clock goes back", () => {
    const atEnd = sampleTrajectory(SHIP, ORBIT_END_SECONDS);
    // Past the end of its trajectory, however far the clock has jumped.
    for (const seconds of [ORBIT_END_SECONDS + 1, ORBIT_END_SECONDS + 9e6]) {
      const standing = centerStandingAt(vehicles, ON_SHIP, seconds);
      expect(standing).toMatchObject({
        at: "trajectory-end",
        vehicleId: "ship",
      });
      expect(standing.at === "trajectory-end" && standing.sample).toEqual(
        atEnd,
      );
    }
    // Reported lost: the same place, from the reported time on.
    const lost = centerStandingAt([booster, lostShip], ON_SHIP, 7000);
    expect(lost.at === "trajectory-end" && lost.sample).toEqual(atEnd);
    // A loss reported before the trajectory's end holds the camera at the
    // time of the loss, not beyond it.
    const early = planVehiclePositions(SHIP, {
      ...LOSS,
      missionClockSeconds: 3000,
    });
    const lostEarly = centerStandingAt([early], ON_SHIP, 5000);
    expect(lostEarly.at === "trajectory-end" && lostEarly.sample).toEqual(
      sampleTrajectory(SHIP, 3000),
    );
    // And with the vehicle again when the mission clock goes back.
    expect(centerStandingAt([lostShip], ON_SHIP, 7000).at).toBe(
      "trajectory-end",
    );
    expect(centerStandingAt([lostShip], ON_SHIP, 500).at).toBe("vehicle");
  });
});

describe("the view center a pick on the globe makes", () => {
  test("the vehicle picked, and Earth if it is the center already", () => {
    expect(centerFromPick(["ship"], EARTH_CENTER)).toEqual(ON_SHIP);
    expect(centerFromPick(["ship"], ON_BOOSTER)).toEqual(ON_SHIP);
    // A click on the center goes back to Earth, as its button does.
    expect(centerFromPick(["ship"], ON_SHIP)).toEqual(EARTH_CENTER);
    expect(centerFromPick([], ON_SHIP)).toBeUndefined();
    expect(centerFromPick([], EARTH_CENTER)).toBeUndefined();
  });

  test("of vehicles that share a marker, the one that flies on first, then each in turn, then Earth", () => {
    const kinds: Record<string, VehicleKind> = {
      booster: "booster",
      ship: "ship",
      "upper-stage": "upper-stage",
      capsule: "payload",
      "side-booster-1": "booster",
      "center-core": "booster",
    };
    const ordered = (vehicleIds: string[]) =>
      inPickOrder(vehicleIds, (vehicleId) => kinds[vehicleId]);
    // Given in the mission's order, booster first.
    const shared = ordered(["booster", "ship"]);
    expect(shared).toEqual(["ship", "booster"]);
    // A payload ranks with the stage that carries it: the mission's order.
    expect(ordered(["booster", "upper-stage", "capsule"])).toEqual([
      "upper-stage",
      "capsule",
      "booster",
    ]);
    // Boosters among themselves, and a vehicle of no known kind.
    expect(ordered(["side-booster-1", "center-core", "?", "ship"])).toEqual([
      "ship",
      "side-booster-1",
      "center-core",
      "?",
    ]);
    expect(centerFromPick(shared, EARTH_CENTER)).toEqual(ON_SHIP);
    expect(centerFromPick(shared, ON_SHIP)).toEqual(ON_BOOSTER);
    // The last of them is the center: back to Earth.
    expect(centerFromPick(shared, ON_BOOSTER)).toEqual(EARTH_CENTER);
  });
});

describe("the view center a page opens on", () => {
  const vehicles = [booster, ship];

  test("the one vehicle still flying, and otherwise the whole Earth", () => {
    // Both on the pad, both in the air, the ship alone once the booster has
    // landed, and nothing once the ship's trajectory has ended in orbit.
    expect(openingCenter(vehicles, -10)).toEqual(EARTH_CENTER);
    expect(openingCenter(vehicles, 150)).toEqual(EARTH_CENTER);
    expect(openingCenter(vehicles, LANDING_SECONDS + 600)).toEqual(ON_SHIP);
    expect(openingCenter(vehicles, ORBIT_END_SECONDS + 1)).toEqual(
      EARTH_CENTER,
    );
    // A vehicle reported lost is not flying; nor is anything with no moment.
    expect(openingCenter([booster, lostShip], ORBIT_END_SECONDS)).toEqual(
      EARTH_CENTER,
    );
    expect(openingCenter(vehicles, undefined)).toEqual(EARTH_CENTER);
  });

  test("L2 instead, where its path is drawn about L2 and it is nearer L2 than Earth's center, and never the Moon", () => {
    const at = LANDING_SECONDS + 600;
    const shipFromEarthCenter = (seconds: number): Vector3 => {
      const sample = sampleTrajectory(SHIP, seconds);
      if (sample === undefined) throw new Error("the ship is not flying");
      return inertialFromEarthFixed(sample.earthFixed, seconds).positionM;
    };
    const centerAt = (
      kind: FrameCenter["kind"],
      originM: (seconds: number) => Vector3,
    ): FrameCenter => ({
      kind,
      tZeroMs: 0,
      inertialFrameAt: (seconds) => ({
        originM: originM(seconds),
        axes: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      }),
      placedAt: () => true,
      toleranceM: 1000,
    });
    const near = (kind: FrameCenter["kind"]) => ({
      center: centerAt(kind, shipFromEarthCenter),
      vehicleIds: ["ship"],
    });
    expect(openingCenter(vehicles, at, near("l2"))).toEqual(L2_CENTER);
    expect(openingCenter(vehicles, at, near("moon"))).toEqual(ON_SHIP);
    // Nearer Earth's center than the frame center, or not drawn about it.
    const far = centerAt("l2", () => [1.5e9, 0, 0]);
    expect(
      openingCenter(vehicles, at, { center: far, vehicleIds: ["ship"] }),
    ).toEqual(ON_SHIP);
    expect(
      openingCenter(vehicles, at, { ...near("l2"), vehicleIds: ["payload"] }),
    ).toEqual(ON_SHIP);
  });
});

describe("a payload whose trajectory starts in orbit, after its deployment", () => {
  // Deployed at insertion: its trajectory is the ship's orbit from there.
  const orbit = SHIP.phases[2];
  if (orbit === undefined) throw new Error("the ship has no orbit");
  const payload = planVehiclePositions({
    vehicleId: "payload",
    phases: [orbit],
  });
  const ON_PAYLOAD: ViewCenter = { kind: "vehicle", vehicleId: "payload" };

  test("has no position before its trajectory starts, and the camera rests where it starts", () => {
    expect(vehiclePositionAt(payload, INSERTION_SECONDS - 1)).toEqual({
      state: "before-start",
    });
    expect(canBeCentered(payload, INSERTION_SECONDS - 1)).toBe(false);
    expect(canBeCentered(payload, INSERTION_SECONDS)).toBe(true);
    expect(
      centerStandingAt([payload], ON_PAYLOAD, INSERTION_SECONDS - 1),
    ).toEqual({
      at: "trajectory-start",
      vehicleId: "payload",
      sample: payload.atStart,
    });
  });
});
