import { expect, test } from "vitest";
import {
  MAX_MEAN_MOTION_REV_PER_DAY,
  MIN_MEAN_MOTION_REV_PER_DAY,
  twoBodyApsisAltitudesM,
} from "./apsis-altitudes";

test("perigee and apogee altitudes match a hand calculation", () => {
  // The first invented element set: 15.5 revolutions a day, e = 0.0004.
  //   n = 15.5 × 2π / 86 400 s       = 1.127 191 8 × 10⁻³ rad/s
  //   n² = 1.270 561 4 × 10⁻⁶ rad²/s²
  //   a = ∛(3.986 004 418 × 10¹⁴ m³/s² / n²)
  //     = ∛(3.137 199 4 × 10²⁰ m³)  = 6 794 863.1 m
  //   a × e = 6 794 863.1 × 0.0004    = 2 717.9 m
  //   perigee = a − a × e − 6 378 137 m = 6 792 145.1 − 6 378 137 = 414 008.1 m
  //   apogee  = a + a × e − 6 378 137 m = 6 797 581.0 − 6 378 137 = 419 444.0 m
  const altitudes = twoBodyApsisAltitudesM({
    meanMotionRevPerDay: 15.5,
    eccentricity: 0.0004,
  });
  expect(altitudes?.perigeeAltitudeM).toBeCloseTo(414_008.1, 0);
  expect(altitudes?.apogeeAltitudeM).toBeCloseTo(419_444.0, 0);
});

test("gives finite altitudes across its domain and nothing outside it", () => {
  for (const meanMotionRevPerDay of [
    MIN_MEAN_MOTION_REV_PER_DAY,
    MAX_MEAN_MOTION_REV_PER_DAY,
  ]) {
    for (const eccentricity of [0, 1 - Number.EPSILON]) {
      const altitudes = twoBodyApsisAltitudesM({
        meanMotionRevPerDay,
        eccentricity,
      });
      expect(Number.isFinite(altitudes?.perigeeAltitudeM)).toBe(true);
      expect(Number.isFinite(altitudes?.apogeeAltitudeM)).toBe(true);
    }
  }
  // At the fastest mean motion a circular orbit grazes the equator.
  expect(
    twoBodyApsisAltitudesM({
      meanMotionRevPerDay: MAX_MEAN_MOTION_REV_PER_DAY,
      eccentricity: 0,
    })?.perigeeAltitudeM,
  ).toBeCloseTo(0, 3);
  const outside: [number, number][] = [
    [17.2, 0],
    [Number.MIN_VALUE, 0],
    [0, 0],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    [15.5, 1],
    [15.5, -0.1],
    [15.5, Number.NaN],
  ];
  for (const [meanMotionRevPerDay, eccentricity] of outside) {
    expect(
      twoBodyApsisAltitudesM({ meanMotionRevPerDay, eccentricity }),
    ).toBeUndefined();
  }
});
