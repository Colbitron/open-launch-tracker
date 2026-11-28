// The table of typical droneship positions: its reader refuses what it
// could not use, saying where, and a row resolves to the typical position,
// uncertainty and basis a mission record's droneship end holds.

import { describe, expect, test } from "vitest";
import droneshipPositionsJson from "../../../../data/droneship-positions.json";
import { earthFixedFromGeodetic } from "../geometry/geodesy";
import { distance } from "../geometry/vector";
import { expectRefusal } from "../testing/expect-refusal";
import { edited, SITES } from "../testing/flight-15";
import {
  readDroneshipPositions,
  typicalDroneshipPosition,
} from "./droneship-positions";
import { readSites } from "./sites";

const DEG = Math.PI / 180;
const TABLE = readDroneshipPositions(droneshipPositionsJson, SITES);

function site(id: string) {
  const found = SITES.get(id);
  if (found === undefined) throw new Error(`No site "${id}".`);
  return found;
}

describe("reading the table of typical droneship positions", () => {
  test.each([
    {
      what: "a pad that is not in the sites file",
      path: "rows[0].padSiteId",
      change: () => "slc-41",
      problem: /no site "slc-41" in the sites file/,
    },
    {
      what: "a second row for one pad, kind of orbit and direction flown",
      path: "rows[2].directionFlown",
      change: () => "northeast",
      problem:
        /same pad, kind of orbit and direction flown as row "slc-40-starlink-53-degree-shell-northeast"/,
      at: "rows[2]",
    },
    {
      what: "a published center on a row marked inferred",
      path: "rows[0].basis",
      change: () => "inferred",
      problem: /is a published center, which only a "published" row gives/,
      at: "rows[0].center",
    },
    {
      what: "a published center with no source",
      path: "rows[0].center",
      change: (value: unknown) => {
        const rest = { ...(value as Record<string, unknown>) };
        delete rest.source;
        return rest;
      },
      problem: /is missing "source"/,
    },
    {
      what: "an inferred row resting on filings",
      path: "rows[2].restsOn",
      change: () => ({ filings: 1 }),
      problem: /counts filings, on which only a "published" row rests/,
      at: "rows[2].restsOn.filings",
    },
    {
      what: "a distance that is not above 0",
      path: "rows[2].alongLaunchDirection.downrangeDistanceM",
      change: () => 0,
      problem: /must be above 0/,
    },
    {
      what: "a radius of 0",
      path: "rows[0].uncertainty.radiusM",
      change: () => 0,
      problem: /must be above 0: a droneship's position is only typical/,
    },
    {
      what: "a radius on an uncertainty that is unknown",
      path: "rows[2].uncertainty",
      change: () => ({ kind: "unknown", radiusM: 40_000 }),
      problem: /gives a radius, but the uncertainty is "unknown"/,
      at: "rows[2].uncertainty.radiusM",
    },
  ])("refuses $what", ({ path, change, problem, at }) => {
    expectRefusal(
      () =>
        readDroneshipPositions(
          edited(droneshipPositionsJson, path, change),
          SITES,
        ),
      `droneshipPositions.${at ?? path}`,
      problem,
    );
  });
});

describe("a row's typical position for a mission", () => {
  test("a published row gives its center, its radius and its basis", () => {
    const row = TABLE.get("slc-40-starlink-53-degree-shell-northeast");
    if (row === undefined) throw new Error("No such row.");
    expect(
      typicalDroneshipPosition(row, {
        launchSite: site("slc-40"),
        launchDirection: {
          azimuthGroundRelativeRad: 44 * DEG,
          azimuthInertialRad: 42 * DEG,
        },
      }),
    ).toEqual({
      typicalPosition: {
        latitudeRad: 32.580278 * DEG,
        longitudeRad: -75.880556 * DEG,
        altitudeM: 0,
      },
      uncertainty: { kind: "radius", radiusM: 75_000 },
      basis: "published",
    });
  });

  test("an inferred row lies its distance from the pad along the launch direction, on the ellipsoid", () => {
    // Karney's worked example of the direct geodesic problem on WGS 84
    // ("Algorithms for geodesics", J. Geodesy 87, 2013, table 2): from
    // 40° N at an azimuth of 30°, 10,000 km on, the geodesic is at
    // 41.79331020506° N and 137.84490004377° east of its start.
    const sites = readSites({
      sites: [
        {
          id: "pad",
          name: "Pad",
          position: { latitudeDeg: 40, longitudeDeg: 0 },
          height: { heightAboveEllipsoidM: 0 },
        },
      ],
    });
    const table = readDroneshipPositions(
      {
        height: { heightAboveEllipsoidM: 0 },
        rows: [
          {
            id: "inferred",
            padSiteId: "pad",
            kindOfOrbit: "any",
            directionFlown: "any",
            basis: "inferred",
            alongLaunchDirection: {
              downrangeDistanceM: 10_000_000,
              source: "invented for the tests",
            },
            uncertainty: { kind: "unknown" },
            restsOn: { launchLibrary2Default: { landingsCarryingIt: 1 } },
          },
        ],
      },
      sites,
    );
    const row = table.get("inferred");
    const pad = sites.get("pad");
    if (row === undefined || pad === undefined) throw new Error("No row.");
    const resolved = typicalDroneshipPosition(row, {
      launchSite: pad,
      launchDirection: {
        azimuthGroundRelativeRad: 30 * DEG,
        azimuthInertialRad: 33 * DEG,
      },
    });
    const expected = {
      latitudeRad: 41.79331020506 * DEG,
      longitudeRad: 137.84490004377 * DEG,
      altitudeM: 0,
    };
    expect(
      distance(
        earthFixedFromGeodetic(resolved.typicalPosition),
        earthFixedFromGeodetic(expected),
      ),
    ).toBeLessThan(1);
    expect(resolved.uncertainty).toEqual({ kind: "unknown" });
    expect(resolved.basis).toBe("inferred");
  });

  const southeast = {
    azimuthGroundRelativeRad: 134 * DEG,
    azimuthInertialRad: 136 * DEG,
  };
  test.each([
    {
      what: "a mission from another pad than the row's",
      mission: { launchSite: site("lc-39a"), launchDirection: southeast },
      problem:
        /row "slc-40-starlink-53-degree-shell-southeast" is for missions from "slc-40", not from "lc-39a"/,
    },
    {
      what: "an inferred row for a mission with no launch direction",
      mission: { launchSite: site("slc-40") },
      problem:
        /row "slc-40-starlink-53-degree-shell-southeast" is laid along the launch direction, but the mission gives no launch direction/,
    },
    {
      what: "an inferred row for a heading that is not a number",
      mission: {
        launchSite: site("slc-40"),
        launchDirection: { ...southeast, azimuthGroundRelativeRad: Number.NaN },
      },
      problem:
        /row "slc-40-starlink-53-degree-shell-southeast" is laid along the launch direction, but the mission's heading over the ground is NaN/,
    },
  ])("refuses $what", ({ mission, problem }) => {
    const row = TABLE.get("slc-40-starlink-53-degree-shell-southeast");
    if (row === undefined) throw new Error("No such row.");
    expect(() => typicalDroneshipPosition(row, mission)).toThrow(problem);
  });
});
