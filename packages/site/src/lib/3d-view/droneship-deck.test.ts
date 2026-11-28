import type { Trajectory } from "@open-launch-tracker/flight-model";
import { WGS84_SEMI_MAJOR_AXIS_M as A } from "@open-launch-tracker/flight-model";
import { expect, test } from "vitest";
import {
  DECK_BEFORE_LANDING_SECONDS,
  deckPlace,
  deckShare,
  deckShownAt,
} from "#lib/3d-view/droneship-deck.js";
import { BOOSTER } from "#lib/mission/test-mission.js";
import { planVehiclePositions } from "#lib/mission/vehicle-position.js";

// The test booster lands on its pad, at latitude 0, longitude 0, at 200 s.
const onDroneship: Trajectory = {
  ...BOOSTER,
  end: { kind: "droneship", uncertaintyRadiusM: 75_000, basis: "published" },
};

test("a deck is drawn from a minute before its booster lands, and only under one that ends on a droneship", () => {
  const positions = planVehiclePositions(onDroneship);
  const appears = 200 - DECK_BEFORE_LANDING_SECONDS;
  expect(deckShownAt(positions, appears - 0.001)).toBe(false);
  expect(deckShownAt(positions, appears)).toBe(true);
  expect(deckShownAt(positions, 200)).toBe(true);
  expect(deckShownAt(positions, 10_000)).toBe(true);
  const onItsPad = planVehiclePositions({
    ...BOOSTER,
    end: { kind: "fixed-site" },
  });
  expect(deckShownAt(onItsPad, 200)).toBe(false);
  expect(deckPlace(onItsPad, 1)).toBeUndefined();
});

test("a deck lies at the booster's last point, raised as asked, its length along the way the booster came over the ground", () => {
  // Straight down, with no way over the ground: its length runs north.
  const straight = deckPlace(planVehiclePositions(onDroneship), 5);
  expect(straight?.deckM[0]).toBeCloseTo(A + 5, 3);
  expect(straight?.deckM[1]).toBeCloseTo(0, 3);
  expect(straight?.up[0]).toBeCloseTo(1, 9);
  expect(straight?.bow[2]).toBeCloseTo(1, 9);
  // Coming from the west, eastward over the ground a minute before landing.
  const eastward: Trajectory = {
    ...onDroneship,
    phases: onDroneship.phases.map((phase) => ({
      ...phase,
      points: phase.points.map((point) => ({
        ...point,
        velocityMPerS: [point.velocityMPerS[0], 50, point.velocityMPerS[2]],
      })),
    })),
  };
  const fromWest = deckPlace(planVehiclePositions(eastward), 5);
  expect(fromWest?.bow[1]).toBeCloseTo(1, 6);
});

test("a deck is drawn whole up close, fades as the camera pulls back, and is not drawn with the whole Earth in view", () => {
  // From 25 and 200 km, the ordinary close views, and as far as 1,000 km.
  for (const km of [25, 200, 1000]) expect(deckShare(km * 1000)).toBe(1);
  // Between, less the further out, and none from 4,000 km.
  const fading = [1500, 2000, 3000].map((km) => deckShare(km * 1000));
  expect(fading.every((share) => share > 0 && share < 1)).toBe(true);
  expect([...fading].sort((a, b) => b - a)).toEqual(fading);
  expect(deckShare(4_000_000)).toBe(0);
  expect(deckShare(20_000_000)).toBe(0);
});
