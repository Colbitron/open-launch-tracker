// A two-stage rocket invented for the tests, as the data folder's files
// would give it: a mission record, a vehicle profile and a sites file. Its
// booster lands on a droneship far downrange. Every number here is
// invented, chosen only so that the builder can fly it, and is no rocket's,
// pad's or droneship's: none is a source, and none is tuned to any figure
// a rocket has published. The pad is at latitude 0, longitude 0, as in
// `synthetic-mission.ts`, and places are found by formulas on a sphere,
// not by this library.
//
// Built from these figures, the booster's landing burn could not be flown
// by a real vehicle: it starts at about 7.3 g, leaning about 73° from the
// vertical. No test claims it could; the tests here hold the trajectories
// to the acceptance bar only, which judges their shape, not whether a
// rocket could fly them. Flyability bounds belong to a real vehicle
// profile's own tests, as Flight 15's are (`poweredFlightReport`).

import type { MissionPlan } from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import { readSites } from "../plan/sites";
import type { VehicleProfile } from "../plan/vehicle-profile";
import { EVENT_CATALOG } from "./flight-15";
import { asin, atan2, cos, sin } from "../math/math";

/** The launch direction over the ground, clockwise from north. Invented. */
export const AZIMUTH_GROUND_RELATIVE_DEG = 48;

/** How far downrange the droneship typically waits. Invented. */
export const DRONESHIP_DOWNRANGE_M = 600_000;

/** A sphere's radius for placing points: the Earth's mean radius. */
const RADIUS_M = 6_371_000;

/**
 * The place a distance from another along a heading over a sphere, in
 * degrees: the great-circle destination formula.
 */
export function placeFrom(
  from: { readonly latitudeDeg: number; readonly longitudeDeg: number },
  headingDeg: number,
  distanceM: number,
): { readonly latitudeDeg: number; readonly longitudeDeg: number } {
  const rad = Math.PI / 180;
  const angle = distanceM / RADIUS_M;
  const heading = headingDeg * rad;
  const lat = from.latitudeDeg * rad;
  const lon = from.longitudeDeg * rad;
  const toLat = asin(
    sin(lat) * cos(angle) + cos(lat) * sin(angle) * cos(heading),
  );
  const toLon =
    lon +
    atan2(
      sin(heading) * sin(angle) * cos(lat),
      cos(angle) - sin(lat) * sin(toLat),
    );
  return { latitudeDeg: toLat / rad, longitudeDeg: toLon / rad };
}

const PAD = { latitudeDeg: 0, longitudeDeg: 0 };

/** The droneship's typical position, on the launch plane. Invented. */
export const DRONESHIP = placeFrom(
  PAD,
  AZIMUTH_GROUND_RELATIVE_DEG,
  DRONESHIP_DOWNRANGE_M,
);

export const SITES = readSites({
  sites: [
    {
      id: "synthetic-pad",
      name: "Synthetic pad",
      position: PAD,
      height: { heightAboveEllipsoidM: 0 },
    },
  ],
});

/** Events and their mission-clock times, all invented. */
const EVENTS: readonly (readonly [string, number, readonly string[]])[] = [
  ["liftoff", 0, ["booster", "upper-stage"]],
  ["max-q", 70, ["booster", "upper-stage"]],
  ["main-engine-cutoff", 150, ["booster"]],
  ["stage-separation", 154, ["booster", "upper-stage"]],
  ["second-engine-start-1", 160, ["upper-stage"]],
  ["fairing-separation", 191.3, ["upper-stage"]],
  ["entry-burn-start", 360, ["booster"]],
  ["entry-burn-end", 380, ["booster"]],
  ["landing-burn-start", 470, ["booster"]],
  ["landing", 495, ["booster"]],
  ["second-engine-cutoff-1", 520, ["upper-stage"]],
  ["second-engine-start-2", 3200, ["upper-stage"]],
  ["second-engine-cutoff-2", 3202, ["upper-stage"]],
  ["deployment", 3700, ["upper-stage", "payload-batch"]],
];

