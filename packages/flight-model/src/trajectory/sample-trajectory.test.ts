import { describe, expect, test } from "vitest";
import {
  WGS84_EARTH_ROTATION_RATE_RAD_PER_S,
  WGS84_GM_M3_PER_S2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "../geometry/wgs84";
import { distance } from "../geometry/vector";
import { missionClockSeconds } from "../mission-clock";
import {
  BOOSTER,
  PREDICTED,
  SHIP,
  SHIP_ORBIT_ALTITUDE_M,
  withPhase,
  withPoint,
} from "../testing/synthetic-mission";
import { sampleTrajectory, trajectorySpan } from "./sample-trajectory";
import type { PositionLabel } from "./trajectory";

const ORBIT_RADIUS_M = WGS84_SEMI_MAJOR_AXIS_M + SHIP_ORBIT_ALTITUDE_M;

describe("sampling a trajectory", () => {
  test("interpolates between points by the cubic Hermite rule", () => {
    // The booster climbs at 20 m/s² with points every 10 s, so at 25 s it is
    // at 10 × 25² = 6250 m, rising at 500 m/s. A straight line between the
    // points at 20 and 30 s would put it at 6500 m.
    const sample = sampleTrajectory(BOOSTER, 25);
    expect(sample?.altitudeM).toBeCloseTo(6250, 6);
    expect(sample?.groundRelativeSpeedMPerS).toBeCloseTo(500, 6);

    // With velocities that disagree with the positions, the rule still
    // gives the one cubic through both: from rest at 0 m to rest at 1000 m
    // over 10 s, it is at 1000 × (3s² − 2s³) = 156.25 m at s = 0.25, moving
    // at 1000 × (6s − 6s²) / 10 s = 112.5 m/s.
    const twoPoints = withPhase(BOOSTER, 0, (phase) => ({
      ...phase,
      points: [
        { ...at(0, 0), label: PREDICTED },
        { ...at(10, 1000), label: PREDICTED },
      ],
    }));
    const between = sampleTrajectory(twoPoints, 2.5);
    expect(between?.altitudeM).toBeCloseTo(156.25, 6);
    expect(between?.groundRelativeSpeedMPerS).toBeCloseTo(112.5, 6);
  });

  test("takes the phase that begins at a boundary, and is silent outside", () => {
    expect(sampleTrajectory(BOOSTER, 99.9)?.phase.name).toBe("ascent");
    expect(sampleTrajectory(BOOSTER, 100)?.phase.name).toBe("coast");

    const landed = sampleTrajectory(BOOSTER, 400);
    expect(landed?.phase.name).toBe("landing");
    expect(landed?.altitudeM).toBeCloseTo(0, 6);
    expect(landed?.groundRelativeSpeedMPerS).toBe(0);

    expect(trajectorySpan(BOOSTER)).toEqual({
      startMissionClockSeconds: 0,
      endMissionClockSeconds: 400,
    });
    expect(sampleTrajectory(BOOSTER, -0.001)).toBeUndefined();
    expect(sampleTrajectory(BOOSTER, 400.001)).toBeUndefined();
    expect(() => sampleTrajectory(BOOSTER, Number.NaN)).toThrow(RangeError);
  });

  test("gives altitude and ground speed in an inertial phase", () => {
    // Twenty minutes after Starship Flight 15's T-zero, placed on the
    // mission clock as the browser will do it.
    const tZeroMs = Date.parse("2026-11-13T22:47:36Z");
    const twentyMinutesIn = missionClockSeconds({
      instantMs: Date.parse("2026-11-13T23:07:36Z"),
      tZeroMs,
    });
    expect(twentyMinutesIn).toBe(1200);
    expect(() =>
      missionClockSeconds({ instantMs: Number.NaN, tZeroMs }),
    ).toThrow(RangeError);

    // On a circular equatorial orbit the ground speed is the orbital speed
    // √(μ/r) less the ground's own eastward speed ωr.
    const orbitalSpeedMPerS = Math.sqrt(WGS84_GM_M3_PER_S2 / ORBIT_RADIUS_M);
    const groundSpeedMPerS =
      orbitalSpeedMPerS - WGS84_EARTH_ROTATION_RATE_RAD_PER_S * ORBIT_RADIUS_M;

    const sample = sampleTrajectory(SHIP, twentyMinutesIn);
    expect(sample?.phase.frame).toBe("earth-centered-inertial");
    // Points 60 s apart on a circle: Hermite is within a meter.
    expect(sample?.altitudeM).toBeCloseTo(SHIP_ORBIT_ALTITUDE_M, 0);
    expect(sample?.groundRelativeSpeedMPerS).toBeCloseTo(groundSpeedMPerS, 1);
    expect(sample?.inertialSpeedMPerS).toBeCloseTo(orbitalSpeedMPerS, 1);
  });

  test("is continuous where an Earth-fixed phase hands over to an inertial one", () => {
    // The ship's Earth-fixed ascent ends at 600 s, where its inertial orbit
    // begins. A millisecond either side, it has moved about 7 m.
    const before = sampleTrajectory(SHIP, 599.999);
    const boundary = sampleTrajectory(SHIP, 600);
    const after = sampleTrajectory(SHIP, 600.001);
    expect(before?.phase.frame).toBe("earth-fixed");
    expect(boundary?.phase.frame).toBe("earth-centered-inertial");
    for (const sample of [before, after]) {
      if (sample === undefined || boundary === undefined) {
        throw new Error("expected samples either side of the boundary");
      }
      expect(
        distance(sample.earthFixed.positionM, boundary.earthFixed.positionM),
      ).toBeLessThan(10);
      expect(
        distance(
          sample.earthFixed.velocityMPerS,
          boundary.earthFixed.velocityMPerS,
        ),
      ).toBeLessThan(0.05);
      expect(sample.inertialSpeedMPerS).toBeCloseTo(
        Math.sqrt(WGS84_GM_M3_PER_S2 / ORBIT_RADIUS_M),
        1,
      );
    }
  });

  test("labels a position between points no better than either", () => {
    const measuredMs = Date.parse("2026-11-14T03:00:00Z");
    const tracked: PositionLabel = {
      kind: "Tracked",
      approximate: false,
      lastMeasurementMs: measuredMs,
    };
    const trackedLaterApproximate: PositionLabel = {
      kind: "Tracked",
      approximate: true,
      lastMeasurementMs: measuredMs + 60_000,
    };
    const labeled = withPhase(BOOSTER, 1, (phase) =>
      withPoint(
        withPoint(
          withPoint(phase, 0, (point) => ({ ...point, label: tracked })),
          1,
          (point) => ({ ...point, label: trackedLaterApproximate }),
        ),
        2,
        (point) => ({ ...point, label: PREDICTED }),
      ),
    );

    expect(sampleTrajectory(labeled, 100)?.label).toEqual(tracked);
    expect(sampleTrajectory(labeled, 105)?.label).toEqual(
      trackedLaterApproximate,
    );
    expect(sampleTrajectory(labeled, 115)?.label).toEqual({
      kind: "Predicted",
      approximate: true,
    });
  });
});

/** A point at rest at an altitude over the booster's pad. */
function at(missionClockSeconds: number, altitudeM: number) {
  return {
    missionClockSeconds,
    positionM: [WGS84_SEMI_MAJOR_AXIS_M + altitudeM, 0, 0] as const,
    velocityMPerS: [0, 0, 0] as const,
  };
}
