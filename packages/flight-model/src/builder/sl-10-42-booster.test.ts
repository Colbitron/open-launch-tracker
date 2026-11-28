// The flight model's permanent tests for the booster of Starlink Group
// 10-42 (sl-10-42), the first Falcon 9 mission: its trajectory, built from
// the data files, meets the acceptance bar before and after a round trip
// through the trajectory file (docs/spec/flight-model.md); it lands at the
// droneship position the table gives, the row's published center, about
// 39 km to the side of the launch plane, climbing towards it in that plane
// yawed through it; it flies with the second stage until stage
// separation; and a Falcon 9 booster could fly it, by the bounds of
// `testing/falcon-9.ts`, set from the rocket's published figures. The
// same holds for a second mission of this kind with its times moved, so
// the profile is not fitted to one timeline.
//
// What the bounds cannot see: the entry burn is the model's aimed burn, a
// constant acceleration solved to reach the aim above the droneship, and
// its thrust and direction are not a real entry burn's. The climb's yaw
// brings the booster most of the way to the droneship, and the burn takes
// back the 1.5 km Earth's turning has carried it off that line, leaning
// up to 11° from vertical and pointing 106° to 122° from the velocity
// relative to inertial space: more back than sideways, but not straight
// back along the velocity, as a real entry burn points. Its ground track
// runs at about 44° to 47° until the burn, turns about 1.6° back during
// it, and runs at about 45° to 46° into the ship. At about 2.9 g it is
// also less than three Merlins at their least throttle give the 25 to
// 30 t booster the profile describes, 4.9 to 5.9 g; it passes because
// the bounds' floor of 1.95 g is three engines throttled down on a 75.6 t
// booster. The profile's masses also conflict with the propellant its
// ascent check leaves at cutoff; the profile says so.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { coincidenceViolations } from "../acceptance/coincidence";
import { earthFixedFromGeodetic } from "../geometry/geodesy";
import { distance } from "../geometry/vector";
import { typicalDroneshipPosition } from "../plan/droneship-positions";
import type { TrajectoryPlan } from "../plan/mission-plan";
import { carriedEvents } from "../plan/mission-plan";
import {
  BOOSTER_BOUNDS,
  LANDING_APPROACH,
  type ThrustRange,
} from "../testing/falcon-9";
import {
  DRONESHIP_POSITIONS,
  PLAN,
  PROFILE,
  SHIFTED_PLAN,
} from "../testing/sl-10-42";
import type { Trajectory } from "../trajectory/trajectory";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildPlannedTrajectory,
  climbOf,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import type { PoweredStretchReport } from "./powered-flight-report";
import {
  FINAL_APPROACH_HEIGHT_M,
  poweredFlightReport,
} from "./powered-flight-report";

const DEG = Math.PI / 180;

/** The trajectory as a reader gets it back from the published file. */
function roundTripped(plan: TrajectoryPlan, trajectory: Trajectory) {
  const [readBack] = parseTrajectoryFile(
    serializeTrajectoryFile({
      events: carriedEvents(plan),
      trajectories: [trajectory],
    }),
  ).trajectories;
  if (readBack === undefined) throw new Error("The file lost the trajectory.");
  return readBack;
}

/** The published time of one of the booster's events. */
function eventSeconds(plan: TrajectoryPlan, name: string): number {
  return (
    plan.events.find(
      (event) => event.name === name && event.vehicleIds.includes("booster"),
    )?.missionClockSeconds ?? Number.NaN
  );
}

function expectWithin(
  stretch: PoweredStretchReport | undefined,
  range: ThrustRange,
): void {
  const what = `${stretch?.phaseName ?? "no stretch"} from ${String(stretch?.startMissionClockSeconds)} s`;
  expect(stretch?.smallestThrustMPerS2, what).toBeGreaterThanOrEqual(
    range.minMPerS2,
  );
  expect(stretch?.largestThrustMPerS2, what).toBeLessThanOrEqual(
    range.maxMPerS2,
  );
}

