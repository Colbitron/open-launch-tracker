// The flight model's permanent tests for Starship Flight 15's booster: its
// trajectory, built from the data files, meets the acceptance bar as
// planned and as changed by its hand correction, before and after a round
// trip through the trajectory file (docs/spec/flight-model.md); and a rocket
// could fly it, as far as its powered flight report can tell.

import { describe, expect, test } from "vitest";
import {
  correctedTrajectoryViolations,
  plannedTrajectoryViolations,
} from "../acceptance/acceptance-bar";
import { carriedEvents } from "../plan/mission-plan";
import {
  edited,
  MISSION_RECORD,
  PLAN,
  PROFILE,
  readPlan,
} from "../testing/flight-15";
import type { Trajectory } from "../trajectory/trajectory";
import {
  trajectorySpan,
  sampleTrajectory,
} from "../trajectory/sample-trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildCorrectedTrajectory,
  buildPlannedTrajectory,
  correctedTrajectoryFacts,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import { ACCEPTANCE_TOLERANCES } from "../acceptance/tolerances";
import { flyUnpoweredStretch } from "./flight";
import { geodeticFromEarthFixed } from "../geometry/geodesy";
import type { Vector3 } from "../geometry/vector";
import type { MissionPlan } from "../plan/mission-plan";
import {
  earthFixedPositionInLaunchPlane,
  launchPlaneCoordinates,
} from "./launch-plane";
import { stretchesWithStarts, vehicleTimeline } from "./vehicle-timeline";
import type { PoweredFlightReport } from "./powered-flight-report";
import { coincidenceViolations } from "../acceptance/coincidence";
import {
  FINAL_APPROACH_HEIGHT_M,
  poweredFlightReport,
} from "./powered-flight-report";

/** Standard gravity, for bounds given in g. */
const G_MPER_S2 = 9.806_65;

/**
 * Bounds on what the trajectory may ask of the booster's engines, with
 * reasons. They catch a profile edit that makes the flight unflyable; a
 * flight that is merely unusual but flyable passes.
 */
const FLYABLE = {
  /**
   * The least thrust of any powered stretch: just under what holds the
   * vehicle up, 1 g, which a landing burn ends near; the margin covers a
   * burn that ends still braking a little or just under hover.
   */
  smallestThrustMPerS2: 0.95 * G_MPER_S2,
  /**
   * The most: about 6 g, above Super Heavy's hardest burn here, the
   * boostback at about 4.6 g, and below what its structure is likely to be
   * built for.
   */
  largestThrustMPerS2: 6 * G_MPER_S2,
  /**
   * How far a landing burn's thrust may lean from vertical: the booster
   * steers by gimbaling its engines and leaning, by a modest angle; the
   * profile's aim is chosen to need no more than this.
   */
  largestLandingTiltRad: (20 * Math.PI) / 180,
  /** How much a landing burn's thrust may rise between samples 0.1 s apart. */
  landingThrustRiseMPerS2: 0.01 * G_MPER_S2,
  /** How far the final descent may sink below its end: a meter. */
  dipBelowEndM: 1,
} as const;

/**
 * How a catch's final approach must look, below 100 m above the catch
 * point (`FINAL_APPROACH_HEIGHT_M`): the sideways travel done above it, the
 * booster coming down within a few meters of the catch point's vertical,
 * hardly moving sideways and nearly upright, as a returning Super Heavy is
 * seen to.
 */
const CATCH_APPROACH = {
  largestOffsetM: 5,
  largestSidewaysSpeedMPerS: 2,
  largestTiltRad: (5 * Math.PI) / 180,
} as const;

/**
 * Where the shore lies from Pad 2 along the launch direction, how well that
 * is known, and how far beyond it the corrected end must lie.
 */
const SHORE = {
  /**
   * About 806 m from Pad 2 along the 107.5° bearing, measured on
   * OpenStreetMap's coastline, with moderate
   * confidence; see the mission record's end point.
   */
  distanceFromPadM: 806,
  /** The pad's own position is uncertain by about 30 m (data/sites.json). */
  padUncertaintyM: 30,
  /**
   * How far beyond the shoreline reading and the pad's uncertainty the
   * corrected end must lie: a kilometer, many times what the shoreline
   * reading, the pad's position and the tide on a shallow beach could move
   * (tens of meters each), so that no plausible error puts the end ashore.
   * The reports support only "offshore, near Starbase", so this is a bound
   * on the estimate's side, not a claim about where the booster came down.
   */
  marginM: 1_000,
} as const;

/**
 * The most thrust a hover may take: a little above 1 g, which holds the
 * booster up; the planned burn ends at 1.04 g, still braking a little.
 */
