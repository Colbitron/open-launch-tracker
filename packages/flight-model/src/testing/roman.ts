// The Roman Space Telescope's data files (roman, SpaceX's Falcon Heavy
// launch of 2026-08-30, the first Falcon Heavy mission in the repository),
// read as the trajectory builder takes them, for the tests. The tests
// import the data folder's JSON directly, so they always judge the files
// as they are.

import missionRecordJson from "../../../../data/missions/roman.json";
import profileJson from "../../../../data/vehicle-profiles/falcon-heavy-earth-departure.json";
import type { TrajectoryPlan } from "../plan/mission-plan";
import { trajectoryPlan } from "../plan/mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import { EVENT_CATALOG, readPlan } from "./flight-15";

export const MISSION_RECORD: unknown = missionRecordJson;

export const PROFILE_JSON: unknown = profileJson;

export const PROFILE = readVehicleProfile(profileJson, EVENT_CATALOG);

/** Roman's plan, which has a launch direction and a target orbit. */
export const PLAN: TrajectoryPlan = trajectoryPlan(readPlan(MISSION_RECORD));
