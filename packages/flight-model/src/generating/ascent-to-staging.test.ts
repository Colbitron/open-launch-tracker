// Rule 3 on a generated record: an Upcoming Falcon 9 with no known orbit is
// drawn only as far as staging, on an estimated heading, and published so;
// one the table of known orbits has a row for is left to rule 2. The record
// is sl-10-42's, assembled from its saved mission detail, once as if from
// Vandenberg, where the table has no row for its family, and once from
// SLC-40, where it has.

import { describe, expect, test } from "vitest";
import droneshipJson from "../../../../data/droneship-positions.json";
import eventNamesJson from "../../../../data/event-names.json";
import knownOrbitsJson from "../../../../data/known-orbits.json";
import missionDetailJson from "../../../../data/snapshots/spacex/sl-10-42/mission-detail.json";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import usualJson from "../../../../data/usual-launch-directions.json";
import profileJson from "../../../../data/vehicle-profiles/falcon-9-droneship.json";
import { readDroneshipPositions } from "../plan/droneship-positions";
import { readEventCatalog } from "../plan/event-catalog";
import { readKnownOrbits } from "../plan/known-orbits";
import { readMissionPlan } from "../plan/read-mission-plan";
import { readUsualLaunchDirections } from "../plan/usual-launch-directions";
import { readVehicleProfile } from "../plan/read-vehicle-profile";
import { crossFileInconsistencies } from "../published-files/cross-file";
import { parseMissionFile } from "../published-files/mission-file/parse";
import { parseStatusFile } from "../published-files/status-file/parse";
import { FIRST_REVISIONS, publishMission } from "../publishing/publish-mission";
import { expectRefusal } from "../testing/expect-refusal";
import { edited, SITES } from "../testing/flight-15";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import { trajectorySpan } from "../trajectory/sample-trajectory";
import { assembleMissionRecord } from "./assemble-mission-record";
import { drawAscentToStaging } from "./ascent-to-staging";
import { readEventWordings } from "./event-wordings";
import { generateEvents } from "./generate-events";
import { readSpaceXSiteNames } from "./spacex-site-names";

const eventCatalog = readEventCatalog(eventNamesJson);
const PROFILE = readVehicleProfile(profileJson, eventCatalog);
const references = {
  eventCatalog,
  sites: SITES,
  usualLaunchDirections: readUsualLaunchDirections(usualJson, SITES),
  knownOrbits: readKnownOrbits(
    knownOrbitsJson,
    SITES,
    readDroneshipPositions(droneshipJson, SITES),
  ),
  profiles: [PROFILE],
};
const T_ZERO = "2026-12-01T12:00:00Z";

