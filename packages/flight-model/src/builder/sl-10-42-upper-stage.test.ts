// The flight model's permanent tests for the second stage of Starlink
// Group 10-42 (sl-10-42), the first Falcon 9 mission: its trajectory,
// built from the data files, meets the acceptance bar before and after a
// round trip through the trajectory file, ending at its deployment on the
// target orbit (docs/spec/flight-model.md); and a Falcon 9 second stage
// could fly it, by the bounds of `testing/falcon-9.ts`, set from the
// Merlin Vacuum's published thrust and throttle and the stage's masses.
// The same holds for a second mission of this kind with its times moved.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import type { TrajectoryPlan } from "../plan/mission-plan";
import { carriedEvents } from "../plan/mission-plan";
import { SECOND_STAGE_BOUNDS } from "../testing/falcon-9";
import { PLAN, PROFILE, SHIFTED_PLAN } from "../testing/sl-10-42";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildPlannedTrajectory,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import { poweredFlightReport } from "./powered-flight-report";

describe.each([
  { mission: "sl-10-42", plan: PLAN },
  { mission: "sl-10-42 with its times moved", plan: SHIFTED_PLAN },
])(
  "the Falcon 9 second stage of $mission",
  ({ plan }: { plan: TrajectoryPlan }) => {
    const build = () => buildPlannedTrajectory(plan, PROFILE, "upper-stage");

    test("meets the acceptance bar, ending on the target orbit, also read back from its file", () => {
      const facts = plannedTrajectoryFacts(plan, PROFILE, "upper-stage");
      expect(facts.plannedEnd.kind).toBe("orbit");
      const upperStage = build();
      expect(plannedTrajectoryViolations(upperStage, facts)).toEqual([]);
      const [readBack] = parseTrajectoryFile(
        serializeTrajectoryFile({
          events: carriedEvents(plan),
          trajectories: [upperStage],
        }),
      ).trajectories;
      expect(readBack).toBeDefined();
      if (readBack === undefined) return;
      expect(plannedTrajectoryViolations(readBack, facts)).toEqual([]);
    });

    test("asks of its engine only what a Falcon 9 second stage could give", () => {
      const report = poweredFlightReport(plan, PROFILE, build());
      const ownBurns = report.poweredStretches.filter(
        ({ startMissionClockSeconds }) =>
          startMissionClockSeconds >=
          (plan.events.find(({ name }) => name === "second-engine-start-1")
            ?.missionClockSeconds ?? Number.NaN),
      );
      const [firstBurn, secondBurn, ...more] = ownBurns;
      expect(more).toEqual([]);
      expect([firstBurn?.phaseName, secondBurn?.phaseName]).toEqual([
        "ascent",
        "insertion burn",
      ]);
      const { firstBurnStart, afterFirstBurn } = SECOND_STAGE_BOUNDS;
      // The first burn: on the full stage at ignition, then growing to a
      // ceiling the engine can hold, at or above its least throttle on the
      // near-empty stage.
      expect(firstBurn?.thrustAtStartMPerS2).toBeGreaterThanOrEqual(
        firstBurnStart.minMPerS2,
      );
      expect(firstBurn?.thrustAtStartMPerS2).toBeLessThanOrEqual(
        firstBurnStart.maxMPerS2,
      );
      expect(firstBurn?.largestThrustMPerS2).toBeGreaterThanOrEqual(
        afterFirstBurn.minMPerS2,
      );
      expect(firstBurn?.largestThrustMPerS2).toBeLessThanOrEqual(
        afterFirstBurn.maxMPerS2,
      );
      // The second burn, on the near-empty stage, only raises the orbit.
      expect(secondBurn?.smallestThrustMPerS2).toBeGreaterThanOrEqual(
        afterFirstBurn.minMPerS2,
      );
      expect(secondBurn?.largestThrustMPerS2).toBeLessThanOrEqual(
        afterFirstBurn.maxMPerS2,
      );
      expect(secondBurn?.acrossPlaneVelocityChangeMPerS).toBeLessThanOrEqual(
        SECOND_STAGE_BOUNDS.secondBurnAcrossPlaneShare *
          (secondBurn?.velocityChangeMPerS ?? Number.NaN),
      );
      // sl-10-42's target, from one published altitude, is circular, so it
      // is flown onto the least eccentric orbit of its size.
      expect(report.insertions.map(({ flownTo }) => flownTo)).toEqual([
        "least-eccentric",
      ]);
    });
  },
);
