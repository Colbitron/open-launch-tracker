// Artemis I's and Artemis II's data files (artemis-i and artemis-ii, NASA's
// SLS launches of 2022-11-16 and 2026-04-01, the first missions that are
// not SpaceX's), read as the trajectory builder takes them, for the tests.
// The tests import the data folder's JSON directly, so they always judge
// the files as they are.

import artemisIJson from "../../../../data/missions/artemis-i.json";
import artemisIiJson from "../../../../data/missions/artemis-ii.json";
import highEarthOrbitJson from "../../../../data/vehicle-profiles/sls-block-1-high-earth-orbit.json";
import transLunarInjectionJson from "../../../../data/vehicle-profiles/sls-block-1-trans-lunar-injection.json";
import type { TrajectoryPlan } from "../plan/mission-plan";
import { trajectoryPlan } from "../plan/mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import type { VehicleProfile } from "../plan/vehicle-profile";
import { EVENT_CATALOG, readPlan } from "./flight-15";

/** One Artemis mission's record and profile, as files and as read. */
export interface ArtemisMission {
  readonly id: string;
  readonly record: unknown;
  readonly profileJson: unknown;
  readonly plan: TrajectoryPlan;
  readonly profile: VehicleProfile;
}

function mission(
  id: string,
  record: unknown,
  profileJson: unknown,
): ArtemisMission {
  return {
    id,
    record,
    profileJson,
    plan: trajectoryPlan(readPlan(record)),
    profile: readVehicleProfile(profileJson, EVENT_CATALOG),
  };
}

export const ARTEMIS_I = mission(
  "artemis-i",
  artemisIJson,
  transLunarInjectionJson,
);

export const ARTEMIS_II = mission(
  "artemis-ii",
  artemisIiJson,
  highEarthOrbitJson,
);