const HOVER_THRUST_AT_MOST_MPER_S2 = 1.1 * G_MPER_S2;

/** The published time of one of the booster's events. */
function eventSeconds(name: string): number {
  return (
    PLAN.events.find(
      (event) => event.name === name && event.vehicleIds.includes("booster"),
    )?.missionClockSeconds ?? Number.NaN
  );
}

/** When a trajectory's boostback burn ends: its cut-off. */
function cutOffOf(trajectory: Trajectory): number {
  return (
    trajectory.phases.find((phase) => phase.name === "boostback")?.points.at(-1)
      ?.missionClockSeconds ?? Number.NaN
  );
}

/**
 * Flight 15's plan with the booster's corrected end point moved to where a
 * boostback burn cut off at `cutOff` brings it down: the plan's path at
 * that moment, a fall to the landing burn, and the plan's landing-burn
 * move along the launch direction back from there.
 */
function withEndForCutOff(planned: Trajectory, cutOff: number): MissionPlan {
  const plane = {
    launchPad: PLAN.launchSite.position,
    azimuthRad: PLAN.launchDirection.azimuthGroundRelativeRad,
  };
  const landingBurnStart = eventSeconds("landing-burn-start");
  const along = (positionM: Vector3 | undefined) =>
    launchPlaneCoordinates(
      plane,
      positionM ?? [Number.NaN, Number.NaN, Number.NaN],
    ).downrangeDistanceM;
  const aimed = stretchesWithStarts(
    vehicleTimeline(PLAN, PROFILE, "booster", { through: "end" }),
  ).find(({ stretch }) => stretch.kind === "powered-aiming")?.stretch;
  const from = sampleTrajectory(planned, cutOff);
  if (from === undefined || aimed?.kind !== "powered-aiming") {
    throw new Error("No planned state or aimed burn.");
  }
  const fallen = flyUnpoweredStretch(
    "coast",
    { missionClockSeconds: cutOff, earthFixed: from.earthFixed },
    landingBurnStart,
    aimed.fall.ballisticCoefficientKgPerM2,
    { startEvent: "boostback-burn-start", endEvent: "landing-burn-start" },
  ).end.earthFixed.positionM;
  const plannedMove =
    along(sampleTrajectory(planned, landingBurnStart)?.earthFixed.positionM) -
    along(
      sampleTrajectory(planned, trajectorySpan(planned).endMissionClockSeconds)
        ?.earthFixed.positionM,
    );
  const end = geodeticFromEarthFixed(
    earthFixedPositionInLaunchPlane(plane, {
      altitudeM: 0,
      downrangeDistanceM: along(fallen) - plannedMove,
    }),
  );
  return readPlan(
    edited(MISSION_RECORD, "flown.handCorrections[0].endPoint", (point) => ({
      ...(point as object),
      latitudeDeg: (end.latitudeRad * 180) / Math.PI,
      longitudeDeg: (end.longitudeRad * 180) / Math.PI,
    })),
  );
}

function expectFlyable(report: PoweredFlightReport): void {
  for (const stretch of report.poweredStretches) {
    const what = `${stretch.phaseName} from ${String(stretch.startMissionClockSeconds)} s`;
    expect(stretch.smallestThrustMPerS2, what).toBeGreaterThanOrEqual(
      FLYABLE.smallestThrustMPerS2,
    );
    expect(stretch.largestThrustMPerS2, what).toBeLessThanOrEqual(
      FLYABLE.largestThrustMPerS2,
    );
  }
  const landing = report.poweredStretches.at(-1);
  expect(landing?.phaseName).toBe("landing");
  expect(landing?.largestTiltRad).toBeLessThanOrEqual(
    FLYABLE.largestLandingTiltRad,
  );
  // Strongest at ignition, on many engines, then falling as they shut down.
  const thrusts =
    landing?.samples.map(({ thrustMPerS2 }) => thrustMPerS2) ?? [];
  const largestRise = Math.max(
    ...thrusts.slice(1).map((thrust, index) => thrust - (thrusts[index] ?? 0)),
  );
  expect(largestRise).toBeLessThanOrEqual(FLYABLE.landingThrustRiseMPerS2);
  expect(report.finalDescentDipM).toBeLessThanOrEqual(FLYABLE.dipBelowEndM);
}

/** The trajectory as a reader gets it back from the published file. */
function roundTripped(trajectory: Trajectory): Trajectory {
  const file = serializeTrajectoryFile({
    events: carriedEvents(PLAN),
    trajectories: [trajectory],
  });
  const [readBack] = parseTrajectoryFile(file).trajectories;
  if (readBack === undefined) throw new Error("The file lost the trajectory.");
  return readBack;
}

