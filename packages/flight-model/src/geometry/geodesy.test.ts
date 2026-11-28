import { describe, expect, test } from "vitest";
import {
  eastNorthUpFromEarthFixedVelocity,
  earthFixedFromGeodetic,
  earthFixedVelocityFromEastNorthUp,
  geodeticFromEarthFixed,
} from "./geodesy";
import { geodesicInverse } from "./geodesic";

const DEGREE_RAD = Math.PI / 180;

function degreesMinutesSeconds(d: number, m: number, s: number): number {
  return (d + m / 60 + s / 3600) * DEGREE_RAD;
}

describe("WGS 84 geodetic and Earth-fixed coordinates", () => {
  // IOGP Publication 373-7-2, Geomatics Guidance Note 7 part 2, section
  // 4.1.1, worked example for EPSG method 9602 on the WGS 84 ellipsoid.
  const iogpGeodetic = {
    latitudeRad: degreesMinutesSeconds(53, 48, 33.82),
    longitudeRad: degreesMinutesSeconds(2, 7, 46.38),
    altitudeM: 73,
  };
  const iogpEarthFixedM = [3_771_793.968, 140_253.342, 5_124_304.349] as const;

  test("matches the IOGP worked example in both directions", () => {
    const positionM = earthFixedFromGeodetic(iogpGeodetic);
    positionM.forEach((coordinate, axis) => {
      expect(coordinate).toBeCloseTo(iogpEarthFixedM[axis] ?? Number.NaN, 3);
    });

    const geodetic = geodeticFromEarthFixed(iogpEarthFixedM);
    // The example rounds X, Y and Z to the millimeter; 5e-10 rad is 3 mm.
    expect(geodetic.latitudeRad).toBeCloseTo(iogpGeodetic.latitudeRad, 9);
    expect(geodetic.longitudeRad).toBeCloseTo(iogpGeodetic.longitudeRad, 9);
    expect(geodetic.altitudeM).toBeCloseTo(73, 3);
  });

  test("turns east, north and up components into Earth-fixed ones", () => {
    // At latitude 0, longitude 90° east, east is −x, north is +z and up is
    // +y. Moving 100 m/s east, 20 m/s north and 3 m/s up is therefore
    // (−100, 3, 20) m/s.
    const onEquator = {
      latitudeRad: 0,
      longitudeRad: 90 * DEGREE_RAD,
      altitudeM: 0,
    };
    const velocity = earthFixedVelocityFromEastNorthUp([100, 20, 3], onEquator);
    [-100, 3, 20].forEach((component, axis) => {
      expect(velocity[axis]).toBeCloseTo(component, 12);
    });

    // At latitude 45°, longitude 0, north is (−√½, 0, √½) and up is
    // (√½, 0, √½), so 10 m/s north and 10 m/s up is (0, 0, 10√2) m/s.
    const midLatitude = {
      latitudeRad: 45 * DEGREE_RAD,
      longitudeRad: 0,
      altitudeM: 0,
    };
    const climbing = earthFixedVelocityFromEastNorthUp(
      [0, 10, 10],
      midLatitude,
    );
    [0, 0, 10 * Math.SQRT2].forEach((component, axis) => {
      expect(climbing[axis]).toBeCloseTo(component, 12);
    });

    // And back again, anywhere.
    const starbase = {
      latitudeRad: 25.997 * DEGREE_RAD,
      longitudeRad: -97.157 * DEGREE_RAD,
      altitudeM: 0,
    };
    const back = eastNorthUpFromEarthFixedVelocity(
      earthFixedVelocityFromEastNorthUp([1200, -300, 450], starbase),
      starbase,
    );
    [1200, -300, 450].forEach((component, axis) => {
      expect(back[axis]).toBeCloseTo(component, 9);
    });
  });

  test("places the North Pole on the semi-minor axis, and keeps longitude in (−π, π] on the negative x axis", () => {
    // Semi-minor axis b = 6 356 752.3142 m: NIMA TR8350.2, Table 3.3.
    const pole = { latitudeRad: Math.PI / 2, longitudeRad: 0, altitudeM: 0 };
    const [x, y, z] = earthFixedFromGeodetic(pole);
    expect(Math.hypot(x, y)).toBeLessThan(1e-6);
    expect(z).toBeCloseTo(6_356_752.3142, 4);

    const geodetic = geodeticFromEarthFixed([0, 0, 6_356_752.3142 + 400_000]);
    expect(geodetic.latitudeRad).toBe(Math.PI / 2);
    expect(geodetic.altitudeM).toBeCloseTo(400_000, 3);

    expect(geodeticFromEarthFixed([-6_378_137, -0, 0]).longitudeRad).toBe(
      Math.PI,
    );
  });

  test("recovers altitudes from the ground to beyond geostationary orbit", () => {
    for (const altitudeM of [-100, 0, 120_000, 420_000, 36_000_000]) {
      const place = {
        latitudeRad: 25.997 * DEGREE_RAD,
        longitudeRad: -97.157 * DEGREE_RAD,
        altitudeM,
      };
      const recovered = geodeticFromEarthFixed(earthFixedFromGeodetic(place));
      expect(recovered.latitudeRad).toBeCloseTo(place.latitudeRad, 12);
      expect(recovered.longitudeRad).toBeCloseTo(place.longitudeRad, 12);
      expect(recovered.altitudeM).toBeCloseTo(altitudeM, 4);
    }
  });
});

describe("the inverse geodesic problem on WGS 84", () => {
  test("gives Karney's worked example of the direct problem back", () => {
    // Karney's worked example of the direct geodesic problem on WGS 84
    // ("Algorithms for geodesics", J. Geodesy 87, 2013): from 40° N at an
    // azimuth of 30°, 10,000 km on, the geodesic is at 41.79331020506° N
    // and 137.84490004377° east of its start. Solved the other way.
    const { distanceM, initialAzimuthRad } = geodesicInverse(
      { latitudeRad: 40 * DEGREE_RAD, longitudeRad: 0 },
      {
        latitudeRad: 41.79331020506 * DEGREE_RAD,
        longitudeRad: 137.84490004377 * DEGREE_RAD,
      },
    );
    expect(Math.abs(distanceM - 10_000_000)).toBeLessThan(1e-3);
    expect(Math.abs(initialAzimuthRad - 30 * DEGREE_RAD)).toBeLessThan(1e-9);
  });
});
