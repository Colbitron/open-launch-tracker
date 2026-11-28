// Starlink Group 10-42's data files (sl-10-42, the first Falcon 9 mission
// in the repository), read as the trajectory builder takes them, for the
// tests; and the same mission with its times moved, so that the tests hold
// the Falcon 9 profile to more than one timeline. The tests import the
// data folder's JSON directly, so they always judge the files as they are.

import droneshipPositionsJson from "../../../../data/droneship-positions.json";
import missionRecordJson from "../../../../data/missions/sl-10-42.json";
import profileJson from "../../../../data/vehicle-profiles/falcon-9-droneship.json";
import { readDroneshipPositions } from "../plan/droneship-positions";
import type { TrajectoryPlan } from "../plan/mission-plan";
import { trajectoryPlan } from "../plan/mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import type { VehicleProfile } from "../plan/vehicle-profile";
import { EVENT_CATALOG, readPlan, SITES } from "./flight-15";

export const MISSION_RECORD: unknown = missionRecordJson;

export const PROFILE = readVehicleProfile(profileJson, EVENT_CATALOG);

/**
 * The Falcon 9 profile with its second stage's first burn burning another
 * share of the stage's mass, for the tests of a profile with less reach:
 * 0.82 is the share it burned before 2026-11-18.
 */
export function profileBurning(
  propellantFractionBurned: number,
): VehicleProfile {
  const json = JSON.parse(JSON.stringify(profileJson)) as {
    afterSeparation: Record<
      string,
      {
        events: {
          event: string;
          phaseBefore?: { propellantFractionBurned?: number };
        }[];
      }
    >;
  };
  const firstBurn = json.afterSeparation["upper-stage"]?.events.find(
    ({ event }) => event === "second-engine-cutoff-1",
  )?.phaseBefore;
  if (firstBurn === undefined) throw new Error("No first burn.");
  firstBurn.propellantFractionBurned = propellantFractionBurned;
  return readVehicleProfile(json, EVENT_CATALOG);
}

export const DRONESHIP_POSITIONS = readDroneshipPositions(
  droneshipPositionsJson,
  SITES,
);

/** sl-10-42's plan, which has a launch direction and a target orbit. */
export const PLAN: TrajectoryPlan = trajectoryPlan(readPlan(MISSION_RECORD));

/**
 * Times for a second mission of this kind, invented for the tests: every
 * event of the flight moved from sl-10-42's by 1 to 111 s, within the
 * range of a Starlink mission's timeline, and the second burn kept a
 * second long, as sl-10-42's is. Max Q moves by only a second: the
 * shared ascent is a path between given states, so its thrust at liftoff
 * moves with Max Q's time, by about 0.04 g a second, and the profile's
 * states give liftoff thrust inside its bounds only within about a second
 * earlier or two later (see the profile's Max Q).
 */
const SHIFTED_TIMES: Readonly<Record<string, number>> = {
  "max-q": 73,
  "main-engine-cutoff": 147,
  "stage-separation": 150,
  "second-engine-start-1": 157,
  "fairing-separation": 182,
  "entry-burn-start": 365,
  "entry-burn-end": 388,
  "landing-burn-start": 480,
  landing: 503,
  "second-engine-cutoff-1": 523,
  "second-engine-start-2": 3290,
  "second-engine-cutoff-2": 3291,
  deployment: 3700,
};

/** sl-10-42 with its times moved to `SHIFTED_TIMES`. */
export const SHIFTED_PLAN: TrajectoryPlan = trajectoryPlan(
  readPlan({
    ...(missionRecordJson as object),
    events: missionRecordJson.events.map((event) => ({
      ...event,
      missionClockSeconds:
        SHIFTED_TIMES[event.name] ?? event.missionClockSeconds,
    })),
  }),
);
