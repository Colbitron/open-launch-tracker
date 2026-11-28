// A fall aimed above a droneship far to the side of the launch plane, its
// aim offset along the booster's approach (`offsetAlong: "approach"`), on
// the invented two-stage rocket of `testing/synthetic-rocket.ts`. The
// vehicles climb in the launch plane yawed to pass through the ship
// (`climbOf`), so the booster comes in from that heading, off the
// launch direction; an aim offset along the approach lies on the way it
// comes in, wherever the ship is. An aim that gives no `offsetAlong` is
// offset along the launch direction, as before. The second stage turns
// back from the yawed climb to end its ascent in the launch plane, on the
// target orbit.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { geodesicInverse } from "../geometry/geodesic";
import {
  earthFixedFromGeodetic,
  eastNorthUpFromEarthFixedVelocity,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import { subtract } from "../geometry/vector";
import { carriedEvents, trajectoryPlan } from "../plan/mission-plan";
import { expectRefusal } from "../testing/expect-refusal";
import { edited, PROFILE_RECORD, readProfile } from "../testing/flight-15";
import {
  AZIMUTH_GROUND_RELATIVE_DEG,
  DRONESHIP,
  placeFrom,
  readSyntheticPlan,
  readSyntheticProfile,
  syntheticProfile,
  syntheticRecord,
} from "../testing/synthetic-rocket";
import type { Trajectory } from "../trajectory/trajectory";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  climbOf,
  buildPlannedTrajectory,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import { launchPlaneCoordinates } from "./launch-plane";

const DEG = Math.PI / 180;

/** The invented droneship, moved 40 km to the right of the launch direction. */
const PLAN = trajectoryPlan(
  readSyntheticPlan(
    edited(
      syntheticRecord(),
      "vehicles[0].plannedEndPoint.typicalPosition",
      (position) => ({
        ...(position as Record<string, unknown>),
        ...placeFrom(DRONESHIP, AZIMUTH_GROUND_RELATIVE_DEG + 90, 40_000),
      }),
    ),
  ),
);

/** Where the invented profile aims the booster's fall. */
const AIM = "afterSeparation.booster.events[2].state";

function profileWith(offsetAlong: string | undefined) {
  return readSyntheticProfile(
    edited(syntheticProfile(), AIM, (state) => ({
      ...(state as Record<string, unknown>),
      ...(offsetAlong === undefined ? {} : { offsetAlong }),
    })),
  );
}

/** The booster's position when its landing burn lights. */
function ignition(booster: Trajectory) {
  const at = booster.phases.find(
    ({ startEvent }) => startEvent === "landing-burn-start",
  )?.points[0]?.positionM;
  if (at === undefined) throw new Error("No landing burn.");
  return at;
}

/**
 * Where the landing burn lights against the droneship: its height above
 * it, and the heading and distance over the ground from the ship to below
 * it.
 */
function fromTheShip(booster: Trajectory) {
  const facts = plannedTrajectoryFacts(PLAN, profileWith(undefined), "booster");
  if (facts.plannedEnd.kind !== "droneship") throw new Error("No droneship.");
  const ship = facts.plannedEnd.position;
  const at = geodeticFromEarthFixed(ignition(booster));
  const [east, north] = eastNorthUpFromEarthFixedVelocity(
    subtract(
      earthFixedFromGeodetic({ ...at, altitudeM: 0 }),
      earthFixedFromGeodetic(ship),
    ),
    ship,
  );
  return {
    heightM: at.altitudeM,
    headingRad: Math.atan2(east, north),
    distanceM: Math.hypot(east, north),
  };
}

/** The difference between two headings, in (−π, π]. */
function turn(fromRad: number, toRad: number): number {
  const d = (toRad - fromRad) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d <= -Math.PI ? d + 2 * Math.PI : d;
}

describe("a fall aimed above a droneship off the launch plane, offset along the approach", () => {
  const profile = profileWith("approach");
  const booster = buildPlannedTrajectory(PLAN, profile, "booster");

  test("builds, and meets the acceptance bar as built and after the file", () => {
    const facts = plannedTrajectoryFacts(PLAN, profile, "booster");
    expect(plannedTrajectoryViolations(booster, facts)).toEqual([]);
    const [readBack] = parseTrajectoryFile(
      serializeTrajectoryFile({
        events: carriedEvents(PLAN),
        trajectories: [booster],
      }),
    ).trajectories;
    expect(readBack).toBeDefined();
    if (readBack === undefined) return;
    expect(plannedTrajectoryViolations(readBack, facts)).toEqual([]);
  });

  test("lights its landing burn 3.5 km above the ship and 800 m short of it along the way the booster comes in", () => {
    // The approach: the heading at the ship of the geodesic from where the
    // aimed burn starts, over the ground.
    const burnStart = PLAN.events.find(
      ({ name }) => name === "entry-burn-start",
    )?.missionClockSeconds;
    const start = sampleTrajectory(booster, burnStart ?? Number.NaN);
    const facts = plannedTrajectoryFacts(PLAN, profile, "booster");
    if (start === undefined || facts.plannedEnd.kind !== "droneship") {
      throw new Error("No aimed burn or no droneship.");
    }
    const approachRad =
      geodesicInverse(
        facts.plannedEnd.position,
        geodeticFromEarthFixed(start.earthFixed.positionM),
      ).initialAzimuthRad + Math.PI;
    const lit = fromTheShip(booster);
    expect(Math.abs(lit.heightM - 3_500)).toBeLessThan(1);
    expect(Math.abs(lit.distanceM - 800)).toBeLessThan(1);
    // Short of the ship: back along the approach.
    expect(Math.abs(turn(approachRad + Math.PI, lit.headingRad))).toBeLessThan(
      1e-3,
    );
    // The booster climbs towards the ship, 40 km to the side of a point
    // 600 km downrange, so it comes in along the great circle from the pad
    // through the ship, off it only by what Earth's turning carries it, a
    // kilometer or two, which turns its approach by under a degree. That
    // is some 4° from the launch direction, far more than the heading
    // above is held to, so an offset along the approach is not one along
    // the launch direction.
    const fromThePadRad =
      geodesicInverse(facts.plannedEnd.position, PLAN.launchSite.position)
        .initialAzimuthRad + Math.PI;
    expect(Math.abs(turn(fromThePadRad, approachRad))).toBeLessThan(1 * DEG);
  });

  test("climbs in the plane through the pad and the ship, and the second stage turns back to end its ascent in the launch plane, on the target orbit", () => {
    const climb = climbOf(PLAN, profile).plane;
    const facts = plannedTrajectoryFacts(PLAN, profile, "booster");
    if (facts.plannedEnd.kind !== "droneship") throw new Error("No droneship.");
    const offClimbM = (positionM: readonly [number, number, number]) =>
      Math.abs(launchPlaneCoordinates(climb, positionM).crossrangeDistanceM);
    // Yawed from the launch direction towards the ship, 40 km to the side
    // of a point 600 km downrange.
    expect(
      Math.abs(
        turn(
          AZIMUTH_GROUND_RELATIVE_DEG * DEG + Math.atan(40 / 600),
          climb.azimuthRad,
        ),
      ),
    ).toBeLessThan(0.05 * DEG);
    expect(
      offClimbM(earthFixedFromGeodetic(facts.plannedEnd.position)),
    ).toBeLessThan(0.001);
    // The climb's given states lie in that plane.
    for (const event of ["max-q", "main-engine-cutoff"]) {
      const at = PLAN.events.find(({ name }) => name === event);
      const state = sampleTrajectory(booster, at?.missionClockSeconds ?? NaN);
      expect(
        offClimbM(state?.earthFixed.positionM ?? [NaN, NaN, NaN]),
      ).toBeLessThan(0.001);
    }
    const upperStage = buildPlannedTrajectory(PLAN, profile, "upper-stage");
    expect(
      plannedTrajectoryViolations(
        upperStage,
        plannedTrajectoryFacts(PLAN, profile, "upper-stage"),
      ),
    ).toEqual([]);
    const cutoff = PLAN.events.find(
      ({ name }) => name === "second-engine-cutoff-1",
    );
    const ascentEnd = sampleTrajectory(
      upperStage,
      cutoff?.missionClockSeconds ?? NaN,
    );
    expect(
      Math.abs(
        launchPlaneCoordinates(
          {
            launchPad: climb.launchPad,
            azimuthRad: AZIMUTH_GROUND_RELATIVE_DEG * DEG,
          },
          ascentEnd?.earthFixed.positionM ?? [NaN, NaN, NaN],
        ).crossrangeDistanceM,
      ),
    ).toBeLessThan(1);
  });

  test("an aim that gives no offsetAlong is offset along the launch direction, as one that says so", () => {
    const unsaid = buildPlannedTrajectory(
      PLAN,
      profileWith(undefined),
      "booster",
    );
    const said = buildPlannedTrajectory(
      PLAN,
      profileWith("launch-direction"),
      "booster",
    );
    expect(said).toEqual(unsaid);
    const lit = fromTheShip(unsaid);
    expect(Math.abs(lit.distanceM - 800)).toBeLessThan(1);
    expect(
      Math.abs(turn((AZIMUTH_GROUND_RELATIVE_DEG + 180) * DEG, lit.headingRad)),
    ).toBeLessThan(0.01);
  });
});

describe("refusals", () => {
  test("an offsetAlong that is neither", () => {
    expectRefusal(
      () => profileWith("sideways"),
      `profile.${AIM}.offsetAlong`,
      /expected "launch-direction" or "approach", got "sideways"/,
    );
  });

  test("an offset along the approach on a glide's aim", () => {
    // Starship's ship glides to an aim above its catch, which has no
    // aimed burn to come in from.
    expectRefusal(
      () =>
        readProfile(
          edited(
            PROFILE_RECORD,
            "afterSeparation.ship.events[10].state",
            (state) => ({
              ...(state as Record<string, unknown>),
              offsetAlong: "approach",
            }),
          ),
        ),
      "profile.afterSeparation.ship.events[10].state.offsetAlong",
      /an offset along the "approach" is for a fall aimed by an aimed burn/,
    );
  });
});
