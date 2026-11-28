// A Falcon Heavy test plan, written by hand for the tests and published as
// no mission: two side boosters that return to Landing Zones 1 and 2, an
// expended center core whose trajectory ends at stage separation, and a
// second stage that reaches a low orbit and stays there. It holds the
// Falcon Heavy profile, data/vehicle-profiles/falcon-heavy.json, and the
// builder's chain of separations to the acceptance bar.
//
// The times of the side boosters' and the center core's events, and the
// second stage's to its first cutoff, are those SpaceX published for its
// Falcon Heavy launch of the Nancy Grace Roman Space Telescope (`roman`,
// 2026-08-30), as read in the sweep of 2026-11-14 (data/event-names.json,
// "wordingSources"; no copy of SpaceX's file is kept in this repository).
// The rest is invented for the tests and is no mission's: Roman went on
// to leave Earth's orbit, which this plan does not. The second stage's
// second burn, a second long, and its deployment keep sl-10-42's intervals
// after its first cutoff (data/missions/sl-10-42.json); the target orbit,
// a circular 200 km at 30°, flown east-northeast from LC-39A, is a low
// parking orbit of the kind a Falcon Heavy's second stage coasts on before
// its later burns; T-zero is Roman's day at noon; and which side booster
// lands where is the test's choice. Its launch direction follows from the
// orbit: from LC-39A, at 28.61° N, an inclination of 30° is flown at
// asin(cos 30° / cos 28.61°) = 80.6° in the inertial frame, and 80.0° over
// the ground once Earth's turning, 408 m/s east there, is taken from an
// orbital speed of about 7,780 m/s at 200 km.

import profileJson from "../../../../data/vehicle-profiles/falcon-heavy.json";
import type { TrajectoryPlan } from "../plan/mission-plan";
import { trajectoryPlan } from "../plan/mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import { EVENT_CATALOG, readPlan } from "./flight-15";

export const PROFILE = readVehicleProfile(profileJson, EVENT_CATALOG);

const SIDE_BOOSTERS = ["side-booster-1", "side-booster-2"];
const CENTER_CORE = "center-core";
const UPPER_STAGE = "upper-stage";
const ALL = [...SIDE_BOOSTERS, CENTER_CORE, UPPER_STAGE];

/** Each event: its name, its mission-clock time and the vehicles it concerns. */
const EVENTS: readonly (readonly [string, number, readonly string[]])[] = [
  ["liftoff", 0, ALL],
  ["max-q", 68, ALL],
  ["main-engine-cutoff", 144, SIDE_BOOSTERS],
  ["side-booster-separation", 147, [...SIDE_BOOSTERS, CENTER_CORE]],
  ["flip", 152, SIDE_BOOSTERS],
  ["boostback-burn-start", 163, SIDE_BOOSTERS],
  ["boostback-burn-end", 228, SIDE_BOOSTERS],
  ["main-engine-cutoff", 231, [CENTER_CORE]],
  ["stage-separation", 234, [CENTER_CORE, UPPER_STAGE]],
  ["second-engine-start-1", 240, [UPPER_STAGE]],
  ["fairing-separation", 255, [UPPER_STAGE]],
  ["entry-burn-start", 379, SIDE_BOOSTERS],
  ["entry-burn-end", 389, SIDE_BOOSTERS],
  ["landing-burn-start", 443, SIDE_BOOSTERS],
  ["landing", 460, SIDE_BOOSTERS],
  ["second-engine-cutoff-1", 508, [UPPER_STAGE]],
  ["second-engine-start-2", 3238, [UPPER_STAGE]],
  ["second-engine-cutoff-2", 3240, [UPPER_STAGE]],
  ["deployment", 3800, [UPPER_STAGE]],
];

/** The test plan's mission record, as `data/missions/` would hold one. */
export const MISSION_RECORD = {
  mission: { title: "Falcon Heavy test plan", spacexLink: "falcon-heavy-test" },
  rocket: { name: "Falcon Heavy", vehicleProfileId: "falcon-heavy" },
  tZero: { utc: "2026-08-30T12:00:00Z", precision: "second" },
  launchSiteId: "lc-39a",
  launchDirection: {
    azimuthGroundRelativeDeg: 80.0,
    azimuthInertialDeg: 80.6,
  },
  targetOrbit: {
    perigeeAltitudeM: 200_000,
    apogeeAltitudeM: 200_000,
    inclinationDeg: 30,
  },
  vehicles: [
    {
      id: "side-booster-1",
      kind: "booster",
      role: "side-booster",
      name: "Falcon Heavy side booster 1",
      plannedEndPoint: { kind: "fixed-site", siteId: "lz-1", event: "landing" },
    },
    {
      id: "side-booster-2",
      kind: "booster",
      role: "side-booster",
      name: "Falcon Heavy side booster 2",
      plannedEndPoint: { kind: "fixed-site", siteId: "lz-2", event: "landing" },
    },
    {
      id: CENTER_CORE,
      kind: "booster",
      role: "center-core",
      name: "Falcon Heavy center core",
      plannedEndPoint: { kind: "separation", event: "stage-separation" },
    },
    {
      id: UPPER_STAGE,
      kind: "upper-stage",
      name: "Falcon Heavy second stage",
      plannedEndPoint: { kind: "orbit", event: "deployment" },
    },
  ],
  events: EVENTS.map(([name, missionClockSeconds, vehicleIds]) => ({
    name,
    missionClockSeconds,
    vehicleIds,
  })),
};

/** The test plan, which has a launch direction and a target orbit. */
export const PLAN: TrajectoryPlan = trajectoryPlan(readPlan(MISSION_RECORD));
