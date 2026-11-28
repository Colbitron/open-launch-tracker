// The flight model's permanent tests for Starship Flight 15's ship: its
// trajectory, built from the data files, meets the acceptance bar before
// and after a round trip through the trajectory file (docs/spec/flight-model.md),
// flies with the booster until hot staging, is on the target orbit through
// its coast, and a ship could fly it, as far as its powered flight report
// can tell: engines that could give each burn's thrust, a burn out of orbit
// straight back, an entry where the plan puts it, a glide within a crew's
// limits that never climbs, and a catch.

import { describe, expect, test } from "vitest";
import { plannedTrajectoryViolations } from "../acceptance/acceptance-bar";
import { coincidenceViolations } from "../acceptance/coincidence";
import { inertialFromEarthFixed } from "../geometry/frames";
import {
  eastNorthUpFromEarthFixedVelocity,
  geodeticFromEarthFixed,
} from "../geometry/geodesy";
import type { CartesianState } from "../geometry/vector";
import { add, cross, dot, length, scale } from "../geometry/vector";
import { WGS84_GM_M3_PER_S2, WGS84_SEMI_MAJOR_AXIS_M } from "../geometry/wgs84";
import { carriedEvents } from "../plan/mission-plan";
import { PLAN, PROFILE } from "../testing/flight-15";
import type { Trajectory } from "../trajectory/trajectory";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import {
  buildPlannedTrajectory,
  plannedTrajectoryFacts,
} from "./build-trajectory";
import type {
  PoweredFlightReport,
  PoweredStretchReport,
} from "./powered-flight-report";
import {
  FINAL_APPROACH_HEIGHT_M,
  poweredFlightReport,
} from "./powered-flight-report";

/** Standard gravity, for bounds given in g. */
const G_MPER_S2 = 9.806_65;
const DEG = Math.PI / 180;

/**
 * What one of the ship's sea-level Raptors can give a returning ship, as
 * an acceleration: from one at its least throttle on the heaviest ship to
 * one at full thrust on the lightest. Thrust from 2.26 MN (Raptor 2, about
 * 230 tf) to 2.75 MN (Raptor 3, about 280 tf), the least throttle about
 * 40 %, and the ship with the propellant for its landing burn from about
 * 120 to 220 t: the figures here are from general knowledge and are not
 * confirmed.
 *
 * The bounds allow each part of the landing burn separately; no one mass
 * meets all three. With a Raptor of 2.26 MN, three engines at 40 % giving
 * the 12.9 m/s² just before the change to two need a ship of about 210 t
 * or more, and one engine giving the 12.0 m/s² at the catch needs one of
 * about 188 t or less. The engine counts are the operator's published
 * events; the thrust is the model's.
 */
const ONE_ENGINE_ON_RETURN_MPER_S2 = {
  min: (0.4 * 2.26e6) / 220e3,
  max: 2.75e6 / 120e3,
} as const;

/**
 * Bounds on what the trajectory may ask of the ship's engines, with
 * reasons. They catch a profile edit that makes the flight unflyable; a
 * flight that is merely unusual but flyable passes.
 */
