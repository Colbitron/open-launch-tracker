import { expect, test } from "vitest";
import { ascendingNodeLongitudeRad, osculatingOrbit } from "../geometry/orbit";
import { sunEarthL2Frame, sunFromEarth } from "../geometry/sun";
import { cross, dot, length } from "../geometry/vector";
import { sampleTrajectory } from "../trajectory/sample-trajectory";
import type { Trajectory } from "../trajectory/trajectory";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { serializeTrajectoryFile } from "../trajectory-file/serialize";
import { earthFixedFromInertial } from "../geometry/frames";
import {
  MOON_FROM_LONGITUDE_0_LATITUDE_0,
  MOON_FROM_LONGITUDE_90_LATITUDE_0,
  MOON_FROM_NORTH_POLE,
  MOON_GEOCENTRIC,
} from "./fixtures/moon-at-roman-t-zero";
import { ROMAN_FIRST_HALF_HOUR } from "./fixtures/roman-first-half-hour";
import { SUN_EXCERPT } from "./fixtures/sun-excerpt";
import {
  earthOrientationFromMoonVectors,
  inertialFromIcrf,
  inertialPointsFromHorizons,
} from "./icrf";
import { HorizonsResponseError, parseHorizonsVectors } from "./parse-vectors";
import {
  PUBLISHED_EPHEMERIS_TOLERANCE_M,
  selectPublishedPoints,
} from "./select-points";

// Roman's T-zero, 2026-08-30 11:26:04 UTC (data/missions/roman.json).
const T_ZERO_MS = Date.UTC(2026, 7, 30, 11, 26, 4);
const DEGREE = Math.PI / 180;

const ORIENTATION = earthOrientationFromMoonVectors({
  geocentric: parseHorizonsVectors(MOON_GEOCENTRIC),
  fromLongitude0Latitude0: parseHorizonsVectors(
    MOON_FROM_LONGITUDE_0_LATITUDE_0,
  ),
  fromLongitude90Latitude0: parseHorizonsVectors(
    MOON_FROM_LONGITUDE_90_LATITUDE_0,
  ),
  fromNorthPole: parseHorizonsVectors(MOON_FROM_NORTH_POLE),
});

const ROMAN = parseHorizonsVectors(ROMAN_FIRST_HALF_HOUR);

const ROMAN_POINTS = inertialPointsFromHorizons(ROMAN, {
  orientationAtTZero: ORIENTATION,
  tZeroMs: T_ZERO_MS,
  label: {
    kind: "Tracked",
    approximate: false,
    // A placeholder: the header gives "November 08" with no year or time,
    // and which instant the label takes from it is piece 2's to decide.
    lastMeasurementMs: Date.UTC(2026, 10, 8),
  },
});

test("reads Roman's table and what its header says of measurement", () => {
  expect(ROMAN.targetName).toBe("Roman Space Telescope (spacecraft)");
  expect(ROMAN.targetId).toBe("-211");
  expect(ROMAN.revised).toBe("Nov 10, 2026");
  expect(ROMAN.trajectoryStatement).toBe(
    "Post-launch trajectory from GSFC FDF. Last tracking data was November 08. Prediction thereafter.",
  );
  // A month and a day: the header gives no year and no time.
  expect(ROMAN.lastTrackingData).toEqual({ month: 11, day: 8 });
  expect(ROMAN.trajectoryFiles.map((file) => file.endTdb)).toEqual([
    "2026-Aug-31 04:34",
    "2026-Dec-07 13:00",
    "2028-Nov-08 13:00",
  ]);
  expect(ROMAN.states).toHaveLength(31);
  expect(ROMAN.states[0]).toEqual({
    instantMs: Date.UTC(2026, 7, 30, 11, 58),
    positionM: [
      -6_958_103.734_139_71, -1_774_749.200_816_57, -81_303.756_967_906_45,
    ],
    velocityMPerS: [
      -839.973_718_079_789_5, -8_848.665_680_893_602, -5_602.636_188_464_678,
    ],
  });
});

test("refuses text with no table, giving Horizons' own reason", () => {
  // Horizons answers an error with status 200 and the error as text; this
  // one's words are as Roman's record quotes them.
  const error = [
    "API VERSION: 1.2",
    "API SOURCE: NASA/JPL Horizons API",
    "",
    'No ephemeris for target "Roman Space Telescope (spacecraft)" prior to A.D. 2026-AUG-30 11:59:09.1827 TDB',
  ].join("\n");
  expect(() => parseHorizonsVectors(error)).toThrow(HorizonsResponseError);
  expect(() => parseHorizonsVectors(error)).toThrow(/No ephemeris for target/);
  // A table in any other frame would be turned wrongly, so it is refused.
  const otherFrame = ROMAN_FIRST_HALF_HOUR.replace(
    "Reference frame : ICRF",
    "Reference frame : B1950",
  );
  expect(() => parseHorizonsVectors(otherFrame)).toThrow(/needs ICRF/);
  // A CSV row names no time scale, so a table in TDB would be read as UTC.
  const tdb = MOON_GEOCENTRIC.replace(
    "Start time      : A.D. 2026-Aug-30 11:26:04.0000 UT ",
    "Start time      : A.D. 2026-Aug-30 11:26:04.0000 TDB",
  );
  expect(tdb).not.toBe(MOON_GEOCENTRIC);
  expect(() => parseHorizonsVectors(tdb)).toThrow(/TIME_TYPE='UT'/);
  // And a tracking date no month has.
  const impossible = ROMAN_FIRST_HALF_HOUR.replace(
    "Last tracking data was November 08.",
    "Last tracking data was November 31.",
  );
  expect(() => parseHorizonsVectors(impossible)).toThrow(/is not a date/);
});

