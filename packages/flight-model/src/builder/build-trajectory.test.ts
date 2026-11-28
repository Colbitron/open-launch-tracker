// What the trajectory builder guarantees, beyond the acceptance bar.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { coincidenceViolations } from "../acceptance/coincidence";
import type { MissionPlan } from "../plan/mission-plan";
import { carriedEventsOf } from "../plan/mission-plan";
import {
  edited,
  MISSION_RECORD,
  PLAN,
  PROFILE,
  readPlan,
} from "../testing/flight-15";
import type { Trajectory } from "../trajectory/trajectory";
import {
  buildPlannedTrajectory,
  buildTrajectoryUntilSeparation,
  plannedTrajectoryFacts,
} from "./build-trajectory";

/** Every phase boundary that carries an event, by event name, with its time. */
function boundaryTimes(trajectory: Trajectory): ReadonlyMap<string, number[]> {
  const times = new Map<string, number[]>();
  for (const phase of trajectory.phases) {
    const ends = [
      [phase.startEvent, phase.points[0]?.missionClockSeconds],
      [phase.endEvent, phase.points.at(-1)?.missionClockSeconds],
    ] as const;
    for (const [event, time] of ends) {
      if (event !== undefined && time !== undefined) {
        times.set(event, [...(times.get(event) ?? []), time]);
      }
    }
  }
  return times;
}

/** Flight 15's record with some events at other times, for one vehicle. */
function withTimes(
  record: unknown,
  vehicleId: string,
  times: Readonly<Record<string, number>>,
): unknown {
  return edited(record, "events", (events) =>
    (events as readonly Record<string, unknown>[]).map((event) => {
      const time = times[String(event.name)];
      const concerns = (event.vehicleIds as readonly string[]).includes(
        vehicleId,
      );
      return time === undefined || !concerns
        ? event
        : { ...event, missionClockSeconds: time };
    }),
  );
}

/**
 * Another mission of the same kind as Flight 15. The booster: boostback
 * 4 s longer, landing burn 1 s longer. The ship: a target orbit 25 km
 * higher, 289 by 302 km; engine cutoff 20 s later; the insertion burn 30 s
 * later; a shorter deployment; and its return 430 s later, as the higher
 * orbit's longer period, about 30 s more a revolution over some 14, would
 * have it planned, with the entry and landing burn at the same times
 * relative to the deorbit burn. The hand correction, which fits Flight 15
 * only, is left out.
 */
function planWithOtherTimes(): MissionPlan {
  const booster = withTimes(MISSION_RECORD, "booster", {
    "main-engine-cutoff": 140,
    "hot-staging": 142,
    "boostback-burn-start": 147,
    "boostback-burn-end": 187,
    "landing-burn-start": 372,
    catch: 398,
  });
  const returnTimes = Object.fromEntries(
    (
      MISSION_RECORD as {
        events: readonly {
          name: string;
          vehicleIds: readonly string[];
          missionClockSeconds: number;
        }[];
      }
    ).events
      .filter(
        ({ name, vehicleIds, missionClockSeconds }) =>
          vehicleIds.includes("ship") &&
          missionClockSeconds >= 77_757 &&
          name !== "hot-staging",
      )
      .map(({ name, missionClockSeconds }) => [
        name,
        missionClockSeconds + 430,
      ]),
  );
  const ship = withTimes(booster, "ship", {
    "hot-staging": 142,
    "second-engine-cutoff-1": 509,
    "orbital-insertion-burn-start": 1600,
    "orbital-insertion-burn-end": 1620,
    "deployment-start": 2150,
    "deployment-end": 4500,
    ...returnTimes,
  });
  const higher = edited(ship, "targetOrbit", (orbit) => ({
    ...(orbit as Record<string, unknown>),
    perigeeAltitudeM: 289_000,
    apogeeAltitudeM: 302_000,
  }));
  return readPlan(edited(higher, "flown", () => ({})));
}

/**
 * Flight 15's plan as for a mission with no payload: no payload batch and
 * no deployment, so the ship coasts from its insertion to its deorbit burn
 * in one phase.
 */
function planWithNoDeployment(): MissionPlan {
  const withoutBatch = edited(MISSION_RECORD, "vehicles", (vehicles) =>
    (vehicles as readonly { id: string }[]).filter(
      ({ id }) => id !== "payload-batch",
    ),
  );
  return readPlan(
    edited(withoutBatch, "events", (events) =>
      (events as readonly { name: string }[]).filter(
        ({ name }) => !name.startsWith("deployment-"),
      ),
    ),
  );
}

describe("the trajectory builder", () => {
  // Heavy: each case builds whole trajectories, about 1.8 s alone, and
  // vitest's default 5 s fails under load from parallel checks.
  test.each([
    { mission: "Flight 15", plan: () => PLAN, vehicles: ["booster", "ship"] },
    {
      mission: "another mission's times",
      plan: planWithOtherTimes,
      vehicles: ["booster", "ship"],
    },
    {
      mission: "no deployment",
      plan: planWithNoDeployment,
      vehicles: ["ship"],
    },
  ])(
    "puts every event the vehicle carries at its published time, exactly: $mission",
    ({ plan: planOf, vehicles }) => {
      const plan = planOf();
      for (const vehicleId of vehicles) {
        const trajectory = buildPlannedTrajectory(plan, PROFILE, vehicleId);
        const boundaries = boundaryTimes(trajectory);
        const carried = carriedEventsOf(plan, vehicleId);
        expect([...boundaries.keys()].toSorted()).toEqual(
          carried.map(({ name }) => name).toSorted(),
        );
        for (const event of carried) {
          for (const time of boundaries.get(event.name) ?? []) {
            expect(time).toBe(event.missionClockSeconds);
          }
        }
        expect(
          plannedTrajectoryViolations(
            trajectory,
            plannedTrajectoryFacts(plan, PROFILE, vehicleId),
          ),
        ).toEqual([]);
      }
    },
    30_000,
  );

  test("gives vehicles flying together the same path until they separate", () => {
    const booster = buildPlannedTrajectory(PLAN, PROFILE, "booster");
    const ship = buildTrajectoryUntilSeparation(PLAN, PROFILE, "ship");
    const hotStaging = PLAN.events.find(({ name }) => name === "hot-staging");
    expect(ship.phases.at(-1)?.endEvent).toBe("hot-staging");
    expect(
      coincidenceViolations(
        booster,
        ship,
        hotStaging?.missionClockSeconds ?? Number.NaN,
      ),
    ).toEqual([]);
    // The ship carries its own events only: it flies through the booster's
    // main engine cutoff within one phase.
    expect([...boundaryTimes(ship).keys()]).toEqual([
      "liftoff",
      "max-q",
      "hot-staging",
    ]);
  });
});
