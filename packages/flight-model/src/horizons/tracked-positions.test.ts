// Permanent tests of Roman's Tracked positions (packages/flight-model/
// README.md, "Roman's Tracked positions"): the data folder's file holds
// Earth's orientation as the four reads of the Moon give it, digit for
// digit; the year of the last measurement; and what publishing Roman with
// them gives, and refuses.

import { describe, expect, test } from "vitest";
import trackedJson from "../../../../data/tracked-positions/roman.json";
import { readMissionDisplay } from "../publishing/mission-display";
import {
  FIRST_REVISIONS,
  publishMission,
  PublishingError,
} from "../publishing/publish-mission";
import { readPlan } from "../testing/flight-15";
import { MISSION_RECORD, PROFILE as ROMAN_PROFILE } from "../testing/roman";
import { geodeticFromEarthFixed } from "../geometry/geodesy";
import { distance } from "../geometry/vector";
import { expectRefusal } from "../testing/expect-refusal";
import {
  sampleTrajectory,
  trajectorySpan,
} from "../trajectory/sample-trajectory";
import {
  MOON_FROM_LONGITUDE_0_LATITUDE_0,
  MOON_FROM_LONGITUDE_90_LATITUDE_0,
  MOON_FROM_NORTH_POLE,
  MOON_GEOCENTRIC,
} from "./fixtures/moon-at-roman-t-zero";
import { earthOrientationFromMoonVectors } from "./icrf";
import type { HorizonsVectorTable } from "./parse-vectors";
import { parseHorizonsVectors } from "./parse-vectors";
import type { TrackedPositions } from "./tracked-positions";
import { lastMeasurementMsOf, readTrackedPositions } from "./tracked-positions";

const TRACKED = readTrackedPositions(trackedJson);
const PLAN = readPlan(MISSION_RECORD);
/**
 * Each test that publishes Roman takes 2 to 4 s on a fast Mac, so the
 * default 5 s is short when the machine is busy.
 */
const PUBLISHING_TIMEOUT_MS = 30_000;
const DISPLAY = readMissionDisplay(MISSION_RECORD, PLAN);
// After Roman's T-zero, kept Active by the settings file.
const PUBLISHED_AT_MS = Date.UTC(2026, 10, 18);

const publish = (trackedPositions: TrackedPositions) =>
  publishMission(
    {
      missionId: "roman",
      plan: PLAN,
      display: DISPLAY,
      profile: ROMAN_PROFILE,
      lifecycleOverride: { kind: "keep-active" },
      trackedPositions,
    },
    { publishedAtMs: PUBLISHED_AT_MS, revisions: FIRST_REVISIONS },
  );

