// A flown mission's second stage flown to its own payloads' measured orbit:
// sl-10-42's record, corrected from an invented measured orbit near its
// Wikipedia altitude, and a measured orbit too long after T-zero refused.

import { describe, expect, test } from "vitest";
import { readMissionPlan } from "../plan/read-mission-plan";
import { parseMissionFile } from "../published-files/mission-file/parse";
import { readMissionDisplay } from "../publishing/mission-display";
import { FIRST_REVISIONS, publishMission } from "../publishing/publish-mission";
import { EVENT_CATALOG, SITES } from "../testing/flight-15";
import { MISSION_RECORD, PROFILE } from "../testing/sl-10-42";
import {
  correctOrbitFromMeasurement,
  MEASURED_ORBIT_MAX_EPOCH_AGE_MS,
} from "./correct-orbit";

const DEGREE = Math.PI / 180;
const HOUR_MS = 3_600_000;
const references = {
  eventCatalog: EVENT_CATALOG,
  sites: SITES,
  profiles: [PROFILE],
};
const plan = readMissionPlan(MISSION_RECORD, references);
/** Invented: near the record's 279 km, as first sets of a Starlink launch might give. */
const measured = (epochAfterTZeroMs: number) => ({
  launchDesignator: "2026-157",
  orbit: {
    perigeeAltitudeM: 276_204.4,
    apogeeAltitudeM: 284_911.6,
    inclinationRad: 53.158 * DEGREE,
  },
  ascendingNodeRightAscensionRad: 1,
  epochMs: plan.tZeroMs + epochAfterTZeroMs,
  elementSetCount: 29,
});
const facts = (epochAfterTZeroMs: number) => ({
  measured: measured(epochAfterTZeroMs),
  launchDesignator: "2026-157",
  publishedAtMs: plan.tZeroMs + 5 * 24 * HOUR_MS,
});

describe("correctOrbitFromMeasurement", () => {
  test("replaces the second stage's target orbit with the payloads' measured one, keeps the direction, builds it, and stays Predicted", () => {
    const result = correctOrbitFromMeasurement(
      { record: MISSION_RECORD, plan },
      facts(20 * HOUR_MS),
      references,
    );
    if (!result.corrected) throw new Error(result.report.message);
    expect(result.plan.targetOrbit).toEqual({
      perigeeAltitudeM: 276_204,
      apogeeAltitudeM: 284_912,
      inclinationRad: 53.16 * DEGREE,
    });
    expect(result.plan.launchDirection).toEqual(plan.launchDirection);
    const { targetOrbit } = result.record as {
      targetOrbit: {
        measuredOrbit: unknown;
        correctedFrom: { perigeeAltitudeM: number };
      };
    };
    expect(targetOrbit.measuredOrbit).toMatchObject({
      by: "celestrak",
      source:
        "https://celestrak.org/NORAD/elements/gp-first.php?INTDES=2026-157&FORMAT=CSV",
      credit:
        "Orbit data from the US Space Force via CelesTrak (celestrak.org).",
      elementSetCount: 29,
    });
    expect(targetOrbit.correctedFrom.perigeeAltitudeM).toBe(279_000);
    expect(result.report.code).toBe("orbit-corrected-from-measurement");

    const published = publishMission(
      {
        missionId: "sl-10-42",
        plan: result.plan,
        display: result.display,
        profile: PROFILE,
      },
      { publishedAtMs: facts(0).publishedAtMs, revisions: FIRST_REVISIONS },
    );
    expect(
      parseMissionFile(published.files[1].text).orbitFromMeasurement,
    ).toEqual({
      by: "celestrak",
      epochMs: plan.tZeroMs + 20 * HOUR_MS,
    });
    const labels = published.trajectories.trajectories.flatMap((trajectory) =>
      trajectory.phases.flatMap((phase) =>
        phase.points.map(({ label }) => label.kind),
      ),
    );
    expect(new Set(labels)).toEqual(new Set(["Predicted"]));
    // The record as it was publishes no such key.
    const before = publishMission(
      {
        missionId: "sl-10-42",
        plan,
        display: readMissionDisplay(MISSION_RECORD, plan),
        profile: PROFILE,
      },
      { publishedAtMs: facts(0).publishedAtMs, revisions: FIRST_REVISIONS },
    );
    expect(before.files[1].text).not.toContain("orbitFromMeasurement");
  }, 30_000);

  test("refuses, and leaves the record to its caller, sets whose epoch is past the bound, or a mission not yet flown", () => {
    const late = correctOrbitFromMeasurement(
      { record: MISSION_RECORD, plan },
      facts(MEASURED_ORBIT_MAX_EPOCH_AGE_MS + HOUR_MS),
      references,
    );
    expect(late.corrected).toBe(false);
    expect(late.report.message).toContain("MEASURED_ORBIT_MAX_EPOCH_AGE_MS");
    const early = correctOrbitFromMeasurement(
      { record: MISSION_RECORD, plan },
      { ...facts(20 * HOUR_MS), publishedAtMs: plan.tZeroMs - 1 },
      references,
    );
    expect(early).toMatchObject({
      corrected: false,
      report: { code: "orbit-not-corrected" },
    });
  });
});