/** sl-10-42's generated record, as an Upcoming mission from a pad SpaceX's list names. */
function assembled(launchSite: string) {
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
      link: missionDetailJson.missionId,
      listEntry: {
        title: missionDetailJson.title,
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

describe("an Upcoming Falcon 9 from Vandenberg with no known orbit", () => {
  const drawn = drawAscentToStaging(
    assembled("SLC-4E, California"),
    { launchId: "an-invented-id", orbitType: "LEO" },
    references,
  );
  if (drawn.refused || drawn.display === undefined) {
    throw new Error("Not drawn.");
  }
  const published = publishMission(
    {
      missionId: drawn.display.missionId,
      plan: drawn.plan,
      display: drawn.display,
      profile: PROFILE,
    },
    {
      publishedAtMs: Date.parse(T_ZERO) - 3_600_000,
      revisions: FIRST_REVISIONS,
    },
  );
  const [trajectoryText, missionText, statusText] = published.files;
  const files = {
    trajectories: parseTrajectoryFile(trajectoryText.text),
    mission: parseMissionFile(missionText.text),
    status: parseStatusFile(statusText.text),
  };
  const staging = drawn.plan.events.find(
    ({ name }) => name === "stage-separation",
  );

  test("is drawn on the middle of the pad's southern half, as an estimate over the whole half, with no target orbit", () => {
    expect(drawn.drawn).toBe(true);
    expect(drawn.reports.map(({ code }) => code)).toEqual([
      "ascent-drawn-to-staging",
    ]);
    expect(drawn.record.launchDirection).toMatchObject({
      azimuthGroundRelativeDeg: 180,
      azimuthInertialDeg: 180,
      source: "estimate",
      estimateRange: { fromDeg: 90, toDeg: 270 },
    });
    expect(drawn.plan.targetOrbit).toBeUndefined();
    expect(
      drawn.plan.vehicles.map(({ id, plannedEnd }) => [id, plannedEnd]),
    ).toEqual([
      ["booster", { kind: "drawn-to-separation", event: "stage-separation" }],
      [
        "upper-stage",
        { kind: "drawn-to-separation", event: "stage-separation" },
      ],
      ["payload-batch", undefined],
    ]);
  });

  test("publishes the booster and the second stage only to stage separation, every point but the first approximate, their later events listed", () => {
    expect(
      published.unfinished.map(({ vehicleId, why }) => [vehicleId, why]),
    ).toEqual([
      ["booster", "drawn-to-separation"],
      ["upper-stage", "drawn-to-separation"],
    ]);
    expect(published.withoutTrajectory).toEqual([]);
    for (const trajectory of files.trajectories.trajectories) {
      expect(trajectorySpan(trajectory).endMissionClockSeconds).toBe(
        staging?.missionClockSeconds,
      );
      const approximate = trajectory.phases.flatMap(({ points }) =>
        points.map(({ label }) => label.approximate),
      );
      expect(approximate[0]).toBe(false);
      expect(new Set(approximate.slice(1))).toEqual(new Set([true]));
    }
    // The landing and the deployment are still events of the mission.
    const names = files.trajectories.events.map(({ name }) => name);
    expect(names).toContain("landing");
    expect(names).toContain("deployment");
  });

  test("its mission file says the heading is estimated only as southward and that it is drawn only to staging, and the files agree", () => {
    expect(files.mission.launchDirectionEstimatedAs).toBe("south");
    expect(files.mission.drawnOnlyToStaging).toBe(true);
    expect(files.mission).not.toHaveProperty("launchDirectionKnownOnlyAs");
    expect(crossFileInconsistencies(files)).toEqual([]);
  });

  test("the readers take a drawn-to-separation end only at a separation, and the mission file's keys only as a half and as true", () => {
    expectRefusal(
      () =>
        readMissionPlan(
          edited(
            drawn.record,
            "vehicles[1].plannedEndPoint.event",
            () => "second-engine-cutoff-1",
          ),
          references,
        ),
      "missionRecord.vehicles[1].plannedEndPoint.event",
      /a "drawn-to-separation" end is at the vehicle's last separation, but "second-engine-cutoff-1" separates no vehicles/,
    );
    expectRefusal(
      () =>
        parseMissionFile(missionText.text.replace('"south"', '"southerly"')),
      "file.launchDirectionEstimatedAs",
      /"north" or "east" or "south" or "west"/,
    );
    expectRefusal(
      () =>
        parseMissionFile(
          missionText.text.replace(
            '"drawnOnlyToStaging":true',
            '"drawnOnlyToStaging":false',
          ),
        ),
      "file.drawnOnlyToStaging",
      /must be true where present/,
    );
  });
});

test("a mission whose row of the table of known orbits rule 2 passed over is still drawn to staging, naming the row", () => {
  const mission = assembled("SLC-40, Florida");
  const drawn = drawAscentToStaging(
    mission,
    { launchId: "an-invented-id", orbitType: "LEO" },
    references,
  );
  expect(drawn).toMatchObject({ refused: false, drawn: true });
  expect(drawn.reports.map(({ code }) => code)).toEqual([
    "ascent-drawn-to-staging",
  ]);
  expect(JSON.stringify(drawn.refused ? null : drawn.record)).toContain(
    'the table of known orbits\' row for it, \\"slc-40-starlink-group-10-droneship-northeast\\", could not be laid in by rule 2',
  );
});