const FLYABLE = {
  /**
   * The least thrust of any powered stretch: under half a g only if the
   * burn is the one into orbit, on vacuum engines with the ship still
   * carrying its payload; 0.4 g leaves room for that.
   */
  smallestThrustMPerS2: 0.4 * G_MPER_S2,
  /**
   * The most: 4 g, above the ceiling to which the ship's engines throttle
   * near the end of its ascent and above a landing burn on three engines.
   */
  largestThrustMPerS2: 4 * G_MPER_S2,
  /**
   * The ascent's thrust at hot staging: the ship's engines lit on a full
   * ship, about 1,800 t of engines' thrust on about as many metric tons of ship
   * (see the profile), 0.8 to 1.2 g.
   */
  ascentThrustAtStartMPerS2: { min: 0.8 * G_MPER_S2, max: 1.2 * G_MPER_S2 },
  /**
   * How much the ascent's thrust grows by its end: at least twofold, as a
   * ship burning most of its mass lightens.
   */
  ascentThrustGrowth: 2,
  /**
   * How far the burn into orbit may turn the orbit's plane, as a share of
   * its change of velocity: the ascent ends on the target's inclination, so
   * the burn only raises the orbit.
   */
  insertionAcrossPlaneShare: 0.05,
  /**
   * How far the burn out of orbit may point from straight back: 2°, as it
   * holds the direction of the velocity at its start while the velocity
   * turns by about 0.7° over a ten-second burn.
   */
  deorbitFromStraightBackRad: 2 * DEG,
  /**
   * The burn out of orbit's change of velocity: 30 to 150 m/s, enough to
   * bring a low orbit's perigee into the atmosphere and no more than a
   * return from it needs.
   */
  deorbitVelocityChangeMPerS: { min: 30, max: 150 },
  /**
   * How far the landing burn's thrust may lean from vertical: as the
   * booster's, since the ship falls belly first nearly vertically by then
   * and steers by gimbaling.
   */
  largestLandingTiltRad: 20 * DEG,
  /**
   * How much the landing burn's thrust may rise between samples 0.1 s
   * apart: it falls, from three engines to two to one.
   */
  landingThrustRiseMPerS2: 0.01 * G_MPER_S2,
  /** How far the final descent may sink below its end: a meter. */
  dipBelowEndM: 1,
} as const;

/**
 * The engines lit in each part of the landing burn, between the events
 * that name them.
 */
const LANDING_ENGINES = [
  { from: "landing-burn-start", to: "landing-burn-engines-3-to-2", count: 3 },
  {
    from: "landing-burn-engines-3-to-2",
    to: "landing-burn-engines-2-to-1",
    count: 2,
  },
  { from: "landing-burn-engines-2-to-1", to: "catch", count: 1 },
] as const;

/** How the catch's final approach must look: as the booster's. */
const CATCH_APPROACH = {
  largestOffsetM: 5,
  largestSidewaysSpeedMPerS: 2,
  largestTiltRad: 5 * DEG,
} as const;

/**
 * Where the published entry event must find the ship. SpaceX's "entry"
 * marks where the air starts to slow the ship from the highest speed of
 * its fall (Flights 3 and 4's reported highest speeds came at 85 and
 * 89 km), not a fixed interface altitude.
 */
const ENTRY = {
  /**
   * How far below the fall's highest speed: 0.2 %, about 15 m/s, as the air
   * has only just begun to slow the ship.
   */
  belowPeakSpeedShare: 0.002,
  altitudeM: { min: 80_000, max: 100_000 },
  /** Descending, gently, as a ship from low orbit enters. */
  flightPathAngleRad: { min: -1 * DEG, max: -0.1 * DEG },
} as const;

/** Bounds on the glide back through the atmosphere, with reasons. */
const GLIDE = {
  /**
   * The most the air may slow the ship: 3 g, to which the Space Shuttle
   * held its ascent for its crew, and which a ship meant to carry people
   * one day must respect on entry too.
   */
  largestDecelerationMPerS2: 3 * G_MPER_S2,
  /**
   * The lowest the peak may be: 30 km. A glide on lift slows most in the
   * upper stratosphere; a ship still near orbital speed lower down has
   * dived rather than glided.
   */
  lowestPeakAltitudeM: 30_000,
  /**
   * The Mach number the ship is near when the plan says it is transonic,
   * slowing through the speed of sound.
   */
  transonicMach: { min: 0.8, max: 1.2 },
} as const;

/**
 * How close the coast's mean orbit must be to the target: 4 km in perigee
 * and apogee, less than the 6.5 km by which a circular orbit at the
 * target's mean altitude would miss either, and 0.05° in inclination.
 * The target is a mean orbit, from a mean motion; the osculating orbit
 * swings by about ±8 km about it as Earth's oblateness pulls on the ship,
 * so the test averages over a revolution.
 */
const MEAN_ORBIT = {
  altitudeM: 4_000,
  inclinationRad: 0.05 * DEG,
} as const;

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

