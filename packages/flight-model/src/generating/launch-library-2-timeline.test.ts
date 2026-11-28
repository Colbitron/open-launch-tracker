// Events from Launch Library 2's timeline, where SpaceX's detail has none,
// through the repository's mapping of its types. The launch and its
// timeline are invented, with times made up for the test, so that nothing
// of Launch Library 2's is copied here beyond the mapping's own ids and
// abbrevs.

import { expect, test } from "vitest";
import eventNamesJson from "../../../../data/event-names.json";
import timelineTypesJson from "../../../../data/launch-library-2-timeline-types.json";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import sitesJson from "../../../../data/sites.json";
import { readEventCatalog } from "../plan/event-catalog";
import { readSites } from "../plan/sites";
import { parseMissionFile } from "../published-files/mission-file/parse";
import { FIRST_REVISIONS, publishMission } from "../publishing/publish-mission";
import { assembleMissionRecord } from "./assemble-mission-record";
import { readEventWordings } from "./event-wordings";
import type { EventsSource } from "./generate-events";
import { generateEvents } from "./generate-events";
import {
  readLaunchLibrary2TimelineTypes,
  readRelativeTime,
} from "./launch-library-2-timeline";
import { launchLibrary2LaunchAddress } from "./launch-library-2-outcomes";
import { readSpaceXSiteNames } from "./spacex-site-names";

const eventCatalog = readEventCatalog(eventNamesJson);
const sites = readSites(sitesJson);
const eventNames = {
  eventCatalog,
  wordings: readEventWordings(eventNamesJson, eventCatalog),
  // The repository's mapping, which must read.
  launchLibrary2TimelineTypes: readLaunchLibrary2TimelineTypes(
    timelineTypesJson,
    eventCatalog,
  ),
};

/** An invented launch, with a timeline in Launch Library 2's shape. */
const LAUNCH = {
  id: "invented-launch",
  timeline: (
    [
      [1, "GO for Prop Load", "-PT38M"],
      [10, "Liftoff", "P0D"],
      [11, "Max-Q", "PT1M10S"],
      [12, "MECO", "PT2M30S"],
      [13, "Stage 2 Separation", "PT2M34S"],
      [14, "SES-1", "PT2M40S"],
      [19, "Stage 1 Landing", "PT8M30S"],
      [20, "SECO-1", "PT8M40S"],
      // A type the mapping does not list, which is reported, not guessed.
      [999, "Something new", "PT9M"],
      [23, "Starlink Deployment", "PT59M"],
    ] as const
  ).map(([id, abbrev, relativeTime]) => ({
    type: { id, abbrev, description: "Invented." },
    relative_time: relativeTime,
  })),
};

const NO_TIMELINES = { preLaunchTimeline: null, postLaunchTimeline: [] };

test("a mission whose SpaceX detail has no timeline takes its events from Launch Library 2's timeline, and its record and mission file say so", () => {
  const source: EventsSource = {
    rocket: "Falcon 9",
    timelines: NO_TIMELINES,
    hasTZero: true,
    launchLibrary2Launch: LAUNCH,
  };
  const events = generateEvents(source, eventNames);
  expect(events.refused).toBe(false);
  expect(events.eventTimes).toBe("launch-library-2");
  expect(events.reports.map(({ code }) => code)).toEqual([
    "timeline-missing",
    "events-from-launch-library-2",
    "unmapped-launch-library-2-type",
  ]);
  expect(
    events.events.map(({ name, missionClockSeconds, vehicleIds }) => [
      name,
      missionClockSeconds,
      vehicleIds,
    ]),
  ).toEqual([
    ["go-for-propellant-load", -2280, ["booster", "upper-stage"]],
    ["liftoff", 0, ["booster", "upper-stage"]],
    ["max-q", 70, ["booster", "upper-stage"]],
    ["main-engine-cutoff", 150, ["booster"]],
    ["stage-separation", 154, ["booster", "upper-stage"]],
    ["second-engine-start-1", 160, ["upper-stage"]],
    ["landing", 510, ["booster"]],
    ["second-engine-cutoff-1", 520, ["upper-stage"]],
    ["deployment", 3540, ["upper-stage", "payload-batch"]],
  ]);

  const assembled = assembleMissionRecord(
    {
      link: "sl-99-2",
      listEntry: {
        title: "Starlink Mission",
        vehicle: "Falcon 9",
        launchSite: "SLC-40, Florida",
        returnSite: "Droneship",
        missionStatus: "final",
      },
      events,
      tZero: {
        utc: "2030-01-02T03:04:05Z",
        precision: "minute",
        source: launchLibrary2LaunchAddress(LAUNCH.id),
        sourceField: "net",
      },
      repeatedTitles: new Map(),
    },
    {
      eventCatalog,
      sites,
      siteNames: readSpaceXSiteNames(siteNamesJson, sites),
    },
  );
  if (assembled.refused) throw new Error("refused");
  const { record, plan, display } = assembled;
  expect(record.generated).toEqual({
    fromHistory: true,
    eventTimes: "launch-library-2",
  });
  expect(record.events[2]).toEqual({
    name: "max-q",
    missionClockSeconds: 70,
    vehicleIds: ["booster", "upper-stage"],
    source: launchLibrary2LaunchAddress(LAUNCH.id),
    sourceField: "timeline[2]",
    quotes: ['"abbrev":"Max-Q"', '"relative_time":"PT1M10S"'],
    credit: "Launch Library 2, by The Space Devs (https://thespacedevs.com).",
    timeline: "launchLibrary2Timeline",
    entryId: 2,
    relativeTime: "PT1M10S",
    basis: "launch-library-2-type",
  });

  const { files } = publishMission(
    { missionId: display.missionId, plan, display },
    {
      publishedAtMs: Date.parse("2030-02-01T00:00:00Z"),
      revisions: FIRST_REVISIONS,
    },
  );
  const missionFile = files.find(({ path }) => path.endsWith("/mission.json"));
  if (missionFile === undefined) throw new Error("no mission file");
  const published = parseMissionFile(missionFile.text);
  expect(published.eventTimes).toBe("launch-library-2");
  // Launch Library 2's abbrev is not the operator's wording.
  expect(published.events.map(({ wording }) => wording)).toEqual(
    published.events.map(() => undefined),
  );
});

test("a mission whose SpaceX detail has a timeline does not read Launch Library 2's", () => {
  const timelines = {
    preLaunchTimeline: [
      { id: 1, time: "00:00:00", description: "Falcon 9 liftoff" },
    ],
    postLaunchTimeline: null,
  };
  const withLaunch = generateEvents(
    { rocket: "Falcon 9", timelines, launchLibrary2Launch: LAUNCH },
    eventNames,
  );
  expect(withLaunch).toEqual(
    generateEvents({ rocket: "Falcon 9", timelines }, eventNames),
  );
  expect(withLaunch.eventTimes).toBe("published");
});

test.each<readonly [string, number | undefined]>([
  ["P0D", 0],
  ["-PT38M", -2280],
  ["PT1M12S", 72],
  ["PT1H4M6S", 3846],
  ["PT2.5S", 2.5],
  ["P1DT1S", 86_401],
  ["-P0D", 0],
  ["PT", undefined],
  ["P", undefined],
  ["00:01:12", undefined],
  ["PT1M12", undefined],
])("the relative_time %j", (text, expected) => {
  const read = readRelativeTime(text);
  if (expected === undefined) {
    expect(read).toBeUndefined();
  } else {
    // Object.is tells 0 from −0, which a mission record must not hold.
    expect(Object.is(read, expected)).toBe(true);
  }
});
