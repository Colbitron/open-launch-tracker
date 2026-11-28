// The flight model's tests for NROL-97, SpaceX's Falcon Heavy launch for
// the NRO (data/missions/nrol97.json), built only as far as its evidence
// goes: the side boosters to Landing Zones 1 and 2 and the center core to
// stage separation meet the acceptance bar (docs/spec/flight-model.md), as
// built and after a round trip through the trajectory file, fly together
// until they separate, and meet Falcon Heavy's bounds
// (testing/falcon-heavy-bounds.ts). The known limits are asserted: the
// record gives no target orbit and the second stage no trajectory, since no
// source gives its orbit; the launch heading is an estimate, the middle of
// the northeast quadrant, so every point it shapes is marked approximate;
// and across the quadrant every vehicle meets the bar while the bounds hold
// only from about 11° to 81°. All are lasting tests but the last's pins of
// where the bounds fail, which its comment marks.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { coincidenceViolations } from "../acceptance/coincidence";
import { carriedEvents } from "../plan/mission-plan";
import type { TrajectoryPlan } from "../plan/mission-plan";
import { FALCON_HEAVY_BOUNDS } from "../testing/falcon-heavy-bounds";
import { sideBoosterChecks, withinRange } from "../testing/falcon-heavy-checks";
import { PLAN, PROFILE, planHeadingDeg } from "../testing/nrol-97";
import type { Trajectory } from "../trajectory/trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildPlannedTrajectory,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import { poweredFlightReport } from "./powered-flight-report";

const VEHICLES = ["side-booster-1", "side-booster-2", "center-core"] as const;

function eventSeconds(name: string): number {
  const event = PLAN.events.find((candidate) => candidate.name === name);
  if (event === undefined) throw new Error(`No "${name}" in the plan.`);
  return event.missionClockSeconds;
}

const built = (plan: TrajectoryPlan = PLAN) =>
  VEHICLES.map((id) => buildPlannedTrajectory(plan, PROFILE, id));

function vehicle(trajectories: readonly Trajectory[], id: string): Trajectory {
  const found = trajectories.find(({ vehicleId }) => vehicleId === id);
  if (found === undefined) throw new Error(`No trajectory for "${id}".`);
  return found;
}

/** Each Falcon Heavy bound the boosters must meet, by name, and whether met. */
function boosterBounds(plan: TrajectoryPlan): Map<string, boolean> {
  const results = sideBoosterChecks(plan, PROFILE);
  const core = poweredFlightReport(
    plan,
    PROFILE,
    buildPlannedTrajectory(plan, PROFILE, "center-core"),
  );
  results.set(
    "the center core and second stage to its cutoff",
    withinRange(
      core.poweredStretches[3],
      FALCON_HEAVY_BOUNDS.centerCoreAfterSeparation,
    ),
  );
  return results;
}

const unmet = (results: Map<string, boolean>) =>
  [...results].filter(([, met]) => !met).map(([name]) => name);

describe("NROL-97's trajectories", () => {
  test("meet the acceptance bar for the side boosters and the center core, also read back from their file", () => {
    const trajectories = built();
    const readBack = parseTrajectoryFile(
      serializeTrajectoryFile({ events: carriedEvents(PLAN), trajectories }),
    ).trajectories;
    for (const id of VEHICLES) {
      const facts = plannedTrajectoryFacts(PLAN, PROFILE, id);
      expect(
        plannedTrajectoryViolations(vehicle(trajectories, id), facts),
        id,
      ).toEqual([]);
      expect(
        plannedTrajectoryViolations(vehicle(readBack, id), facts),
        id,
      ).toEqual([]);
    }
  });

  test("fly the vehicles together until they separate", () => {
    const [sideBooster1, sideBooster2, centerCore] = built();
    if (
      sideBooster1 === undefined ||
      sideBooster2 === undefined ||
      centerCore === undefined
    ) {
      throw new Error("A vehicle was not built.");
    }
    const separation = eventSeconds("side-booster-separation");
    expect(
      coincidenceViolations(sideBooster1, sideBooster2, separation),
    ).toEqual([]);
    expect(coincidenceViolations(sideBooster1, centerCore, separation)).toEqual(
      [],
    );
  });

  test("end where their sources stop following them, with no target orbit and no trajectory for the second stage, a known limit", () => {
    const ends = built().map((trajectory) => {
      const last = trajectory.phases.at(-1);
      return [last?.endEvent, last?.points.at(-1)?.missionClockSeconds];
    });
    expect(ends).toEqual([
      ["landing", eventSeconds("landing")],
      ["landing", eventSeconds("landing")],
      ["stage-separation", eventSeconds("stage-separation")],
    ]);
    // No source gives the second stage's orbit, so the record gives none,
    // and the stage no planned end point, and nothing is built for it.
    expect(PLAN).not.toHaveProperty("targetOrbit");
    expect(() => buildPlannedTrajectory(PLAN, PROFILE, "upper-stage")).toThrow(
      RangeError,
    );
  });

  test("mark approximate every point the estimated heading shapes: all but the pad and the landing zones", () => {
    // The record gives the heading as an estimate with a range, which marks
    // approximate every point it moves: the shared climb, the center core,
    // and the side boosters' flight back. The pad, where every trajectory
    // starts, and a landing zone, where a side booster ends, are exact
    // whatever the heading (packages/flight-model/README.md, "NROL-97").
    const exact = built().map((trajectory) =>
      trajectory.phases.flatMap(({ points }) =>
        points
          .filter(({ label }) => !label.approximate)
          .map(({ missionClockSeconds }) => missionClockSeconds),
      ),
    );
    expect(exact).toEqual([
      [0, eventSeconds("landing")],
      [0, eventSeconds("landing")],
      [0],
    ]);
  });
});

describe("what NROL-97's trajectories ask of the engines", () => {
  test("meet every Falcon Heavy bound on the boosters at the estimated heading", () => {
    const results = boosterBounds(PLAN);
    expect(unmet(results)).toEqual([]);
    expect(results.size).toBe(25);
  });

  test("meet the acceptance bar across the northeast quadrant, while the bounds hold only from about 11° to 81° of it, a known limit", () => {
    // The heading is an estimate, the quadrant's middle, 45°, of the only
    // direction a source gives, "north-easterly". Every heading in the
    // quadrant builds every vehicle and meets the bar; outside about 11°
    // to 81°, the side boosters' 3 s from their cutoff to their separation,
    // a path between given states, falls below its bound. That the bar is
    // met across the quadrant is lasting; the headings at which the bounds
    // are shown to fail, 5° and 85°, are a pin of the model's limit, not a
    // bar, to be changed when the climb's states or the bounds change.
    for (const azimuthDeg of [1, 89]) {
      const plan = planHeadingDeg(azimuthDeg);
      for (const [index, trajectory] of built(plan).entries()) {
        const id = VEHICLES[index] ?? "";
        expect(
          plannedTrajectoryViolations(
            trajectory,
            plannedTrajectoryFacts(plan, PROFILE, id),
          ),
          `${id} at ${String(azimuthDeg)}°`,
        ).toEqual([]);
      }
    }
    expect(unmet(boosterBounds(planHeadingDeg(11.5)))).toEqual([]);
    expect(unmet(boosterBounds(planHeadingDeg(81)))).toEqual([]);
    for (const azimuthDeg of [5, 85]) {
      expect(unmet(boosterBounds(planHeadingDeg(azimuthDeg)))).toEqual([
        "side-booster-1: the side boosters' cutoff to their separation",
        "side-booster-2: the side boosters' cutoff to their separation",
      ]);
    }
  });
});