describe("Roman's Tracked positions", () => {
  test("hold Earth's orientation at T-zero exactly as the four reads of the Moon give it", () => {
    const derived = earthOrientationFromMoonVectors({
      geocentric: parseHorizonsVectors(MOON_GEOCENTRIC),
      fromLongitude0Latitude0: parseHorizonsVectors(
        MOON_FROM_LONGITUDE_0_LATITUDE_0,
      ),
      fromLongitude90Latitude0: parseHorizonsVectors(
        MOON_FROM_LONGITUDE_90_LATITUDE_0,
      ),
      fromNorthPole: parseHorizonsVectors(MOON_FROM_NORTH_POLE),
    });
    expect(TRACKED.orientationAtTZero).toEqual(derived);
    expect(TRACKED.orientationAtTZero.instantMs).toBe(PLAN.tZeroMs);
  });

  test("date the last measurement in the revision's year, or the year before where the day would fall after it", () => {
    const header = (revised: string, month: number, day: number) =>
      ({
        revised,
        lastTrackingData: { month, day },
      }) as unknown as HorizonsVectorTable;
    expect(lastMeasurementMsOf(header("Nov 10, 2026", 11, 8))).toBe(
      Date.UTC(2026, 10, 8),
    );
    expect(lastMeasurementMsOf(header("Jan 2, 2027", 12, 30))).toBe(
      Date.UTC(2026, 11, 30),
    );
    expect(TRACKED).toMatchObject({ lastMeasurementMs: Date.UTC(2026, 10, 8) });
  });

  test(
    "publish Roman Followed, with one Tracked coast from its deployment, Horizons' first state flown back to it, and the rest of the mission as before",
    () => {
      const published = publish(TRACKED);
      expect(published.mission.vehicles.at(-1)).toEqual({
        id: "roman-space-telescope",
        kind: "payload",
        name: "Roman Space Telescope",
        followed: true,
      });
      const [roman, ...others] =
        published.trajectories.trajectories.toReversed();
      expect(roman?.vehicleId).toBe("roman-space-telescope");
      expect(
        roman?.phases.map(({ name, frame, startEvent }) => [
          name,
          frame,
          startEvent,
        ]),
      ).toEqual([["coast", "earth-centered-inertial", "deployment"]]);
      const points = roman?.phases[0]?.points ?? [];
      expect(points).toHaveLength(TRACKED.states.length + 1);
      expect(points.every(({ label }) => label.kind === "Tracked")).toBe(true);
      // The deployment, T+00:31:31, then Horizons' first state, 11:58:00 UTC.
      expect(points.slice(0, 2).map((p) => p.missionClockSeconds)).toEqual([
        1891, 1916,
      ]);
      const stage = others.find(({ vehicleId }) => vehicleId === "upper-stage");
      expect(stage && trajectorySpan(stage).endMissionClockSeconds).toBe(1891);
      // Where the record's comparison put Roman flown back to the deployment
      // (flown.asFlownComparison.atDeployment): 0.33° N, 34.87° E, 728.6 km,
      // 89.4 km from the stage.
      const atDeployment = roman && sampleTrajectory(roman, 1891);
      const stageEnd = stage && sampleTrajectory(stage, 1891);
      if (atDeployment === undefined || stageEnd === undefined) {
        throw new Error("no position at the deployment");
      }
      const place = geodeticFromEarthFixed(atDeployment.earthFixed.positionM);
      expect((place.latitudeRad * 180) / Math.PI).toBeCloseTo(0.33, 2);
      expect((place.longitudeRad * 180) / Math.PI).toBeCloseTo(34.87, 2);
      expect(place.altitudeM / 1000).toBeCloseTo(728.6, 1);
      expect(
        distance(
          atDeployment.earthFixed.positionM,
          stageEnd.earthFixed.positionM,
        ) / 1000,
      ).toBeCloseTo(89.4, 1);
      // The record offers the L2 center, which the mission file carries.
      expect(published.mission.viewCenters).toEqual(["sun-earth-l2"]);
      // Roman's record states no arrival, so none is published; a made-up
      // one, for this test only, is published on the followed payload.
      expect(DISPLAY.arrivals.size).toBe(0);
      const arrivesAtMs = Date.parse("2026-11-29T00:00:00Z");
      const withArrival = publishMission(
        {
          missionId: "roman",
          plan: PLAN,
          display: {
            ...DISPLAY,
            arrivals: new Map([
              [
                "roman-space-telescope",
                { instantMs: arrivesAtMs, source: "made up for this test" },
              ],
            ]),
          },
          profile: ROMAN_PROFILE,
          lifecycleOverride: { kind: "keep-active" },
          trackedPositions: TRACKED,
        },
        { publishedAtMs: PUBLISHED_AT_MS, revisions: FIRST_REVISIONS },
      );
      expect(withArrival.mission.vehicles.at(-1)).toMatchObject({
        followed: true,
        arrivesAtMs,
      });
      // One outside the path, here after the end of the tables, is refused.
      expect(() =>
        publishMission(
          {
            missionId: "roman",
            plan: PLAN,
            display: {
              ...DISPLAY,
              arrivals: new Map([
                [
                  "roman-space-telescope",
                  {
                    instantMs: Date.parse("2027-02-01T00:00:00Z"),
                    source: "made up for this test",
                  },
                ],
              ]),
            },
            profile: ROMAN_PROFILE,
            lifecycleOverride: { kind: "keep-active" },
            trackedPositions: TRACKED,
          },
          { publishedAtMs: PUBLISHED_AT_MS, revisions: FIRST_REVISIONS },
        ),
      ).toThrow(/falls outside its trajectory/);
      // Without them, Roman is as it was: not followed, with no trajectory,
      // and no L2 center, which would draw no path.
      const without = publishMission(
        {
          missionId: "roman",
          plan: PLAN,
          display: DISPLAY,
          profile: ROMAN_PROFILE,
          lifecycleOverride: { kind: "keep-active" },
        },
        { publishedAtMs: PUBLISHED_AT_MS, revisions: FIRST_REVISIONS },
      );
      expect(without.mission.viewCenters).toBeUndefined();
      expect(without.trajectories.trajectories).toEqual(others.toReversed());
      expect(published.status.lifecycleState).toBe("Active");
    },
    PUBLISHING_TIMEOUT_MS,
  );

  test("read a payload's stated arrival from the record, and refuse one on a booster or without a source", () => {
    const record = MISSION_RECORD as { vehicles: Record<string, unknown>[] };
    const withArrival = (index: number, arrival: unknown) => ({
      ...record,
      vehicles: record.vehicles.map((vehicle, at) =>
        at === index ? { ...vehicle, arrival } : vehicle,
      ),
    });
    const roman = record.vehicles.findIndex(
      ({ id }) => id === "roman-space-telescope",
    );
    const stated = {
      instantUtc: "2026-11-29T00:00:00Z",
      source: "made up for this test",
    };
    expect(
      readMissionDisplay(withArrival(roman, stated), PLAN).arrivals.get(
        "roman-space-telescope",
      ),
    ).toEqual({
      instantMs: Date.parse("2026-11-29T00:00:00Z"),
      source: "made up for this test",
    });
    expect(() => readMissionDisplay(withArrival(0, stated), PLAN)).toThrow(
      /only a payload's arrival/,
    );
    expect(() =>
      readMissionDisplay(
        withArrival(roman, { instantUtc: stated.instantUtc }),
        PLAN,
      ),
    ).toThrow(/source/);
  });

  test(
    "are refused for another mission, another payload, another T-zero, a start before the deployment, too long after it or far from the stage, positions under the surface, a measurement after publishing, or axes not at right angles",
    () => {
      // Roman's positions give a last measurement, and no as-flown source.
      type Measured = Extract<TrackedPositions, { lastMeasurementMs: number }>;
      const measured = TRACKED as Measured;
      const refused = (changed: Partial<Measured>, message: RegExp) => {
        expect(() => publish({ ...measured, ...changed })).toThrow(
          PublishingError,
        );
        expect(() => publish({ ...measured, ...changed })).toThrow(message);
      };
      refused({ missionId: "nrol97" }, /of mission "nrol97"/);
      refused({ vehicleId: "upper-stage" }, /only a mission's single payload/);
      refused(
        {
          orientationAtTZero: {
            ...TRACKED.orientationAtTZero,
            instantMs: PLAN.tZeroMs + 1000,
          },
        },
        /not of .*T-zero/,
      );
      const [first, ...rest] = TRACKED.states;
      if (first === undefined) throw new Error("no state");
      refused(
        {
          states: [{ ...first, instantMs: PLAN.tZeroMs + 1890_000 }, ...rest],
        },
        /before its deployment/,
      );
      // Kilometers read as meters: every point inside Earth.
      refused(
        {
          states: TRACKED.states.map((state) => ({
            ...state,
            positionM: [
              state.positionM[0] / 1000,
              state.positionM[1] / 1000,
              state.positionM[2] / 1000,
            ],
          })),
        },
        /below the surface/,
      );
      // Roman's states on a clock 90 s late: flown back 115 s from where
      // Roman was at 11:58, it is hundreds of kilometers from the stage.
      const late = (ms: number) =>
        TRACKED.states.map((state) => ({
          ...state,
          instantMs: state.instantMs + ms,
        }));
      refused({ states: late(90_000) }, /km from "upper-stage"/);
      // Ten minutes late, the first state is 625 s after the deployment.
      refused({ states: late(600_000) }, /more than 120 s after/);
      refused(
        { lastMeasurementMs: PUBLISHED_AT_MS + 1 },
        /after the instant of publishing/,
      );
      const { xAxis, yAxis, zAxis } = TRACKED.orientationAtTZero;
      // Positions made without the file's reader, as the Horizons job's.
      refused(
        {
          orientationAtTZero: {
            ...TRACKED.orientationAtTZero,
            zAxis: [-zAxis[0], -zAxis[1], -zAxis[2]],
          },
        },
        /right-handed/,
      );
      const file = trackedJson as unknown as Record<string, unknown>;
      const withAxes = (axes: Record<string, readonly number[]>) => ({
        ...file,
        earthOrientationAtTZero: {
          utc: "2026-08-30T11:26:04Z",
          xAxis,
          yAxis,
          zAxis,
          ...axes,
        },
      });
      expectRefusal(
        () => readTrackedPositions(withAxes({ yAxis: xAxis })),
        "trackedPositions.earthOrientationAtTZero",
        /right angles/,
      );
      expectRefusal(
        () => readTrackedPositions(withAxes({ zAxis: zAxis.map((v) => -v) })),
        "trackedPositions.earthOrientationAtTZero",
        /right-handed/,
      );
    },
    PUBLISHING_TIMEOUT_MS,
  );
});