function eventSeconds(name: string): number {
  const event = PLAN.events.find(
    (candidate) =>
      candidate.name === name && candidate.vehicleIds.includes("ship"),
  );
  return event?.missionClockSeconds ?? Number.NaN;
}

function earthFixedAt(trajectory: Trajectory, seconds: number) {
  const sample = sampleTrajectory(trajectory, seconds);
  if (sample === undefined)
    throw new Error(`No position at ${String(seconds)} s.`);
  return sample.earthFixed;
}

function inertialAt(trajectory: Trajectory, seconds: number): CartesianState {
  return inertialFromEarthFixed(earthFixedAt(trajectory, seconds), seconds);
}

/**
 * The mean orbit over one revolution from a time: the osculating
 * semi-major axis and eccentricity vector averaged over a minute's samples,
 * which takes out the swings of a revolution, and the averaged
 * inclination.
 */
function meanOrbit(trajectory: Trajectory, fromSeconds: number) {
  const mu = WGS84_GM_M3_PER_S2;
  let semiMajorAxisM = 0;
  let eccentricity: readonly [number, number, number] = [0, 0, 0];
  let inclinationRad = 0;
  let count = 0;
  const periodSeconds = 5_395;
  for (let t = fromSeconds; t < fromSeconds + periodSeconds; t += 60) {
    const { positionM, velocityMPerS } = inertialAt(trajectory, t);
    const radiusM = length(positionM);
    const speed = length(velocityMPerS);
    const momentum = cross(positionM, velocityMPerS);
    semiMajorAxisM += 1 / (2 / radiusM - (speed * speed) / mu);
    eccentricity = add(
      eccentricity,
      add(
        scale(positionM, (speed * speed) / mu - 1 / radiusM),
        scale(velocityMPerS, -dot(positionM, velocityMPerS) / mu),
      ),
    );
    inclinationRad += Math.acos(momentum[2] / length(momentum));
    count += 1;
  }
  const a = semiMajorAxisM / count;
  const e = length(eccentricity) / count;
  return {
    perigeeAltitudeM: a * (1 - e) - WGS84_SEMI_MAJOR_AXIS_M,
    apogeeAltitudeM: a * (1 + e) - WGS84_SEMI_MAJOR_AXIS_M,
    inclinationRad: inclinationRad / count,
  };
}

function stretchNamed(
  report: PoweredFlightReport,
  phaseName: string,
): PoweredStretchReport {
  const stretch = report.poweredStretches.find(
    (candidate) => candidate.phaseName === phaseName,
  );
  if (stretch === undefined) throw new Error(`No "${phaseName}" stretch.`);
  return stretch;
}

