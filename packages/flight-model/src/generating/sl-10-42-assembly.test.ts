// The generator against a record written by hand: assembling Starlink
// Group 10-42's record (sl-10-42) from its saved mission detail gives the
// vehicles and events of the hand-written record, their names and the
// generator's marker aside, which the two may differ in.

import { expect, test } from "vitest";
import eventNamesJson from "../../../../data/event-names.json";
import missionRecordJson from "../../../../data/missions/sl-10-42.json";
import missionDetailJson from "../../../../data/snapshots/spacex/sl-10-42/mission-detail.json";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import { readEventCatalog } from "../plan/event-catalog";
import { SITES } from "../testing/flight-15";
import { assembleMissionRecord } from "./assemble-mission-record";
import { readEventWordings } from "./event-wordings";
import { generateEvents } from "./generate-events";
import { readSpaceXSiteNames } from "./spacex-site-names";

const eventCatalog = readEventCatalog(eventNamesJson);

test("assembling sl-10-42 from its mission detail gives the hand-written record's vehicles and events", () => {
  const generated = generateEvents(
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
  expect(generated.reports).toEqual([]);
  const assembled = assembleMissionRecord(
    {
      link: missionDetailJson.missionId,
      // The mission list was not saved for this mission. These are the
      // fields the comparison does not depend on, given as the hand-written
      // record has them: the title SpaceX's detail gives, the rocket its
      // text names, and the launch site as data/spacex-site-names.json
      // spells SLC-40; the return site and status are the list's kinds.
      listEntry: {
        title: missionDetailJson.title,
        vehicle: "Falcon 9",
        launchSite: "SLC-40, Florida",
        returnSite: "Droneship",
        missionStatus: "final",
      },
      events: generated,
      tZero: {
        utc: missionRecordJson.tZero.utc,
        precision: "minute",
        source: missionRecordJson.tZero.source,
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
  if (assembled.refused) throw new Error("The assembly was refused.");
  const { record } = assembled;
  expect(record.launchSiteId).toBe(missionRecordJson.launchSiteId);
  expect(record.tZero.utc).toBe(missionRecordJson.tZero.utc);
  expect(record.vehicles.map(({ id, kind }) => ({ id, kind }))).toEqual(
    missionRecordJson.vehicles.map(({ id, kind }) => ({ id, kind })),
  );
  const fields = (event: {
    readonly name: string;
    readonly missionClockSeconds: number;
    readonly vehicleIds: readonly string[];
    readonly wording?: string;
    readonly spacexTime?: string;
    readonly timeline?: string;
    readonly entryId?: number;
  }) => ({
    name: event.name,
    missionClockSeconds: event.missionClockSeconds,
    vehicleIds: event.vehicleIds,
    wording: event.wording,
    spacexTime: event.spacexTime,
    timeline: event.timeline,
    entryId: event.entryId,
  });
  expect(record.events.map(fields)).toEqual(
    missionRecordJson.events.map(fields),
  );
  expect(record.ignoredTimelineEntries).toEqual(
    missionRecordJson.ignoredTimelineEntries,
  );
});