test("turns Roman's first state into the inertial frame as its record did", () => {
  // The record's figures at 11:58:00 UTC: inclination 33.6185° and the
  // ascending node at 136.7315° W (departureOrbit.derivation).
  const [first] = ROMAN_POINTS;
  if (first === undefined) throw new Error("No first point.");
  expect(first.missionClockSeconds).toBe(1916);
  expect((osculatingOrbit(first)?.inclinationRad ?? 0) / DEGREE).toBeCloseTo(
    33.6185,
    4,
  );
  expect((ascendingNodeLongitudeRad(first) ?? 0) / DEGREE).toBeCloseTo(
    -136.7315,
    4,
  );
});

test("publishes points the site's interpolation follows within the tolerance as published", () => {
  const kept = selectPublishedPoints(ROMAN_POINTS, {
    toleranceM: PUBLISHED_EPHEMERIS_TOLERANCE_M,
  });
  expect(kept[0]).toBe(ROMAN_POINTS[0]);
  expect(kept.at(-1)).toBe(ROMAN_POINTS.at(-1));
  // Near perigee, where Roman turns fastest, it keeps 17 of the 31 minutes.
  expect(kept).toHaveLength(17);
  expect(() =>
    selectPublishedPoints([...ROMAN_POINTS].reverse(), { toleranceM: 10 }),
  ).toThrow(/strictly increase/);

  // As published: through the file's rounding and sampled as the site does.
  const trajectory: Trajectory = {
    vehicleId: "roman",
    phases: [{ name: "coast", frame: "earth-centered-inertial", points: kept }],
  };
  const [published] = parseTrajectoryFile(
    serializeTrajectoryFile({ events: [], trajectories: [trajectory] }),
  ).trajectories;
  if (published === undefined) throw new Error("No trajectory.");
  for (const point of ROMAN_POINTS) {
    const sample = sampleTrajectory(published, point.missionClockSeconds);
    const horizons = earthFixedFromInertial(point, point.missionClockSeconds);
    const missM = length([
      (sample?.earthFixed.positionM[0] ?? NaN) - horizons.positionM[0],
      (sample?.earthFixed.positionM[1] ?? NaN) - horizons.positionM[1],
      (sample?.earthFixed.positionM[2] ?? NaN) - horizons.positionM[2],
    ]);
    // Points left out by up to the tolerance; points kept by their own
    // rounding, under 0.09 m.
    expect(missM).toBeLessThanOrEqual(PUBLISHED_EPHEMERIS_TOLERANCE_M);
  }
});

test("places the Sun within 0.01° of Horizons' and L2 beyond Earth from it", () => {
  const sun = parseHorizonsVectors(SUN_EXCERPT);
  expect(sun.states).toHaveLength(16);
  let worstDeg = 0;
  for (const state of sun.states) {
    const input = { instantMs: state.instantMs, tZeroMs: T_ZERO_MS };
    const horizons = inertialFromIcrf(state, ORIENTATION).positionM;
    const computed = sunFromEarth(input);
    const cosine = dot(horizons, computed.direction) / length(horizons);
    worstDeg = Math.max(worstDeg, Math.acos(Math.min(1, cosine)) / DEGREE);
    // Measured over the whole table: within 9,700 km of 150 million.
    expect(Math.abs(computed.distanceM / length(horizons) - 1)).toBeLessThan(
      1e-4,
    );

    const frame = sunEarthL2Frame(input);
    expect(dot(frame.xAxis, computed.direction)).toBeCloseTo(-1, 12);
    expect(dot(cross(frame.xAxis, frame.yAxis), frame.zAxis)).toBeCloseTo(
      1,
      12,
    );
    expect(dot(frame.xAxis, frame.zAxis)).toBeCloseTo(0, 12);
    // z toward the ecliptic's north: about 23.4° from Earth's pole.
    expect(Math.acos(frame.zAxis[2]) / DEGREE).toBeCloseTo(23.44, 1);
    // 1.5 million km, more or less with Earth's distance from the Sun.
    expect(length(frame.originM) / 1e9).toBeGreaterThan(1.48);
    expect(length(frame.originM) / 1e9).toBeLessThan(1.54);
  }
  // Measured over all 141 days of the table: 0.0064°.
  expect(worstDeg).toBeLessThan(0.01);
});
