// A launch's measured orbit from its element sets, and the pass its pad was
// on at its T-zero. The runtime's Math is the independent reckoning here.

import { describe, expect, test } from "vitest";
import { buildPlannedTrajectory } from "../builder/build-trajectory";
import { convertState } from "../geometry/frames";
import { ascendingNodeLongitudeRad } from "../geometry/orbit";
import { greenwichMeanSiderealAngleRad } from "../geometry/sidereal-angle";
import {
  WGS84_ECCENTRICITY_SQUARED,
  WGS84_GM_M3_PER_S2,
  WGS84_J2,
  WGS84_SEMI_MAJOR_AXIS_M,
} from "../geometry/wgs84";
import { SITES } from "../testing/flight-15";
import { PLAN, PROFILE } from "../testing/sl-10-42";
import type { MeasuredOrbit, OrbitElementSet } from "./measured-orbit";
import { measuredOrbitFromElementSets, passAtLaunch } from "./measured-orbit";

const DEGREE = Math.PI / 180;

/** Two-body altitudes by the runtime's cube root, the Convex package's way. */
function altitudes(meanMotionRevPerDay: number, eccentricity: number) {
  const n = (meanMotionRevPerDay * 2 * Math.PI) / 86_400;
  const a = Math.cbrt(WGS84_GM_M3_PER_S2 / (n * n));
  return [
    a * (1 - eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
    a * (1 + eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
  ];
}

function site(id: string) {
  const found = SITES.get(id);
  if (found === undefined) throw new Error(`No site ${id}.`);
  return found;
}

describe("a launch's measured orbit from its element sets", () => {
  // The first two rows of the repository's official excerpt for 2026-157,
  // sl-10-42 (packages/convex/src/celestrak/real-gp-excerpt.ts; orbit data
  // from the US Space Force via CelesTrak), and three invented sets: a
  // third satellite, the rocket body, and a satellite of another launch.
  const sets: OrbitElementSet[] = [
    {
      name: "STARLINK-37886",
      internationalDesignator: "2026-157A",
      epochMs: Date.parse("2026-11-16T23:46:25.624Z"),
      meanMotionRevPerDay: 15.34396063,
      eccentricity: 0.00008288,
      inclinationDegrees: 53.1584,
      ascendingNodeRightAscensionDegrees: 64.6381,
    },
    {
      name: "STARLINK-37937",
      internationalDesignator: "2026-157B",
      epochMs: Date.parse("2026-11-17T00:10:40.207Z"),
      meanMotionRevPerDay: 15.34405151,
      eccentricity: 0.00017285,
      inclinationDegrees: 53.1587,
      ascendingNodeRightAscensionDegrees: 64.7498,
    },
    {
      name: "STARLINK-37999",
      internationalDesignator: "2026-157C",
      epochMs: Date.parse("2026-11-16T12:00:00.000Z"),
      meanMotionRevPerDay: 15.5,
      eccentricity: 0.0003,
      inclinationDegrees: 53.2,
      ascendingNodeRightAscensionDegrees: 66.0,
    },
    {
      name: "FALCON 9 R/B",
      internationalDesignator: "2026-157D",
      epochMs: Date.parse("2026-11-16T12:00:00.000Z"),
      meanMotionRevPerDay: 16.2,
      eccentricity: 0.01,
      inclinationDegrees: 53.0,
      ascendingNodeRightAscensionDegrees: 70.0,
    },
  ];

  test("is the median over the payload sets of each set's two-body altitudes, inclination and node", () => {
    const summary = measuredOrbitFromElementSets(sets, { starlink: true });
    if (summary.kind !== "measured") throw new Error(summary.reason);
    const { measured } = summary;
    expect(measured.launchDesignator).toBe("2026-157");
    expect(measured.elementSetCount).toBe(3);
    const each = sets
      .slice(0, 3)
      .map((set) => altitudes(set.meanMotionRevPerDay, set.eccentricity));
    const middle = (values: number[]) =>
      values.toSorted((a, b) => a - b)[1] ?? Number.NaN;
    // 461.5 by 463.3 km, each the median of its own: 130 days after
    // launch, long after the satellites raised their orbits from the
    // 279 km of the record's target.
    expect(measured.orbit.perigeeAltitudeM).toBeCloseTo(
      middle(each.map(([perigee = 0]) => perigee)),
      6,
    );
    expect(measured.orbit.apogeeAltitudeM).toBeCloseTo(
      middle(each.map(([, apogee = 0]) => apogee)),
      6,
    );
    expect(measured.orbit.perigeeAltitudeM / 1000).toBeCloseTo(461.5, 1);
    expect(measured.orbit.apogeeAltitudeM / 1000).toBeCloseTo(463.3, 1);
    expect(measured.orbit.inclinationRad / DEGREE).toBeCloseTo(53.1587, 10);
    // The median epoch is the first set's, and each node is carried there
    // by its own regression: the second's back 24 minutes to about
    // 64.81°, the third's on 12 hours to about 64.0°, so the median is the
    // first set's own node.
    expect(measured.epochMs).toBe(sets[0]?.epochMs);
    expect(measured.ascendingNodeRightAscensionRad / DEGREE).toBeCloseTo(
      64.6381,
      10,
    );

    expect(
      measuredOrbitFromElementSets(
        [
          ...sets,
          {
            ...sets[0],
            internationalDesignator: "2026-158A",
          } as OrbitElementSet,
        ],
        { starlink: true },
      ),
    ).toEqual({ kind: "none", reason: "not-one-launch" });
    expect(
      measuredOrbitFromElementSets(sets.slice(3), { starlink: true }),
    ).toEqual({ kind: "none", reason: "no-payload-sets" });
  });
});

describe("the pass a launch's pad was on at its T-zero", () => {
  test("is from the IAU 1982 sidereal angle, as Vallado's example 3-5 gives it", () => {
    expect(
      greenwichMeanSiderealAngleRad(Date.parse("1992-08-20T12:14:00Z")) /
        DEGREE,
    ).toBeCloseTo(152.57878781, 6);
  });

  test("is north, so northeast, for sl-10-42's second stage as the builder flies it from SLC-40", () => {
    // The node of the built stage at its deployment, in the frame tied to
    // T-zero, plus the sidereal angle at T-zero, is the right ascension an
    // element set at the deployment would give, with its regression since
    // T-zero in it.
    const stage = buildPlannedTrajectory(PLAN, PROFILE, "upper-stage");
    const phase = stage.phases.at(-1);
    const point = phase?.points.at(-1);
    if (phase === undefined || point === undefined) throw new Error("Empty.");
    const state = convertState(point, {
      from: phase.frame,
      to: "earth-centered-inertial",
      missionClockSeconds: point.missionClockSeconds,
    });
    const node = ascendingNodeLongitudeRad(state) ?? Number.NaN;
    const measured: MeasuredOrbit = {
      launchDesignator: "2026-157",
      orbit: PLAN.targetOrbit ?? {
        perigeeAltitudeM: 0,
        apogeeAltitudeM: 0,
        inclinationRad: 0,
      },
      ascendingNodeRightAscensionRad:
        node + greenwichMeanSiderealAngleRad(PLAN.tZeroMs),
      epochMs: PLAN.tZeroMs + point.missionClockSeconds * 1000,
      elementSetCount: 1,
    };
    const pass = passAtLaunch(measured, {
      pad: site("slc-40"),
      tZeroMs: PLAN.tZeroMs,
    });
    expect(pass).toMatchObject({ kind: "known", direction: "northeast" });
    // 1.1° off the pad's node: the builder climbs in a vertical plane fixed
    // to the turning Earth (launch-plane.ts) and yaws towards the
    // droneship, where a rocket flies to its plane in space.
    expect(pass.offRad).toBeLessThan(2 * DEGREE);
  });

  test("is south, so southeast, for an invented Group 15 orbit from SLC-4E, and not decided at another T-zero", () => {
    // Invented: 261 by 266 km at 70°, launched south from SLC-4E, its
    // node at T-zero worked out here with the runtime's Math and carried
    // two days on to the sets' epoch.
    const pad = site("slc-4e");
    const tZeroMs = Date.parse("2026-10-24T03:12:00Z");
    const epochMs = tZeroMs + 2 * 86_400_000;
    const inclination = 70 * DEGREE;
    const [perigee, apogee] = [261_000, 266_000];
    const latitude = Math.atan(
      (1 - WGS84_ECCENTRICITY_SQUARED) * Math.tan(pad.position.latitudeRad),
    );
    const delta = Math.asin(Math.tan(latitude) / Math.tan(inclination));
    const nodeAtTZero = pad.position.longitudeRad - Math.PI + delta;
    const a = WGS84_SEMI_MAJOR_AXIS_M + (perigee + apogee) / 2;
    const e = (apogee - perigee) / (2 * a);
    const n = Math.sqrt(WGS84_GM_M3_PER_S2 / (a * a * a));
    const p = a * (1 - e * e);
    const rate =
      -1.5 *
      n *
      WGS84_J2 *
      (WGS84_SEMI_MAJOR_AXIS_M / p) ** 2 *
      Math.cos(inclination);
    const days = (tZeroMs - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
    const sidereal = (280.46061837 + 360.98564736629 * days) * DEGREE;
    const measured: MeasuredOrbit = {
      launchDesignator: "2026-246",
      orbit: {
        perigeeAltitudeM: perigee,
        apogeeAltitudeM: apogee,
        inclinationRad: inclination,
      },
      ascendingNodeRightAscensionRad:
        (nodeAtTZero + sidereal + (rate * (epochMs - tZeroMs)) / 1000) %
        (2 * Math.PI),
      epochMs,
      elementSetCount: 27,
    };
    const pass = passAtLaunch(measured, { pad, tZeroMs });
    expect(pass).toMatchObject({ kind: "known", direction: "southeast" });
    expect(pass.offRad).toBeLessThan(0.01 * DEGREE);
    // Six hours later Earth has turned a quarter of the way round under
    // the plane, so the pad is under neither pass: the plane says nothing
    // of a launch at another T-zero.
    expect(
      passAtLaunch(measured, { pad, tZeroMs: tZeroMs - 6 * 3_600_000 }),
    ).toMatchObject({ kind: "unknown", reason: "node-off-the-pad" });
  });
});