/** The mission record, as `data/missions/` would hold it. */
export function syntheticRecord(): Record<string, unknown> {
  return {
    mission: { title: "Synthetic mission", spacexLink: "synthetic-mission" },
    rocket: { name: "Synthetic rocket" },
    tZero: { utc: "2026-01-01T00:00:00Z", precision: "second" },
    launchSiteId: "synthetic-pad",
    launchDirection: {
      azimuthGroundRelativeDeg: AZIMUTH_GROUND_RELATIVE_DEG,
      azimuthInertialDeg: 50,
    },
    targetOrbit: {
      perigeeAltitudeM: 280_000,
      apogeeAltitudeM: 290_000,
      inclinationDeg: 40,
    },
    vehicles: [
      {
        id: "booster",
        kind: "booster",
        name: "Synthetic booster",
        plannedEndPoint: {
          kind: "droneship",
          typicalPosition: {
            approximate: true,
            ...DRONESHIP,
            height: { heightAboveEllipsoidM: 0 },
            source: "invented for the tests",
            uncertainty: { kind: "radius", radiusM: 40_000 },
            basis: "published",
          },
          event: "landing",
        },
      },
      {
        id: "upper-stage",
        kind: "upper-stage",
        name: "Synthetic upper stage",
        plannedEndPoint: { kind: "orbit", event: "deployment" },
      },
      {
        id: "payload-batch",
        kind: "payload-batch",
        name: "Synthetic payloads",
        shownAt: { event: "deployment" },
      },
    ],
    events: EVENTS.map(([name, missionClockSeconds, vehicleIds]) => ({
      name,
      missionClockSeconds,
      vehicleIds,
    })),
  };
}

function given(
  altitudeM: number,
  downrangeDistanceM: number,
  groundRelativeSpeedMPerS: number,
  flightPathAngleDeg: number,
) {
  return {
    kind: "given",
    altitudeM,
    downrangeDistanceM,
    groundRelativeSpeedMPerS,
    flightPathAngleDeg,
  };
}

function entry(
  event: string,
  typicalMissionClockSeconds: number,
  state: Record<string, unknown>,
  phaseBefore?: Record<string, unknown>,
) {
  return {
    event,
    typicalMissionClockSeconds,
    state,
    ...(phaseBefore === undefined ? {} : { phaseBefore }),
  };
}

const FOLLOWS = { kind: "follows-from-flight" };

/** The vehicle profile, as `data/vehicle-profiles/` would hold it. */
export function syntheticProfile(): Record<string, unknown> {
  const air = (name: string, motion: string, beta: number) => ({
    name,
    motion,
    ballisticCoefficientKgPerM2: beta,
  });
  return {
    id: "synthetic-rocket-droneship",
    rocket: "Synthetic rocket",
    beforeSeparation: {
      vehicleKinds: ["booster", "upper-stage"],
      events: [
        entry("liftoff", 0, { kind: "launch-pad" }),
        entry(
          "max-q",
          70,
          given(12_000, 6_000, 440, 62),
          air("ascent", "powered", 12_000),
        ),
        entry(
          "main-engine-cutoff",
          150,
          given(68_000, 75_000, 2_150, 28),
          air("ascent", "powered", 12_000),
        ),
        entry(
          "stage-separation",
          154,
          FOLLOWS,
          air("ascent", "unpowered", 12_000),
        ),
      ],
    },
    afterSeparation: {
      booster: {
        events: [
          entry(
            "entry-burn-start",
            360,
            FOLLOWS,
            air("coast", "unpowered", 3_000),
          ),
          entry(
            "entry-burn-end",
            380,
            FOLLOWS,
            air("entry burn", "powered-aiming", 3_000),
          ),
          entry(
            "landing-burn-start",
            470,
            // Aimed above the droneship, wherever it waits.
            {
              kind: "aim-above-end",
              heightAboveSiteM: 3_500,
              downrangeOfSiteM: -800,
            },
            air("entry", "unpowered", 3_000),
          ),
          entry(
            "landing",
            495,
            { kind: "planned-end", heightAboveSiteM: 0 },
            air("landing", "landing-burn", 3_000),
          ),
        ],
      },
      "upper-stage": {
        events: [
          entry(
            "second-engine-start-1",
            160,
            FOLLOWS,
            air("coast", "unpowered", 4_000),
          ),
          // Within the ascent: the stage flies through it unchanged.
          entry("fairing-separation", 191.3, { kind: "within-phase" }),
          entry(
            "second-engine-cutoff-1",
            520,
            { kind: "transfer-to-target-orbit", altitudeM: 165_000 },
            {
              ...air("ascent", "powered-ascent", 4_000),
              thrustToWeightAtStart: 0.9,
              propellantFractionBurned: 0.84,
            },
          ),
          entry("second-engine-start-2", 3200, FOLLOWS, {
            name: "coast",
            motion: "coasting",
          }),
          entry(
            "second-engine-cutoff-2",
            3202,
            { kind: "target-orbit" },
            {
              name: "insertion burn",
              motion: "powered-to-orbit",
            },
          ),
          // It stays in orbit: its flight ends at its last event.
          entry("deployment", 3700, FOLLOWS, {
            name: "coast",
            motion: "coasting",
          }),
        ],
      },
    },
  };
}

export function readSyntheticPlan(
  record: unknown = syntheticRecord(),
): MissionPlan {
  return readMissionPlan(record, {
    eventCatalog: EVENT_CATALOG,
    sites: SITES,
  });
}

export function readSyntheticProfile(
  record: unknown = syntheticProfile(),
): VehicleProfile {
  return readVehicleProfile(record, EVENT_CATALOG);
}