// Heavy: the test that first asks for the ship's trajectory builds it, about
// 1.8 s alone, and vitest's default 5 s fails under load from parallel checks.
describe("Starship Flight 15's ship", () => {
  // Built once, on first use, so that a profile the builder refuses fails
  // the test that first asks for it; a build takes a few seconds.
  let built: Trajectory | undefined;
  const planned = () =>
    (built ??= buildPlannedTrajectory(PLAN, PROFILE, "ship"));
  let reported: PoweredFlightReport | undefined;
  const report = () =>
    (reported ??= poweredFlightReport(PLAN, PROFILE, planned()));

  test("as planned, meets the acceptance bar, also read back from its file", () => {
    const facts = plannedTrajectoryFacts(PLAN, PROFILE, "ship");
    expect(plannedTrajectoryViolations(planned(), facts)).toEqual([]);
    expect(plannedTrajectoryViolations(roundTripped(planned()), facts)).toEqual(
      [],
    );
  });

  test("coincides with the booster until hot staging", () => {
    expect(
      coincidenceViolations(
        buildPlannedTrajectory(PLAN, PROFILE, "booster"),
        planned(),
        eventSeconds("hot-staging"),
      ),
    ).toEqual([]);
  });

  test.each([
    {
      when: "after its insertion burn",
      event: "orbital-insertion-burn-end",
      offset: 0,
    },
    {
      when: "before its deorbit burn",
      event: "deorbit-burn-start",
      offset: -5_400,
    },
  ])(
    "is on the target orbit, averaged over a revolution $when",
    ({ event, offset }) => {
      const orbit = meanOrbit(planned(), eventSeconds(event) + offset);
      const target = PLAN.targetOrbit;
      if (target === undefined) throw new Error("Flight 15 has no target.");
      expect(
        Math.abs(orbit.perigeeAltitudeM - target.perigeeAltitudeM),
      ).toBeLessThanOrEqual(MEAN_ORBIT.altitudeM);
      expect(
        Math.abs(orbit.apogeeAltitudeM - target.apogeeAltitudeM),
      ).toBeLessThanOrEqual(MEAN_ORBIT.altitudeM);
      expect(
        Math.abs(orbit.inclinationRad - target.inclinationRad),
      ).toBeLessThanOrEqual(MEAN_ORBIT.inclinationRad);
    },
  );

  test("is flyable: thrust within bounds in every powered stretch, growing on the climb to orbit, and an insertion burn along its velocity", () => {
    for (const stretch of report().poweredStretches) {
      const what = `${stretch.phaseName} from ${String(stretch.startMissionClockSeconds)} s`;
      expect(stretch.smallestThrustMPerS2, what).toBeGreaterThanOrEqual(
        FLYABLE.smallestThrustMPerS2,
      );
      expect(stretch.largestThrustMPerS2, what).toBeLessThanOrEqual(
        FLYABLE.largestThrustMPerS2,
      );
    }

    // The climb to orbit, on thrust that grows as the ship burns its
    // propellant.
    const ascent = report().poweredStretches.find(
      (stretch) =>
        stretch.startMissionClockSeconds === eventSeconds("hot-staging"),
    );
    const start = ascent?.thrustAtStartMPerS2 ?? Number.NaN;
    expect(start, "ascent thrust at start").toBeGreaterThanOrEqual(
      FLYABLE.ascentThrustAtStartMPerS2.min,
    );
    expect(start, "ascent thrust at start").toBeLessThanOrEqual(
      FLYABLE.ascentThrustAtStartMPerS2.max,
    );
    expect(
      ascent?.thrustAtEndMPerS2,
      "ascent thrust at end",
    ).toBeGreaterThanOrEqual(FLYABLE.ascentThrustGrowth * start);

    // The insertion burn, along the ship's velocity, not across its plane.
    const insertion = stretchNamed(report(), "insertion burn");
    expect(
      insertion.acrossPlaneVelocityChangeMPerS,
      "insertion burn across the plane",
    ).toBeLessThanOrEqual(
      FLYABLE.insertionAcrossPlaneShare * insertion.velocityChangeMPerS,
    );
  });

  test("burns out of orbit straight back, by a modest change of velocity, on one engine", () => {
    const deorbit = stretchNamed(report(), "deorbit burn");
    expect(deorbit.smallestAngleFromVelocityRad).toBeGreaterThanOrEqual(
      Math.PI - FLYABLE.deorbitFromStraightBackRad,
    );
    expect(deorbit.velocityChangeMPerS).toBeGreaterThanOrEqual(
      FLYABLE.deorbitVelocityChangeMPerS.min,
    );
    expect(deorbit.velocityChangeMPerS).toBeLessThanOrEqual(
      FLYABLE.deorbitVelocityChangeMPerS.max,
    );
    expect(deorbit.smallestThrustMPerS2).toBeGreaterThanOrEqual(
      ONE_ENGINE_ON_RETURN_MPER_S2.min,
    );
    expect(deorbit.largestThrustMPerS2).toBeLessThanOrEqual(
      ONE_ENGINE_ON_RETURN_MPER_S2.max,
    );
  });

  test("never climbs after its deorbit burn", () => {
    let previousM = Infinity;
    let largestRiseM = 0;
    for (
      let t = eventSeconds("deorbit-burn-end");
      t <= eventSeconds("catch");
      t += 1
    ) {
      const altitudeM = geodeticFromEarthFixed(
        earthFixedAt(planned(), t).positionM,
      ).altitudeM;
      largestRiseM = Math.max(largestRiseM, altitudeM - previousM);
      previousM = altitudeM;
    }
    expect(largestRiseM).toBeLessThanOrEqual(0);
  });

  test("meets the air at the published entry, just past the fall's highest speed", () => {
    let peakMPerS = 0;
    for (
      let t = eventSeconds("deorbit-burn-end");
      t <= eventSeconds("entry");
      t += 1
    ) {
      peakMPerS = Math.max(
        peakMPerS,
        length(earthFixedAt(planned(), t).velocityMPerS),
      );
    }
    const entry = earthFixedAt(planned(), eventSeconds("entry"));
    const place = geodeticFromEarthFixed(entry.positionM);
    const speedMPerS = length(entry.velocityMPerS);
    const climb = Math.asin(
      eastNorthUpFromEarthFixedVelocity(entry.velocityMPerS, place)[2] /
        speedMPerS,
    );
    expect(speedMPerS).toBeGreaterThanOrEqual(
      (1 - ENTRY.belowPeakSpeedShare) * peakMPerS,
    );
    expect(place.altitudeM).toBeGreaterThanOrEqual(ENTRY.altitudeM.min);
    expect(place.altitudeM).toBeLessThanOrEqual(ENTRY.altitudeM.max);
    expect(climb).toBeGreaterThanOrEqual(ENTRY.flightPathAngleRad.min);
    expect(climb).toBeLessThanOrEqual(ENTRY.flightPathAngleRad.max);
  });

  test("glides home within a crew's limits, slowing through sound when the plan says", () => {
    const [glide, ...others] = report().glides;
    expect(others).toEqual([]);
    expect(glide?.peakDecelerationMPerS2).toBeLessThanOrEqual(
      GLIDE.largestDecelerationMPerS2,
    );
    expect(glide?.peakDecelerationAltitudeM).toBeGreaterThanOrEqual(
      GLIDE.lowestPeakAltitudeM,
    );
    const machAt = (name: string) =>
      glide?.samples.find(
        ({ missionClockSeconds }) => missionClockSeconds === eventSeconds(name),
      )?.machNumber ?? Number.NaN;
    expect(machAt("transonic")).toBeGreaterThanOrEqual(GLIDE.transonicMach.min);
    expect(machAt("transonic")).toBeLessThanOrEqual(GLIDE.transonicMach.max);
    expect(machAt("subsonic")).toBeLessThan(1);
  });

  test("lands on thrust its engines could give, falling, near vertical and on the catch", () => {
    const landing = stretchNamed(report(), "landing");
    expect(landing.largestTiltRad).toBeLessThanOrEqual(
      FLYABLE.largestLandingTiltRad,
    );
    const thrusts = landing.samples.map(({ thrustMPerS2 }) => thrustMPerS2);
    const largestRise = Math.max(
      ...thrusts
        .slice(1)
        .map((thrust, index) => thrust - (thrusts[index] ?? 0)),
    );
    expect(largestRise).toBeLessThanOrEqual(FLYABLE.landingThrustRiseMPerS2);
    for (const { from, to, count } of LANDING_ENGINES) {
      const part = landing.samples.filter(
        ({ missionClockSeconds }) =>
          missionClockSeconds >= eventSeconds(from) &&
          missionClockSeconds <= eventSeconds(to),
      );
      for (const { thrustMPerS2, missionClockSeconds } of part) {
        const what = `${String(count)} engines at ${String(missionClockSeconds)} s`;
        expect(thrustMPerS2, what).toBeGreaterThanOrEqual(
          count * ONE_ENGINE_ON_RETURN_MPER_S2.min,
        );
        expect(thrustMPerS2, what).toBeLessThanOrEqual(
          count * ONE_ENGINE_ON_RETURN_MPER_S2.max,
        );
      }
    }
    expect(report().finalDescentDipM).toBeLessThanOrEqual(FLYABLE.dipBelowEndM);
    const { finalApproach } = report();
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
  });
}, 30_000);
