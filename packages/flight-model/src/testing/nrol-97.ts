// NROL-97's data files (nrol97, SpaceX's Falcon Heavy launch of
// 2026-10-02 for the NRO), read as the trajectory builder takes them, for
// the tests. The tests import the data folder's JSON directly, so they
// always judge the files as they are.

import missionRecordJson from "../../../../data/missions/nrol97.json";
import profileJson from "../../../../data/vehicle-profiles/falcon-heavy.json";
import type { TrajectoryPlan } from "../plan/mission-plan";
import { trajectoryPlan } from "../plan/mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import { EVENT_CATALOG, readPlan } from "./flight-15";

export const MISSION_RECORD: unknown = missionRecordJson;

export const PROFILE = readVehicleProfile(profileJson, EVENT_CATALOG);

/**
 * NROL-97's plan, which has a launch direction, an estimate, and no target
 * orbit, since only its boosters have planned ends.
 */
export const PLAN: TrajectoryPlan = trajectoryPlan(readPlan(MISSION_RECORD));

/** NROL-97's plan, flown at another launch heading, over the ground. */
export function planHeadingDeg(azimuthDeg: number): TrajectoryPlan {
  const record = JSON.parse(JSON.stringify(MISSION_RECORD)) as {
    launchDirection: Record<string, unknown>;
  };
  record.launchDirection.azimuthGroundRelativeDeg = azimuthDeg;
  record.launchDirection.azimuthInertialDeg = azimuthDeg;
  return trajectoryPlan(readPlan(record));
}