describe("Starship Flight 15's booster", () => {
  // Built in each test, so that a profile the builder refuses fails there.
  const planned = () => buildPlannedTrajectory(PLAN, PROFILE, "booster");
  const corrected = () => buildCorrectedTrajectory(PLAN, PROFILE, "booster");

  test("as planned, meets the acceptance bar, also read back from its file", () => {
    const facts = plannedTrajectoryFacts(PLAN, PROFILE, "booster");
    expect(plannedTrajectoryViolations(planned(), facts)).toEqual([]);
    expect(plannedTrajectoryViolations(roundTripped(planned()), facts)).toEqual(
      [],
    );
  });

  test("as corrected, meets the bar for a hand correction, also read back from its file", () => {
    const facts = correctedTrajectoryFacts(PLAN, "booster");
    expect(correctedTrajectoryViolations(corrected(), facts)).toEqual([]);
    expect(
      correctedTrajectoryViolations(roundTripped(corrected()), facts),
    ).toEqual([]);
  });

  test("as planned, is flyable: thrust within bounds, landing burn falling and near vertical", () => {
    expectFlyable(poweredFlightReport(PLAN, PROFILE, planned()));
  });

  test.each([
    { which: "planned", build: planned },
    { which: "corrected", build: corrected },
  ])(
    "as $which, comes down the last 100 m close to vertical, slowly and upright",
    ({ build }) => {
      const { finalApproach } = poweredFlightReport(PLAN, PROFILE, build());
      expect(finalApproach.belowHeightM).toBe(FINAL_APPROACH_HEIGHT_M);
      expect(finalApproach.largestOffsetM).toBeLessThanOrEqual(
        CATCH_APPROACH.largestOffsetM,
      );
      expect(finalApproach.largestSidewaysSpeedMPerS).toBeLessThanOrEqual(
        CATCH_APPROACH.largestSidewaysSpeedMPerS,
      );
      expect(finalApproach.largestTiltRad).toBeLessThanOrEqual(
        CATCH_APPROACH.largestTiltRad,
      );
    },
  );

  test("as corrected, is the plan point for point until its boostback burn ends early, flown as planned until then, and approximate after", () => {
    const [correction] = PLAN.handCorrections;
    expect(correction?.departsAtEvent).toBe("boostback-burn-start");
    expect(correction?.burnEndsEarly).toBeDefined();
    const asPlanned = planned();
    const asCorrected = corrected();
    const cutOff = cutOffOf(asCorrected);
    // Early: inside the burn's published span, not at either end.
    expect(cutOff).toBeGreaterThan(eventSeconds("boostback-burn-start"));
    expect(cutOff).toBeLessThan(eventSeconds("boostback-burn-end"));
    expect(coincidenceViolations(asPlanned, asCorrected, cutOff)).toEqual([]);
    // Point for point, not only within the coincidence tolerances: the
    // plan's own points before the cut-off, and the plan's path at it.
    const pointsBefore = (trajectory: Trajectory) =>
      trajectory.phases.flatMap((phase) =>
        phase.points.filter((point) => point.missionClockSeconds < cutOff),
      );
    expect(pointsBefore(asCorrected)).toEqual(pointsBefore(asPlanned));
    const atCutOff = sampleTrajectory(asCorrected, cutOff)?.earthFixed;
    const plannedAtCutOff = sampleTrajectory(asPlanned, cutOff)?.earthFixed;
    [0, 1, 2].forEach((axis) => {
      expect(atCutOff?.positionM[axis]).toBeCloseTo(
        plannedAtCutOff?.positionM[axis] ?? Number.NaN,
        3,
      );
      expect(atCutOff?.velocityMPerS[axis]).toBeCloseTo(
        plannedAtCutOff?.velocityMPerS[axis] ?? Number.NaN,
        3,
      );
    });
    // Its thrust, and where it points, are the planned burn's until then.
    const boostback = (trajectory: Trajectory) =>
      poweredFlightReport(PLAN, PROFILE, trajectory).poweredStretches.find(
        ({ phaseName }) => phaseName === "boostback",
      );
    const plannedBurn = boostback(asPlanned);
    const correctedBurn = boostback(asCorrected);
    expect(correctedBurn?.endMissionClockSeconds).toBe(cutOff);
    expect(correctedBurn?.thrustAtStartMPerS2).toBeCloseTo(
      plannedBurn?.thrustAtStartMPerS2 ?? Number.NaN,
      3,
    );
    expect(correctedBurn?.largestThrustMPerS2).toBeLessThanOrEqual(
      (plannedBurn?.largestThrustMPerS2 ?? Number.NaN) + 1e-3,
    );
    expect(correctedBurn?.largestTiltRad).toBeCloseTo(
      plannedBurn?.largestTiltRad ?? Number.NaN,
      3,
    );
    const points = asCorrected.phases.flatMap((phase) => phase.points);
    expect(
      points
        .filter((point) => point.missionClockSeconds <= cutOff)
        .some((point) => point.label.approximate),
    ).toBe(false);
    const after = points.filter((point) => point.missionClockSeconds > cutOff);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((point) => point.label.approximate)).toBe(true);

    // A cut-off solved within a millisecond after one of the burn's own
    // points, at T+180 s, still builds a trajectory the bar accepts: the
    // file would write the two as one time, so that point is left out.
    const forced = withEndForCutOff(asPlanned, 180.0003);
    expect(
      correctedTrajectoryViolations(
        buildCorrectedTrajectory(forced, PROFILE, "booster"),
        correctedTrajectoryFacts(forced, "booster"),
      ),
    ).toEqual([]);
  });

  test("as corrected, falls unpowered from the cut-off to the landing burn", () => {
    const trajectory = corrected();
    const cutOff = cutOffOf(trajectory);
    const landingBurnStart = eventSeconds("landing-burn-start");
    const from = sampleTrajectory(trajectory, cutOff);
    const aimed = stretchesWithStarts(
      vehicleTimeline(PLAN, PROFILE, "booster", { through: "end" }),
    ).find(({ stretch }) => stretch.kind === "powered-aiming")?.stretch;
    if (from === undefined || aimed?.kind !== "powered-aiming") {
      throw new Error("No cut-off state or aimed burn.");
    }
    // Gravity and drag alone, flown afresh from the cut-off, land where the
    // trajectory has the booster when its landing burn starts.
    const fallen = flyUnpoweredStretch(
      "coast",
      { missionClockSeconds: cutOff, earthFixed: from.earthFixed },
      landingBurnStart,
      aimed.fall.ballisticCoefficientKgPerM2,
      { startEvent: "boostback-burn-start", endEvent: "landing-burn-start" },
    ).end.earthFixed.positionM;
    const there = sampleTrajectory(trajectory, landingBurnStart)?.earthFixed
      .positionM;
    const apart = Math.hypot(
      ...[0, 1, 2].map(
        (axis) => (there?.[axis] ?? Number.NaN) - (fallen[axis] ?? Number.NaN),
      ),
    );
    expect(apart).toBeLessThanOrEqual(1);
  });

  test("as corrected, is flyable by the planned burn's bounds, comes down at sea short of the tower, and ends hovering at the surface", () => {
    const trajectory = corrected();
    const report = poweredFlightReport(PLAN, PROFILE, trajectory);
    expectFlyable(report);
    const plane = {
      launchPad: PLAN.launchSite.position,
      azimuthRad: PLAN.launchDirection.azimuthGroundRelativeRad,
    };
    const along = (built: Trajectory, seconds: number) =>
      launchPlaneCoordinates(
        plane,
        sampleTrajectory(built, seconds)?.earthFixed.positionM ?? [
          Number.NaN,
          Number.NaN,
          Number.NaN,
        ],
      ).downrangeDistanceM;
    const endSeconds = trajectorySpan(trajectory).endMissionClockSeconds;
    // At sea, well beyond the shore, and so short of the tower.
    expect(along(trajectory, endSeconds)).toBeGreaterThan(
      SHORE.distanceFromPadM + SHORE.padUncertaintyM + SHORE.marginM,
    );
    // The fall, not the landing burn, takes it out there: the landing burn
    // moves it along the launch direction as far as the planned one does,
    // within a meter.
    const landingBurnStart = eventSeconds("landing-burn-start");
    const travel = (built: Trajectory) =>
      along(built, trajectorySpan(built).endMissionClockSeconds) -
      along(built, landingBurnStart);
    expect(Math.abs(travel(trajectory) - travel(planned()))).toBeLessThan(1);
    // A hover: at rest, on thrust about what holds it up.
    const end = sampleTrajectory(trajectory, endSeconds);
    expect(
      Math.hypot(...(end?.earthFixed.velocityMPerS ?? [Number.NaN])),
    ).toBeLessThanOrEqual(ACCEPTANCE_TOLERANCES.atRestMPerS);
    expect(
      report.poweredStretches.at(-1)?.thrustAtEndMPerS2,
    ).toBeLessThanOrEqual(HOVER_THRUST_AT_MOST_MPER_S2);
  });
});
