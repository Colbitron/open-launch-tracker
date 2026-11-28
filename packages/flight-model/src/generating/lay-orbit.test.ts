// Rules 1 and 2 on a generated record, in order, ahead of rule 3: a similar
// launch's measured orbit first, the table of known orbits next, and the
// record left for rule 3 when neither gives one. The record is sl-10-42's
// timelines assembled as an Upcoming mission under another link; the
// similar launches and their orbits are invented.

import { describe, expect, test } from "vitest";
import droneshipJson from "../../../../data/droneship-positions.json";
import eventNamesJson from "../../../../data/event-names.json";
import knownOrbitsJson from "../../../../data/known-orbits.json";
import missionDetailJson from "../../../../data/snapshots/spacex/sl-10-42/mission-detail.json";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import usualJson from "../../../../data/usual-launch-directions.json";
import profileJson from "../../../../data/vehicle-profiles/falcon-9-droneship.json";
import { earthFixedFromGeodetic } from "../geometry/geodesy";
import type { Orbit } from "../geometry/orbit";
import { greenwichMeanSiderealAngleRad } from "../geometry/sidereal-angle";
import { readDroneshipPositions } from "../plan/droneship-positions";
import { readEventCatalog } from "../plan/event-catalog";
import { readKnownOrbits } from "../plan/known-orbits";
import { nodeRegressionRateRadPerS } from "../plan/measured-orbit";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import type { LaunchWithMeasuredOrbit } from "../plan/similar-launch";
import { readUsualLaunchDirections } from "../plan/usual-launch-directions";
import { SITES } from "../testing/flight-15";
import { profileBurning } from "../testing/sl-10-42";
import { assembleMissionRecord } from "./assemble-mission-record";
import { drawAscentToStaging } from "./ascent-to-staging";
import { readEventWordings } from "./event-wordings";
import { generateEvents } from "./generate-events";
import { layLaunchDirectionAndOrbit } from "./lay-orbit";
import { readSpaceXSiteNames } from "./spacex-site-names";

const DEGREE = Math.PI / 180;
const DAY_MS = 86_400_000;
const eventCatalog = readEventCatalog(eventNamesJson);
const PROFILE = readVehicleProfile(profileJson, eventCatalog);
const droneshipPositions = readDroneshipPositions(droneshipJson, SITES);
const references = {
  eventCatalog,
  sites: SITES,
  droneshipPositions,
  knownOrbits: readKnownOrbits(knownOrbitsJson, SITES, droneshipPositions),
  usualLaunchDirections: readUsualLaunchDirections(usualJson, SITES),
  profiles: [PROFILE],
};
const T_ZERO = "2026-12-01T12:00:00Z";

/** sl-10-42's timelines, assembled as an Upcoming mission under another link, from a pad SpaceX's list names. */
function assembled(link: string, launchSite: string) {
  const events = generateEvents(
    {
      rocket: "Falcon 9",
      timelines: {
        preLaunchTimeline: missionDetailJson.preLaunchTimeline.timelineEntries,
        postLaunchTimeline:
          missionDetailJson.postLaunchTimeline.timelineEntries,
      },
    },
    { eventCatalog, wordings: readEventWordings(eventNamesJson, eventCatalog) },
  );
  const mission = assembleMissionRecord(
    {
      link,
      listEntry: {
        title: "Starlink Mission",
        vehicle: "Falcon 9",
        launchSite,
        returnSite: "Droneship",
        missionStatus: "upcoming",
      },
      events,
      tZero: {
        utc: T_ZERO,
        precision: "minute",
        source: "https://ll.thespacedevs.com/2.3.0/launches/an-invented-id/",
        sourceField: "net",
      },
      repeatedTitles: new Map(),
    },
    {
      eventCatalog,
      sites: SITES,
      siteNames: readSpaceXSiteNames(siteNamesJson, SITES),
    },
  );
  if (mission.refused) throw new Error("The assembly was refused.");
  return mission;
}

