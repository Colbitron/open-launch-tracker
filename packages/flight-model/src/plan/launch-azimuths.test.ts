// Launch headings from an orbit reproduce the headings the mission records
// derive by the same method: sl-10-42's and Starship Flight 15's, each to
// the 0.5° the record rounds to, and the unrounded figures their
// derivations state; and they hold for a retrograde orbit and for an
// orbit at the edge of what a direct ascent reaches.

import { describe, expect, test } from "vitest";
import flight15Json from "../../../../data/missions/starship-flight-15.json";
import sl1042Json from "../../../../data/missions/sl-10-42.json";
import { PLAN as FLIGHT_15, SITES } from "../testing/flight-15";
import { PLAN as SL_10_42 } from "../testing/sl-10-42";
import type { Orbit } from "../geometry/orbit";
import type { DirectionFlown } from "./droneship-positions";
import { launchAzimuths, launchDirectionFromOrbit } from "./launch-azimuths";
import type { TrajectoryPlan } from "./mission-plan";
import { targetOrbitOf } from "./mission-plan";

const DEGREES_PER_RADIAN = 180 / Math.PI;
// As the data readers turn degrees into radians (plan/read-data.ts).
const RADIANS_PER_DEGREE = Math.PI / 180;
const toHalfDegree = (rad: number) =>
  Math.round(rad * DEGREES_PER_RADIAN * 2) / 2;

/** sl-10-42's orbit, for the size of the orbits invented below. */
const SIZE = targetOrbitOf(SL_10_42, "the invented orbits' size");

function siteLatitudeRad(id: string): number {
  const site = SITES.get(id);
  if (site === undefined) throw new Error(`No site "${id}".`);
  return site.position.latitudeRad;
}

const fromRecord = (
  plan: TrajectoryPlan,
  record: {
    direction: string;
    azimuthInertialDeg: number;
    azimuthGroundRelativeDeg: number;
  },
) => ({
  orbit: targetOrbitOf(plan, "deriving its launch headings"),
  latitudeRad: plan.launchSite.position.latitudeRad,
  direction: record.direction as DirectionFlown,
  recorded: {
    inertial: record.azimuthInertialDeg,
    ground: record.azimuthGroundRelativeDeg,
  },
});

interface Case {
  readonly what: string;
  readonly orbit: Orbit;
  readonly latitudeRad: number;
  readonly direction: DirectionFlown;
  /** The record's headings, rounded to 0.5° as it rounds them. */
  readonly recorded?: { readonly inertial: number; readonly ground: number };
  readonly unrounded: {
    readonly north: number;
    readonly south: number;
    readonly ground?: number;
    readonly decimals: number;
  };
}

describe("launch headings from an orbit, as the mission records derive theirs", () => {
  test.each<Case>([
    {
      what: "sl-10-42's, from its target orbit and its pad",
      ...fromRecord(SL_10_42, sl1042Json.launchDirection),
      // Its derivation: "two solutions, 43.05° (northeast) and 136.95°
      // (southeast)", and "the heading over the ground, 40.66°".
      unrounded: { north: 43.05, south: 136.95, ground: 40.66, decimals: 2 },
    },
    {
      what: "Starship Flight 15's, from its target orbit and its pad",
      ...fromRecord(FLIGHT_15, flight15Json.launchDirection),
      // Its derivation: "two solutions, 73.5° (northeast) and 106.5°
      // (southeast)", and the heading over the ground, 107.5°.
      unrounded: { north: 73.5, south: 106.5, ground: 107.5, decimals: 1 },
    },
    {
      // No record: a review's independent figures for a retrograde orbit,
      // whose headings lie west of north and of south.
      what: "a retrograde orbit's, 97.28° from SLC-4E",
      orbit: { ...SIZE, inclinationRad: 97.28 * RADIANS_PER_DEGREE },
      latitudeRad: siteLatitudeRad("slc-4e"),
      direction: "southwest",
      unrounded: { north: 351.14, south: 188.86, decimals: 2 },
    },
    {
      // The equal case, 180° less the latitude: the sine comes out a few
      // parts in 10¹⁶ beyond −1, −1.0000000000000002, and is clamped:
      // due west both ways. Unclamped, it was refused as out of reach.
      what: "an orbit at 180° less the latitude's, 127° from 53°",
      orbit: { ...SIZE, inclinationRad: 127 * RADIANS_PER_DEGREE },
      latitudeRad: 53 * RADIANS_PER_DEGREE,
      direction: "northwest",
      unrounded: { north: 270, south: 270, decimals: 6 },
    },
  ])("$what", ({ orbit, latitudeRad, direction, recorded, unrounded }) => {
    const chosen = launchDirectionFromOrbit(orbit, latitudeRad, direction);
    if (recorded !== undefined) {
      expect({
        inertial: toHalfDegree(chosen.azimuthInertialRad),
        ground: toHalfDegree(chosen.azimuthGroundRelativeRad),
      }).toEqual(recorded);
    }

    const both = launchAzimuths(orbit, latitudeRad);
    expect(both[direction.startsWith("north") ? "north" : "south"]).toEqual(
      chosen,
    );
    const precision = unrounded.decimals;
    expect(both.north.azimuthInertialRad * DEGREES_PER_RADIAN).toBeCloseTo(
      unrounded.north,
      precision,
    );
    expect(both.south.azimuthInertialRad * DEGREES_PER_RADIAN).toBeCloseTo(
      unrounded.south,
      precision,
    );
    if (unrounded.ground !== undefined) {
      expect(chosen.azimuthGroundRelativeRad * DEGREES_PER_RADIAN).toBeCloseTo(
        unrounded.ground,
        precision,
      );
    }
  });
});