describe.each([
  { mission: "sl-10-42", plan: PLAN },
  { mission: "sl-10-42 with its times moved", plan: SHIFTED_PLAN },
])("the Falcon 9 booster of $mission", ({ plan }) => {
  // Built in each test, so that a profile the builder refuses fails there.
  const build = () => buildPlannedTrajectory(plan, PROFILE, "booster");

  test("meets the acceptance bar, also read back from its file", () => {
    const facts = plannedTrajectoryFacts(plan, PROFILE, "booster");
    const booster = build();
    expect(plannedTrajectoryViolations(booster, facts)).toEqual([]);
    expect(
      plannedTrajectoryViolations(roundTripped(plan, booster), facts),
    ).toEqual([]);
  });

  test("lands where the table puts the droneship for this mission", () => {
    const row = DRONESHIP_POSITIONS.get(
      "slc-40-starlink-53-degree-shell-northeast",
    );
    const end = plan.vehicles.find(({ id }) => id === "booster")?.plannedEnd;
    if (row === undefined || end?.kind !== "droneship") {
      throw new Error("No row or no droneship end.");
    }
    const resolved = typicalDroneshipPosition(row, plan);
    // The record's position is the table's, to its six decimal places.
    expect(
      distance(
        earthFixedFromGeodetic(end.typicalPosition),
        earthFixedFromGeodetic(resolved.typicalPosition),
      ),
    ).toBeLessThan(0.2);
    expect(end.basis).toBe(resolved.basis);
    expect(end.uncertainty).toEqual(resolved.uncertainty);
  });

  test("climbs towards the droneship, yawed about 3.5° from the launch direction", () => {
    // The profile, the record and the package README give the yawed
    // climb's figures; a fall back to the launch plane would leave them
    // wrong with every other test still passing.
    const climb = climbOf(plan, PROFILE);
    expect(climb.yawed).toBe(true);
    if (!climb.yawed) return;
    expect(Math.abs(climb.yawRad - 3.51 * DEG)).toBeLessThan(0.01 * DEG);
  });

  test("flies with the second stage until stage separation", () => {
    const upperStage = buildPlannedTrajectory(plan, PROFILE, "upper-stage");
    expect(
      coincidenceViolations(
        build(),
        upperStage,
        eventSeconds(plan, "stage-separation"),
      ),
    ).toEqual([]);
  });

  test("asks of its engines only what a Falcon 9 booster could give", () => {
    const booster = build();
    const report = poweredFlightReport(plan, PROFILE, booster);
    const [toMaxQ, toCutoff, entryBurn, landing, ...more] =
      report.poweredStretches;
    expect(more).toEqual([]);
    expect([
      toMaxQ?.phaseName,
      toCutoff?.phaseName,
      entryBurn?.phaseName,
      landing?.phaseName,
    ]).toEqual(["ascent", "ascent", "entry burn", "landing"]);

    // The climb: liftoff on the guide's thrust, the rest within its bounds.
    expect(toMaxQ?.thrustAtStartMPerS2).toBeGreaterThanOrEqual(
      BOOSTER_BOUNDS.liftoff.minMPerS2,
    );
    expect(toMaxQ?.thrustAtStartMPerS2).toBeLessThanOrEqual(
      BOOSTER_BOUNDS.liftoff.maxMPerS2,
    );
    expectWithin(toMaxQ, BOOSTER_BOUNDS.ascent);
    expectWithin(toCutoff, BOOSTER_BOUNDS.ascent);

    // The entry burn stays within its bounds and slows the booster; its
    // thrust is less than three engines' and not straight back, not a real
    // entry burn's (see this file's header).
    expectWithin(entryBurn, BOOSTER_BOUNDS.entryBurn);
    const speed = (seconds: number) =>
      sampleTrajectory(booster, seconds)?.groundRelativeSpeedMPerS ??
      Number.NaN;
    expect(speed(eventSeconds(plan, "entry-burn-end"))).toBeLessThan(
      speed(eventSeconds(plan, "entry-burn-start")),
    );

    // The landing burn: within an engine's range throughout, ending at rest
    // on the deck still braking, as a booster that cannot hover must, and
    // leaning no more than the bound.
    expectWithin(landing, BOOSTER_BOUNDS.landingBurn);
    expect(landing?.thrustAtEndMPerS2).toBeGreaterThanOrEqual(
      BOOSTER_BOUNDS.landingBurnEnd.minMPerS2,
    );
    expect(landing?.thrustAtEndMPerS2).toBeLessThanOrEqual(
      BOOSTER_BOUNDS.landingBurnEnd.maxMPerS2,
    );
    expect(landing?.largestTiltRad).toBeLessThanOrEqual(
      BOOSTER_BOUNDS.largestLandingTiltRad,
    );
    expect(report.finalDescentDipM).toBeLessThanOrEqual(
      BOOSTER_BOUNDS.dipBelowEndM,
    );
  });

  test("comes down the last 100 m on its legs, over the deck, nearly upright and hardly moving sideways", () => {
    const { finalApproach } = poweredFlightReport(plan, PROFILE, build());
    expect(finalApproach.belowHeightM).toBe(FINAL_APPROACH_HEIGHT_M);
    expect(finalApproach.largestOffsetM).toBeLessThanOrEqual(
      LANDING_APPROACH.largestOffsetM,
    );
    expect(finalApproach.largestSidewaysSpeedMPerS).toBeLessThanOrEqual(
      LANDING_APPROACH.largestSidewaysSpeedMPerS,
    );
    expect(finalApproach.largestTiltRad).toBeLessThanOrEqual(
      LANDING_APPROACH.largestTiltRad,
    );
  });
});
