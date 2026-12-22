// Starship Flights 13 to 16 as the generation job would see each before it
// flew, for the tests of rule 1's Starship match and of the in-flight
// upgrade: each flight's record assembled from SpaceX's saved timelines
// (Flight 15's from its snapshot; 13, 14 and 16 from starship-timelines.json,
// their post-launch timelines alone, SpaceX's prose left out) with SpaceX's list's pad and
// return site, and an orbit for a flight as rule 1 would find it measured.

import eventNamesJson from "../../../../data/event-names.json";
import flight15DetailJson from "../../../../data/snapshots/spacex/starship-flight-15/mission-detail.json";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import droneshipJson from "../../../../data/droneship-positions.json";
import knownOrbitsJson from "../../../../data/known-orbits.json";
import usualJson from "../../../../data/usual-launch-directions.json";
import falcon9ProfileJson from "../../../../data/vehicle-profiles/falcon-9-droneship.json";
import starshipProfileJson from "../../../../data/vehicle-profiles/starship-both-stages-caught.json";
import { assembleMissionRecord } from "../generating/assemble-mission-record";
import type { GeneratedMissionRecord } from "../generating/assemble-mission-record";
import { readEventWordings } from "../generating/event-wordings";
import { generateEvents } from "../generating/generate-events";
import { readSpaceXSiteNames } from "../generating/spacex-site-names";
import { earthFixedFromGeodetic } from "../geometry/geodesy";
import type { Orbit } from "../geometry/orbit";
import { greenwichMeanSiderealAngleRad } from "../geometry/sidereal-angle";
import { asin, atan2, hypot, tan } from "../math/math";
import { readDroneshipPositions } from "../plan/droneship-positions";
import { readEventCatalog } from "../plan/event-catalog";
import { readKnownOrbits } from "../plan/known-orbits";
import type { MeasuredOrbit } from "../plan/measured-orbit";
import type { MissionPlan } from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import type { LaunchWithMeasuredOrbit } from "../plan/similar-launch";
import { starshipFlightFacts } from "../plan/similar-launch";
import { readUsualLaunchDirections } from "../plan/usual-launch-directions";
import { SITES } from "./flight-15";
import timelinesJson from "./starship-timelines.json";

const DEGREE = Math.PI / 180;

export const EVENT_CATALOG = readEventCatalog(eventNamesJson);
const droneshipPositions = readDroneshipPositions(droneshipJson, SITES);
export const STARSHIP_PROFILE = readVehicleProfile(
  starshipProfileJson,
  EVENT_CATALOG,
);

/** What laying an orbit, drawing to staging and publishing need of the data folder. */
export const REFERENCES = {
  eventCatalog: EVENT_CATALOG,
  sites: SITES,
  droneshipPositions,
  knownOrbits: readKnownOrbits(knownOrbitsJson, SITES, droneshipPositions),
  usualLaunchDirections: readUsualLaunchDirections(usualJson, SITES),
  profiles: [
    readVehicleProfile(falcon9ProfileJson, EVENT_CATALOG),
    STARSHIP_PROFILE,
  ],
};

/**
 * Each flight's T-zero, pad and return site, as SpaceX's mission list gives
 * the pad and return site. Flights 15 and 16's T-zeros are to the second;
 * 13 and 14's are only the day SpaceX's list gives, enough for the 90 days.
 * Flights 15 and 16 deploy Starlink Group 31 (31-2 and 31-3); 13 and 14 are
 * given the same group here, which no source says, so that only what
 * SpaceX's files say decides between them.
 */
export const FLIGHTS = {
  13: {
    detail: timelinesJson["starship-flight-13"],
    tZeroUtc: "2026-07-24T00:00:00Z",
    returnSite: "Expended",
    starlinkGroup: 31,
  },
  14: {
    detail: timelinesJson["starship-flight-14"],
    tZeroUtc: "2026-09-28T00:00:00Z",
    returnSite: "Expended",
    starlinkGroup: 31,
  },
  15: {
    detail: flight15DetailJson,
    tZeroUtc: "2026-11-13T22:47:36Z",
    returnSite: "Mechazilla",
    starlinkGroup: 31,
  },
  16: {
    detail: timelinesJson["starship-flight-16"],
    tZeroUtc: "2026-12-21T21:13:56Z",
    returnSite: "Mechazilla",
    starlinkGroup: 31,
  },
} as const;

