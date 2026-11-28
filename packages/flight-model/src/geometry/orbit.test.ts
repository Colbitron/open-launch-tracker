import { expect, test } from "vitest";
import { osculatingOrbit } from "./orbit";
import { WGS84_SEMI_MAJOR_AXIS_M } from "./wgs84";

test("finds the orbit of a published position and velocity", () => {
  // D. A. Vallado, "Fundamentals of Astrodynamics and Applications", 4th ed.,
  // 2013, Example 2-5: this state has a = 36 127.343 km, e = 0.832853 and
  // i = 87.870°.
  const orbit = osculatingOrbit({
    positionM: [6_524_834, 6_862_875, 6_448_296],
    velocityMPerS: [4_901.327, 5_533.756, -1_976.341],
  });
  const semiMajorAxisM = 36_127_343;
  const eccentricity = 0.832_853;

  expect(orbit?.perigeeAltitudeM).toBeCloseTo(
    semiMajorAxisM * (1 - eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
    -2,
  );
  expect(orbit?.apogeeAltitudeM).toBeCloseTo(
    semiMajorAxisM * (1 + eccentricity) - WGS84_SEMI_MAJOR_AXIS_M,
    -2,
  );
  expect(orbit?.inclinationRad).toBeCloseTo((87.87 * Math.PI) / 180, 4);

  // Escape speed at that radius: no closed orbit.
  expect(
    osculatingOrbit({
      positionM: [6_524_834, 6_862_875, 6_448_296],
      velocityMPerS: [0, 0, 11_000],
    }),
  ).toBeUndefined();
});
