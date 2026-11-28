// Starship Flight 15's data files, read as the trajectory builder takes
// them, for the tests. The tests import the data folder's JSON directly, so
// they always judge the files as they are.

import eventNamesJson from "../../../../data/event-names.json";
import missionRecordJson from "../../../../data/missions/starship-flight-15.json";
import sitesJson from "../../../../data/sites.json";
import profileJson from "../../../../data/vehicle-profiles/starship-both-stages-caught.json";
import { readEventCatalog } from "../plan/event-catalog";
import type { MissionPlan, TrajectoryPlan } from "../plan/mission-plan";
import { trajectoryPlan } from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import { readSites } from "../plan/sites";
import type { VehicleProfile } from "../plan/vehicle-profile";

export const EVENT_CATALOG = readEventCatalog(eventNamesJson);
export const SITES = readSites(sitesJson);

export const MISSION_RECORD: unknown = missionRecordJson;
export const PROFILE_RECORD: unknown = profileJson;

/**
 * A copy of a JSON value with the value at a path changed, the path written
 * as error messages write it, without its root: `events[12].name`.
 */
export function edited(
  json: unknown,
  path: string,
  change: (value: unknown) => unknown,
): unknown {
  const copy = JSON.parse(JSON.stringify(json)) as Record<string, unknown>;
  const keys = path.match(/[^.[\]]+/g) ?? [];
  let parent = copy;
  for (const key of keys.slice(0, -1)) {
    parent = parent[key] as Record<string, unknown>;
  }
  const last = keys.at(-1) ?? "";
  parent[last] = change(parent[last]);
  return copy;
}

export function readPlan(record: unknown = MISSION_RECORD): MissionPlan {
  return readMissionPlan(record, {
    eventCatalog: EVENT_CATALOG,
    sites: SITES,
  });
}

export function readProfile(record: unknown = PROFILE_RECORD): VehicleProfile {
  return readVehicleProfile(record, EVENT_CATALOG);
}

/** Flight 15's plan, which has a launch direction and a target orbit. */
export const PLAN: TrajectoryPlan = trajectoryPlan(readPlan());
export const PROFILE = readProfile();