/**
 * An invented earlier launch from a pad whose first sets, two days after
 * its T-zero, put the pad on the pass given, or a quarter turn off both.
 */
function launchWith(
  spacexLink: string,
  padSiteId: string,
  daysBefore: number,
  orbit: Orbit,
  pass: "north" | "south" | "neither",
): LaunchWithMeasuredOrbit {
  const pad = SITES.get(padSiteId);
  if (pad === undefined) throw new Error(`No site ${padSiteId}.`);
  const tZeroMs = Date.parse(T_ZERO) - daysBefore * DAY_MS;
  const epochMs = tZeroMs + 2 * DAY_MS;
  const [x, y, z] = earthFixedFromGeodetic(pad.position);
  const latitude = Math.atan2(z, Math.hypot(x, y));
  const delta = Math.asin(Math.tan(latitude) / Math.tan(orbit.inclinationRad));
  const lambda = pad.position.longitudeRad;
  const nodeAtTZero =
    pass === "north"
      ? lambda - delta
      : pass === "south"
        ? lambda - Math.PI + delta
        : lambda - delta + Math.PI / 2;
  return {
    name: `Starlink Group ${spacexLink.slice(3)}`,
    spacexLink,
    padSiteId,
    tZeroMs,
    measured: {
      launchDesignator: "2026-246",
      orbit,
      ascendingNodeRightAscensionRad:
        nodeAtTZero +
        greenwichMeanSiderealAngleRad(tZeroMs) +
        (nodeRegressionRateRadPerS(orbit) * (epochMs - tZeroMs)) / 1000,
      epochMs,
      elementSetCount: 27,
    },
    query: "first",
  };
}

const GROUP_10: Orbit = {
  perigeeAltitudeM: 279_000,
  apogeeAltitudeM: 279_000,
  inclinationRad: 53.16 * DEGREE,
};

/** A record's fields, whatever its type says it holds. */
const fields = (record: object) => record as Readonly<Record<string, unknown>>;

const codes = (reports: readonly { readonly code: string }[]) =>
  reports.map(({ code }) => code);

describe("a Starlink Group 10 mission from SLC-40, which the table of known orbits has a row for", () => {
  const mission = assembled("sl-10-99", "SLC-40, Florida");

  test("takes a similar launch's orbit first, which rule 3 then leaves alone", () => {
    const similar = launchWith("sl-10-98", "slc-40", 20, GROUP_10, "north");
    const laid = layLaunchDirectionAndOrbit(
      mission,
      { launchesWithMeasuredOrbits: [similar] },
      references,
    );
    if (laid.refused) throw new Error("Refused.");
    expect(codes(laid.reports)).toEqual(["orbit-laid-from-similar-launch"]);
    expect(laid.by).toBe("similar-launch");
    const named = {
      name: "Starlink Group 10-98",
      spacexLink: "sl-10-98",
      launchDesignator: "2026-246",
      tZeroUtc: "2026-11-11T12:00:00Z",
    };
    expect(laid.similarLaunch).toEqual(named);
    // What the mission file's orbitTakenFrom is published from.
    expect(laid.display?.orbitTakenFrom).toEqual({
      name: "Starlink Group 10-98",
      tZeroMs: Date.parse("2026-11-11T12:00:00Z"),
    });
    expect(fields(laid.record).targetOrbit).toMatchObject({
      perigeeAltitudeM: 279_000,
      inclinationDeg: 53.16,
      similarLaunch: named,
    });
    expect(fields(laid.record).launchDirection).toMatchObject({
      direction: "northeast",
      azimuthInertialDeg: 43.1,
    });
    expect(
      laid.plan.vehicles.map(({ id, plannedEnd }) => [id, plannedEnd?.kind]),
    ).toEqual([
      ["booster", "droneship"],
      ["upper-stage", "orbit"],
      ["payload-batch", undefined],
    ]);
    const [booster] = fields(laid.record).vehicles as readonly {
      plannedEndPoint?: { chosenRow?: string };
    }[];
    expect(booster?.plannedEndPoint?.chosenRow).toBe(
      "slc-40-starlink-53-degree-shell-northeast",
    );

    const staged = drawAscentToStaging(
      { record: laid.record, plan: laid.plan },
      {},
      references,
    );
    expect(staged).toMatchObject({ refused: false, drawn: false });
    expect(codes(staged.reports)).toEqual(["ascent-not-drawn-plan-given"]);
  });

  test("takes the table's row where the similar launch's pass is not decided", () => {
    const similar = launchWith("sl-10-98", "slc-40", 20, GROUP_10, "neither");
    const laid = layLaunchDirectionAndOrbit(
      mission,
      { launchesWithMeasuredOrbits: [similar] },
      references,
    );
    if (laid.refused) throw new Error("Refused.");
    expect(codes(laid.reports)).toEqual([
      "similar-launch-not-used",
      "orbit-laid-from-known-orbit",
    ]);
    expect(laid.by).toBe("known-orbit");
    expect(laid.similarLaunch).toBeUndefined();
    expect(laid.display).not.toHaveProperty("orbitTakenFrom");
    expect(fields(laid.record).targetOrbit).toMatchObject({
      knownOrbitRowId: "slc-40-starlink-group-10-droneship-northeast",
    });
  });
});

