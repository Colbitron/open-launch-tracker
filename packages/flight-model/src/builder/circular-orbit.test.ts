// An upper stage put on a circular or nearly circular target orbit, on the
// invented two-stage rocket of `testing/synthetic-rocket.ts`: a target
// whose perigee and apogee are one altitude, as a source that gives an
// orbit as a single altitude, such as a Starlink group's, does, or a few
// kilometers apart. From where this rocket's burn into orbit ends, no
// orbit of the target's size is less spread than about 281.8 by 288.2 km
// (`solveInsertion`): a target inside that floor could not be solved for
// at all, and is now flown to the least eccentric orbit of its size and
// inclination, and says so; a target outside it is still flown to exactly.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { ACCEPTANCE_TOLERANCES } from "../acceptance/tolerances";
import { inertialFromEarthFixed } from "../geometry/frames";
import { carriedEvents, trajectoryPlan } from "../plan/mission-plan";
import { edited } from "../testing/flight-15";
import {
  readSyntheticPlan,
  readSyntheticProfile,
  syntheticRecord,
} from "../testing/synthetic-rocket";
import type { Trajectory } from "../trajectory/trajectory";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildPlannedTrajectory,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import { eccentricityAcrossRadiusM, meanElements } from "./orbit-flight";
import {
  INSERTION_MATCH_M,
  poweredFlightReport,
} from "./powered-flight-report";

/**
 * The invented rocket's 280 by 290 km target, made circular or nearly so,
 * in kilometers. All but the last lie inside the floor; the last lies just
 * outside it.
 */
const TARGETS = [
  { perigeeKm: 285, apogeeKm: 285, flownTo: "least-eccentric" },
  { perigeeKm: 285, apogeeKm: 285.0001, flownTo: "least-eccentric" },
  { perigeeKm: 283, apogeeKm: 287, flownTo: "least-eccentric" },
  { perigeeKm: 281.5, apogeeKm: 288.5, flownTo: "target" },
] as const;

function planFor(perigeeKm: number, apogeeKm: number) {
  return trajectoryPlan(
    readSyntheticPlan(
      edited(syntheticRecord(), "targetOrbit", (orbit) => ({
        ...(orbit as object),
        perigeeAltitudeM: perigeeKm * 1000,
        apogeeAltitudeM: apogeeKm * 1000,
      })),
    ),
  );
}

/** Where the trajectory's burn into orbit ends, by the plan's event. */
function insertionEnd(
  plan: ReturnType<typeof planFor>,
  trajectory: Trajectory,
): number {
  const endEvent = trajectory.phases.find(
    ({ name }) => name === "insertion burn",
  )?.endEvent;
  return (
    plan.events.find(
      ({ name, vehicleIds }) =>
        name === endEvent && vehicleIds.includes(trajectory.vehicleId),
    )?.missionClockSeconds ?? Number.NaN
  );
}

describe.each(TARGETS)(
  "an upper stage put on a $perigeeKm by $apogeeKm km target",
  ({ perigeeKm, apogeeKm, flownTo }) => {
    const plan = planFor(perigeeKm, apogeeKm);
    const profile = readSyntheticProfile();
    const built = buildPlannedTrajectory(plan, profile, "upper-stage");

    test("builds, and meets the bar as built and after the file", () => {
      const facts = plannedTrajectoryFacts(plan, profile, "upper-stage");
      expect(plannedTrajectoryViolations(built, facts)).toEqual([]);
      const [readBack] = parseTrajectoryFile(
        serializeTrajectoryFile({
          events: carriedEvents(plan),
          trajectories: [built],
        }),
      ).trajectories;
      expect(readBack).toBeDefined();
      if (readBack === undefined) return;
      expect(plannedTrajectoryViolations(readBack, facts)).toEqual([]);
    });

    test(`is flown to the ${flownTo === "target" ? "target itself" : "least eccentric orbit of the target's size and inclination"}, and the report says so`, () => {
      const endSeconds = insertionEnd(plan, built);
      const after = sampleTrajectory(built, endSeconds);
      expect(after).toBeDefined();
      if (after === undefined) return;
      const state = inertialFromEarthFixed(after.earthFixed, endSeconds);
      const elements = meanElements(state);
      expect(elements).toBeDefined();
      if (elements === undefined) return;
      const { orbit } = elements;
      const targetM = { perigee: perigeeKm * 1000, apogee: apogeeKm * 1000 };
      // Its size and inclination are the target's, as the solve holds them,
      // to a meter and a microradian.
      expect(
        Math.abs(
          (orbit.perigeeAltitudeM + orbit.apogeeAltitudeM) / 2 -
            (targetM.perigee + targetM.apogee) / 2,
        ),
      ).toBeLessThan(1);
      expect(
        Math.abs(
          orbit.inclinationRad -
            (plan.targetOrbit?.inclinationRad ?? Number.NaN),
        ),
      ).toBeLessThan(1e-6);
      const [insertion] = poweredFlightReport(plan, profile, built).insertions;
      expect(insertion?.endMissionClockSeconds).toBe(endSeconds);
      expect(insertion?.flownTo).toBe(flownTo);
      if (flownTo === "target") {
        expect(Math.abs(orbit.perigeeAltitudeM - targetM.perigee)).toBeLessThan(
          1,
        );
        expect(Math.abs(orbit.apogeeAltitudeM - targetM.apogee)).toBeLessThan(
          1,
        );
        return;
      }
      // Least eccentric: the mean eccentricity vector has no part across
      // the radius at the burn's end, so the burn ends at an apsis, to the
      // solve's meter; and the orbit is more spread than the target, which
      // lay inside the floor, though well within the bar's tolerance.
      expect(Math.abs(eccentricityAcrossRadiusM(state, elements))).toBeLessThan(
        1,
      );
      expect(
        Math.abs(insertion?.eccentricityAcrossRadiusM ?? NaN),
      ).toBeLessThan(INSERTION_MATCH_M);
      expect(orbit.apogeeAltitudeM - orbit.perigeeAltitudeM).toBeGreaterThan(
        targetM.apogee - targetM.perigee,
      );
      expect(orbit.perigeeAltitudeM).toBeLessThan(targetM.perigee);
      expect(orbit.apogeeAltitudeM).toBeGreaterThan(targetM.apogee);
      expect(orbit.apogeeAltitudeM - orbit.perigeeAltitudeM).toBeLessThan(
        ACCEPTANCE_TOLERANCES.orbitAltitudeM,
      );
    });
  },
);
