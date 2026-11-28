// The flight model's permanent tests for Falcon Heavy: a test plan written
// by hand (testing/falcon-heavy.ts), flown from the Falcon Heavy profile
// through the builder's chain of separations, meets the acceptance bar
// for every vehicle, as built and after a round trip through the
// trajectory file (docs/spec/flight-model.md): two side boosters that
// return to Landing Zones 1 and 2, the center core, whose trajectory ends
// at stage separation where its sources end, and the second stage, which
// stays on its orbit. The vehicles that fly together coincide until they
// separate: all four until the side boosters leave, the center core and
// the second stage until stage separation.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { coincidenceViolations } from "../acceptance/coincidence";
import { carriedEvents } from "../plan/mission-plan";
import { PLAN, PROFILE } from "../testing/falcon-heavy";
import { FALCON_HEAVY_BOUNDS } from "../testing/falcon-heavy-bounds";
import {
  falconHeavyChecks,
  secondStageOwnLaw,
  withinRange,
} from "../testing/falcon-heavy-checks";
import type { Trajectory } from "../trajectory/trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildPlannedTrajectory,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import { poweredFlightReport } from "./powered-flight-report";

const VEHICLES = [
  "side-booster-1",
  "side-booster-2",
  "center-core",
  "upper-stage",
] as const;

/** Every vehicle's trajectory as a reader gets it back from the file. */
function roundTripped(trajectories: readonly Trajectory[]) {
  return parseTrajectoryFile(
    serializeTrajectoryFile({ events: carriedEvents(PLAN), trajectories }),
  ).trajectories;
}

function eventSeconds(name: string): number {
  const event = PLAN.events.find((candidate) => candidate.name === name);
  if (event === undefined) throw new Error(`No "${name}" in the plan.`);
  return event.missionClockSeconds;
}

describe("a Falcon Heavy test plan", () => {
  // Built in the tests, so that a profile the builder refuses fails there.
  const built = () =>
    VEHICLES.map((id) => buildPlannedTrajectory(PLAN, PROFILE, id));

  test("meets the acceptance bar for every vehicle, also read back from its file", () => {
    const trajectories = built();
    const readBack = roundTripped(trajectories);
    VEHICLES.forEach((id, index) => {
      const facts = plannedTrajectoryFacts(PLAN, PROFILE, id);
      const trajectory = trajectories[index];
      const fromFile = readBack.find(({ vehicleId }) => vehicleId === id);
      if (trajectory === undefined || fromFile === undefined) {
        throw new Error(`No trajectory for "${id}".`);
      }
      expect(plannedTrajectoryViolations(trajectory, facts), id).toEqual([]);
      expect(plannedTrajectoryViolations(fromFile, facts), id).toEqual([]);
    });
  });

  test("flies the vehicles together until each separation", () => {
    const [sideBooster1, sideBooster2, centerCore, upperStage] = built();
    if (
      sideBooster1 === undefined ||
      sideBooster2 === undefined ||
      centerCore === undefined ||
      upperStage === undefined
    ) {
      throw new Error("A vehicle was not built.");
    }
    const sideSeparation = eventSeconds("side-booster-separation");
    const stageSeparation = eventSeconds("stage-separation");
    for (const [first, second, until] of [
      [sideBooster1, sideBooster2, sideSeparation],
      [sideBooster1, centerCore, sideSeparation],
      [sideBooster1, upperStage, sideSeparation],
      [centerCore, upperStage, stageSeparation],
    ] as const) {
      expect(
        coincidenceViolations(first, second, until),
        `${first.vehicleId} and ${second.vehicleId}`,
      ).toEqual([]);
    }
  });

  test("ends the center core at stage separation, where its sources end", () => {
    const centerCore = buildPlannedTrajectory(PLAN, PROFILE, "center-core");
    const last = centerCore.phases.at(-1);
    expect(last?.endEvent).toBe("stage-separation");
    expect(last?.points.at(-1)?.missionClockSeconds).toBe(
      eventSeconds("stage-separation"),
    );
  });
});

describe("what the Falcon Heavy test plan asks of its engines", () => {
  // Each check of testing/falcon-heavy-bounds.ts, by name, and whether the
  // test plan's trajectory meets it: those every Falcon Heavy mission
  // shares (testing/falcon-heavy-checks.ts), and this plan's second burn,
  // into a low orbit.
  function checks(): ReadonlyMap<string, boolean> {
    const { results, firstBurn, laterBurns } = falconHeavyChecks(PLAN, PROFILE);
    const [secondBurn, ...more] = laterBurns;
    results.set(
      "the second stage's stretches",
      more.length === 0 &&
        firstBurn?.phaseName === "ascent" &&
        secondBurn?.phaseName === "insertion burn",
    );
    const bounds = FALCON_HEAVY_BOUNDS;
    results.set(
      "second burn",
      withinRange(secondBurn, bounds.secondStageAfterFirstBurn),
    );
    results.set(
      "second burn, within the profile's own thrust law",
      withinRange(secondBurn, secondStageOwnLaw(PROFILE).range),
    );
    results.set(
      "second burn's share across the orbit's plane",
      (secondBurn?.acrossPlaneVelocityChangeMPerS ?? Number.NaN) <=
        bounds.secondBurnAcrossPlaneShare *
          (secondBurn?.velocityChangeMPerS ?? Number.NaN),
    );
    const stage = poweredFlightReport(
      PLAN,
      PROFILE,
      buildPlannedTrajectory(PLAN, PROFILE, "upper-stage"),
    );
    results.set(
      "onto the least eccentric orbit of the circular target's size",
      stage.insertions.map(({ flownTo }) => flownTo).join() ===
        "least-eccentric",
    );
    return results;
  }

  test("meets every Falcon Heavy bound but the second burn's share across the plane, a known limit", () => {
    const results = checks();
    // A known limit, not a bound to rewrite: the ascent is solved onto the
    // target's osculating inclination, 30.0000° at its cutoff, and the burn
    // into orbit onto its mean one, from a coast whose mean inclination is
    // 30.0189°. The burn turns that 0.0189° near the orbit's southernmost
    // point, where thrust across the plane mostly swings the node, so it
    // spends all its 38.2 m/s across the plane. sl-10-42 has the same gap,
    // smaller and better placed. No remedy is established yet
    // (packages/flight-model/README.md, "A Falcon Heavy"). Any other check
    // failing, or this one passing, fails the test.
    expect(
      [...results].filter(([, met]) => !met).map(([name]) => name),
    ).toEqual(["second burn's share across the orbit's plane"]);
    expect(results.size).toBe(33);
  });
});
