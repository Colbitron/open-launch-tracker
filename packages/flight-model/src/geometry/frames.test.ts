import { describe, expect, test } from "vitest";
import {
  earthFixedFromInertial,
  earthRotationAngleRad,
  inertialFromEarthFixed,
} from "./frames";
import { geodeticFromEarthFixed } from "./geodesy";
import { length } from "./vector";

const DEGREE_RAD = Math.PI / 180;

describe("Earth-fixed and inertial frames", () => {
  test("keeps a vehicle in geostationary orbit over the same longitude", () => {
    // A geostationary orbit has a radius of about 42 164 km and a speed of
    // about 3.075 km/s (D. A. Vallado, "Fundamentals of Astrodynamics and
    // Applications", 4th ed., 2013, section 2.2). It moves eastward with the
    // ground, so it must stay put in the Earth-fixed frame.
    const radiusM = 42_164_170;
    const longitudeAtTZeroRad = 75 * DEGREE_RAD;
    const angularRateRadPerS = 3_074.66 / radiusM;

    for (const missionClockSeconds of [0, 6 * 3600, 30 * 3600]) {
      const angleRad =
        longitudeAtTZeroRad + angularRateRadPerS * missionClockSeconds;
      const inertial = {
        positionM: [
          radiusM * Math.cos(angleRad),
          radiusM * Math.sin(angleRad),
          0,
        ],
        velocityMPerS: [
          -3_074.66 * Math.sin(angleRad),
          3_074.66 * Math.cos(angleRad),
          0,
        ],
      } as const;

      const earthFixed = earthFixedFromInertial(inertial, missionClockSeconds);
      const { longitudeRad } = geodeticFromEarthFixed(earthFixed.positionM);
      // 1e-4 rad is about 4 km at that radius; the velocity figure has four
      // significant digits.
      expect(longitudeRad).toBeCloseTo(longitudeAtTZeroRad, 4);
      expect(length(earthFixed.velocityMPerS)).toBeLessThan(0.5);
    }
  });

  test("gives a point on the equator Earth's eastward rotation speed", () => {
    // Earth's sidereal rotation period is 23.9345 h (NASA Goddard, Earth
    // Fact Sheet), so the equator moves at 2π × 6 378 137 m / 86 164.2 s,
    // 465.10 m/s, towards +y at longitude 0.
    const ground = {
      positionM: [6_378_137, 0, 0],
      velocityMPerS: [0, 0, 0],
    } as const;
    const inertial = inertialFromEarthFixed(ground, 0);
    expect(inertial.velocityMPerS[0]).toBeCloseTo(0, 9);
    expect(inertial.velocityMPerS[1]).toBeCloseTo(465.1, 1);
    expect(inertial.velocityMPerS[2]).toBe(0);

    const back = earthFixedFromInertial(inertial, 0);
    expect(length(back.velocityMPerS)).toBeLessThan(1e-9);
  });

  test("brings the frames back into line after one stellar day", () => {
    // IERS Conventions (2010), equation 5.15: the Earth rotation angle
    // advances by 1.00273781191135448 turns per day of 86 400 s. WGS 84
    // rounds the rotation rate to eight figures, so the two agree to about
    // 1e-7 rad a day, under a meter on the ground.
    const stellarDaySeconds = 86_400 / 1.002_737_811_911_354_6;
    expect(earthRotationAngleRad(stellarDaySeconds)).toBeCloseTo(
      2 * Math.PI,
      6,
    );
  });
});