export type FlightNumber = keyof typeof FLIGHTS;

/** A flight's generated record and plan, assembled as an Upcoming mission at its T-zero. */
export function upcomingFlight(flight: FlightNumber): {
  record: GeneratedMissionRecord;
  plan: MissionPlan;
} {
  const { detail, tZeroUtc, returnSite } = FLIGHTS[flight];
  const events = generateEvents(
    {
      rocket: "Starship",
      timelines: {
        // Pre-launch entries change nothing after liftoff, which is all
        // these tests read; only Flight 15's snapshot keeps them.
        preLaunchTimeline:
          "preLaunchTimeline" in detail
            ? detail.preLaunchTimeline.timelineEntries
            : [],
        postLaunchTimeline: detail.postLaunchTimeline.timelineEntries,
      },
      hasTZero: true,
    },
    {
      eventCatalog: EVENT_CATALOG,
      wordings: readEventWordings(eventNamesJson, EVENT_CATALOG),
    },
  );
  const mission = assembleMissionRecord(
    {
      link: detail.missionId,
      listEntry: {
        title: detail.title,
        vehicle: "Starship",
        launchSite: "Pad 2, Starbase",
        returnSite,
        missionStatus: "upcoming",
      },
      events,
      tZero: {
        utc: tZeroUtc,
        precision: "second",
        source: "https://ll.thespacedevs.com/2.3.0/launches/an-invented-id/",
        sourceField: "net",
      },
      repeatedTitles: new Map(),
    },
    {
      eventCatalog: EVENT_CATALOG,
      sites: SITES,
      siteNames: readSpaceXSiteNames(siteNamesJson, SITES),
    },
  );
  if (mission.refused) throw new Error("The assembly was refused.");
  return { record: mission.record, plan: mission.plan };
}

/**
 * Flight 15's orbit as its hand-written record gives it, 264 by 277 km at
 * 30.5°, flown southeast: the payloads' orbit from SpaceX's figures. The
 * node is the one a southeast direct ascent from the pad gives at T-zero,
 * derived here, since the record keeps only the direction.
 */
export const FLIGHT_15_ORBIT: Orbit = {
  perigeeAltitudeM: 264_000,
  apogeeAltitudeM: 277_000,
  inclinationRad: 30.5 * DEGREE,
};

/** An orbit measured at a flight's T-zero, its node on the pad's southeast pass. */
export function measuredSoutheast(
  flight: FlightNumber,
  orbit: Orbit,
  launchDesignator: string,
): MeasuredOrbit {
  const pad = SITES.get("starbase-pad-2");
  if (pad === undefined) throw new Error("No Starbase Pad 2.");
  const tZeroMs = Date.parse(FLIGHTS[flight].tZeroUtc);
  const [x, y, z] = earthFixedFromGeodetic(pad.position);
  const latitude = atan2(z, hypot(x, y));
  const delta = asin(tan(latitude) / tan(orbit.inclinationRad));
  return {
    launchDesignator,
    orbit,
    ascendingNodeRightAscensionRad:
      pad.position.longitudeRad -
      Math.PI +
      delta +
      greenwichMeanSiderealAngleRad(tZeroMs),
    epochMs: tZeroMs,
    elementSetCount: 1,
  };
}

/** A flight as rule 1 finds it among launches with measured orbits. */
export function launchWithOrbit(
  flight: FlightNumber,
  query: LaunchWithMeasuredOrbit["query"] = "supplemental",
): LaunchWithMeasuredOrbit {
  const { detail, tZeroUtc, returnSite, starlinkGroup } = FLIGHTS[flight];
  return {
    name: detail.title,
    spacexLink: detail.missionId,
    tZeroMs: Date.parse(tZeroUtc),
    padSiteId: "starbase-pad-2",
    // The designator is an invented one: only the orbit is used.
    measured: measuredSoutheast(flight, FLIGHT_15_ORBIT, "2026-001"),
    query,
    starship: starshipFlightFacts(
      readMissionPlan(upcomingFlight(flight).record, {
        eventCatalog: EVENT_CATALOG,
        sites: SITES,
      }),
      starlinkGroup,
      returnSite,
    ),
  };
}