describe("a Starlink Group 15 mission from SLC-4E, which the table has no row for", () => {
  const mission = assembled("sl-15-21", "SLC-4E, California");
  const GROUP_15: Orbit = {
    perigeeAltitudeM: 261_000,
    apogeeAltitudeM: 266_000,
    inclinationRad: 70 * DEGREE,
  };
  const similar = launchWith("sl-15-18", "slc-4e", 38, GROUP_15, "south");

  test("takes a similar launch's 70° orbit, flown southeast from Vandenberg, which rule 3 then leaves alone", () => {
    const laid = layLaunchDirectionAndOrbit(
      mission,
      { launchesWithMeasuredOrbits: [similar] },
      references,
    );
    if (laid.refused) throw new Error("Refused.");
    expect(codes(laid.reports)).toEqual(["orbit-laid-from-similar-launch"]);
    expect(laid.by).toBe("similar-launch");
    expect(fields(laid.record).targetOrbit).toMatchObject({
      perigeeAltitudeM: 261_000,
      apogeeAltitudeM: 266_000,
      inclinationDeg: 70,
    });
    expect(fields(laid.record).launchDirection).toMatchObject({
      direction: "southeast",
    });
    const [booster] = fields(laid.record).vehicles as readonly {
      plannedEndPoint?: { chosenRow?: string };
    }[];
    expect(booster?.plannedEndPoint?.chosenRow).toBe(
      "slc-4e-starlink-groups-11-15-17",
    );
    const staged = drawAscentToStaging(
      { record: laid.record, plan: laid.plan },
      {},
      references,
    );
    expect(codes(staged.reports)).toEqual(["ascent-not-drawn-plan-given"]);
  });

  test("passes over the similar launch where the orbit is past the profile's reach, saying its thrust is too little", () => {
    // The profile as it was before 2026-11-18, burning 82 % of the second
    // stage's mass in its first burn, reaches 64° from SLC-4E and no more.
    const laid = layLaunchDirectionAndOrbit(
      mission,
      { launchesWithMeasuredOrbits: [similar] },
      {
        ...references,
        profiles: [profileBurning(0.82)],
      },
    );
    expect(laid).toMatchObject({ refused: false, laid: false });
    if (laid.refused) return;
    expect(codes(laid.reports)).toEqual(["orbit-not-laid-not-buildable"]);
    expect(laid.reports[0]?.message).toContain(
      "the profile's thrust, burning its propellant fraction unthrottled, gives less change of speed than it needs",
    );
    expect(laid.reports[0]?.message).not.toContain("could not be solved for");
  });
});
