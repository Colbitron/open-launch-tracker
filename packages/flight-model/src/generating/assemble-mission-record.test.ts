// Assembling a mission record from generated events. Every input is
// invented: a Falcon 9 mission whose timeline is worded as the repository's
// event-name mapping records, with times, entry ids, a link and a T-zero
// made up for the test, so that no real mission is copied here.

import { describe, expect, test } from "vitest";
import eventNamesJson from "../../../../data/event-names.json";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import sitesJson from "../../../../data/sites.json";
import { readEventCatalog } from "../plan/event-catalog";
import { readSites } from "../plan/sites";
import { crossFileInconsistencies } from "../published-files/cross-file";
import { parseMissionFile } from "../published-files/mission-file/parse";
import { parseStatusFile } from "../published-files/status-file/parse";
import { FIRST_REVISIONS, publishMission } from "../publishing/publish-mission";
import { parseTrajectoryFile } from "../trajectory-file/parse";
import type { MissionToAssemble } from "./assemble-mission-record";
import {
  assembleMissionRecord,
  SPACEX_MISSION_LIST_ADDRESS,
  spacexMissionDetailAddress,
} from "./assemble-mission-record";
import { applyOverlay } from "./apply-overlay";
import { readEventWordings } from "./event-wordings";
import { generateEvents, LIFTOFF_AT_T_ZERO_WORDING } from "./generate-events";
import { readMissionOverlay } from "./mission-overlay";
import {
  missionName,
  missionsSharingAName,
  repeatedSpaceXTitles,
} from "./mission-name";
import { plannedReturnFromReturnSite } from "./planned-return";
import { readSpaceXSiteNames } from "./spacex-site-names";
import type { SpaceXTimelineEntry, SpaceXTimelines } from "./timelines";

const eventCatalog = readEventCatalog(eventNamesJson);
const wordings = readEventWordings(eventNamesJson, eventCatalog);
const sites = readSites(sitesJson);
const references = {
  eventCatalog,
  sites,
  siteNames: readSpaceXSiteNames(siteNamesJson, sites),
};

/** An invented Falcon 9 mission whose booster lands on a droneship. */
const TIMELINES: SpaceXTimelines = {
  preLaunchTimeline: [
    {
      id: 1,
      time: "00:38:00",
      description: "SpaceX Launch Director verifies go for propellant load",
    },
    { id: 2, time: "00:00:00", description: "Falcon 9 liftoff" },
  ],
  postLaunchTimeline: [
    {
      id: 3,
      time: "00:01:10",
      description: "Max Q (moment of peak mechanical stress on the rocket)",
    },
    {
      id: 4,
      time: "00:02:30",
      description: "1st stage main engine cutoff (MECO)",
    },
    { id: 5, time: "00:02:34", description: "1st and 2nd stages separate" },
    { id: 6, time: "00:02:40", description: "2nd stage engine starts (SES-1)" },
    { id: 7, time: "00:03:00", description: "Fairing separation" },
    { id: 8, time: "00:06:00", description: "1st stage entry burn begins" },
    { id: 9, time: "00:06:20", description: "1st stage entry burn ends" },
    { id: 10, time: "00:08:30", description: "1st stage landing" },
    {
      id: 11,
      time: "00:08:40",
      description: "2nd stage engine cutoff (SECO-1)",
    },
    { id: 12, time: "00:59:00", description: "Starlink satellites deploy" },
  ],
};

const T_ZERO_MS = Date.parse("2030-01-02T03:04:05Z");

function mission(
  change: {
    readonly link?: string;
    readonly rocket?: string;
    readonly title?: string;
    readonly launchSite?: string;
    readonly missionStatus?: string;
    readonly noTZero?: boolean;
    readonly noDeployment?: boolean;
    readonly repeatedTitles?: ReadonlyMap<string, readonly string[]>;
    readonly tZeroUtc?: string;
  } = {},
): MissionToAssemble {
  const rocket = change.rocket ?? "Falcon 9";
  const events = generateEvents(
    { rocket, timelines: TIMELINES },
    { eventCatalog, wordings },
  );
  return {
    link: change.link ?? "sl-99-1",
    listEntry: {
      title: change.title ?? "Starlink Mission",
      vehicle: rocket,
      launchSite: change.launchSite ?? "SLC-40, Florida",
      returnSite: "Droneship",
      missionStatus: change.missionStatus ?? "final",
    },
    events:
      change.noDeployment === true
        ? {
            ...events,
            events: events.events.filter(({ name }) => name !== "deployment"),
          }
        : events,
    tZero:
      change.noTZero === true
        ? { why: "the caller's own reason" }
        : {
            utc:
              change.tZeroUtc ??
              new Date(T_ZERO_MS).toISOString().replace(".000Z", "Z"),
            precision: "minute",
            source: "https://ll.thespacedevs.com/2.3.0/launches/invented/",
            sourceField: "net",
          },
    repeatedTitles: change.repeatedTitles ?? new Map(),
  };
}

test("a Falcon 9 droneship mission assembles into a record the readers accept, and publishes as an events-only mission, Ended, with the marker", () => {
  const assembled = assembleMissionRecord(mission(), references);
  if (assembled.refused) throw new Error("refused");
  const { record, plan, display } = assembled;

  expect(record.generated).toEqual({
    fromHistory: true,
    eventTimes: "published",
  });
  expect(record.mission).toMatchObject({
    title: "Starlink Group 99-1",
    spacexLink: "sl-99-1",
  });
  expect(record.launchSiteId).toBe("slc-40");
  expect(record.tZero).toMatchObject({
    utc: "2030-01-02T03:04:05Z",
    precision: "minute",
  });
  // Nothing the inputs do not give.
  for (const key of ["launchDirection", "targetOrbit", "flown"]) {
    expect(record).not.toHaveProperty(key);
  }
  expect(record.vehicles.map(({ id, kind }) => ({ id, kind }))).toEqual([
    { id: "booster", kind: "booster" },
    { id: "upper-stage", kind: "upper-stage" },
    { id: "payload-batch", kind: "payload-batch" },
  ]);
  // Named only by what each is, in the glossary's terms. The site draws
  // 3D models by these names (packages/site/src/lib/3d-view/
  // vehicle-model-catalog.ts, vehicleModelFor): a name changed here needs
  // the catalog changed with it, or the models go back to markers.
  expect(record.vehicles.map(({ name }) => name)).toEqual([
    "Falcon 9 booster",
    "Falcon 9 second stage",
    "Payload batch",
  ]);
  for (const vehicle of record.vehicles) {
    expect(vehicle).not.toHaveProperty("plannedEndPoint");
  }
  // SpaceX's return site, "Droneship", gives the booster a planned return,
  // which is not a planned end point: the plan has none, and no trajectory.
  expect(
    record.vehicles.map(({ plannedReturn }) => plannedReturn?.kind),
  ).toEqual(["droneship", undefined, undefined]);
  expect(
    plan.vehicles.every(({ plannedEnd }) => plannedEnd === undefined),
  ).toBe(true);
  expect(record.events).toHaveLength(12);
  expect(record.events[9]).toEqual({
    name: "landing",
    missionClockSeconds: 510,
    vehicleIds: ["booster"],
    wording: "1st stage landing",
    source: spacexMissionDetailAddress("sl-99-1"),
    timeline: "postLaunchTimeline",
    entryId: 10,
    spacexTime: "00:08:30",
    basis: "exact",
  });

  const published = publishMission(
    { missionId: display.missionId, plan, display },
    {
      publishedAtMs: T_ZERO_MS + 2 * 60 * 60 * 1000,
      revisions: FIRST_REVISIONS,
    },
  );
  expect(published.status.lifecycleState).toBe("Ended");
  expect(published.trajectories.trajectories).toEqual([]);
  expect(published.withoutTrajectory).toEqual(["booster", "upper-stage"]);
  expect(published.mission).toMatchObject({
    name: "Starlink Group 99-1",
    generatedFromHistory: true,
    reviewed: false,
    eventTimes: "published",
  });
  const [trajectoryFile, missionFile, statusFile] = published.files;
  expect(
    crossFileInconsistencies({
      mission: parseMissionFile(missionFile.text),
      status: parseStatusFile(statusFile.text),
      trajectories: parseTrajectoryFile(trajectoryFile.text),
    }),
  ).toEqual([]);
});

describe("refuses, or notes, with reports in generateEvents's form", () => {
  // "Relay Mission" is repeated; the Starlink links, `sl-G-N`, count for no
  // title, and relay-a listed twice counts once.
  const repeatedTitles = repeatedSpaceXTitles([
    { link: "relay-a", title: "Relay Mission" },
    { link: "sl-1-1", title: "Starlink Mission" },
    { link: "relay-a", title: "Relay Mission" },
    { link: "relay-b", title: "Relay Mission" },
    { link: "sl-1-2", title: "Starlink Mission" },
    { link: "lone", title: "Lone Mission" },
  ]);
  test.each([
    {
      what: "a launch site name not in the table",
      change: { launchSite: "SLC-40,  Florida" },
      code: "unknown-launch-site",
      message: /not in data\/spacex-site-names\.json/,
    },
    {
      what: "a launch site name the table says names no site",
      change: { launchSite: "Starbase, Texas" },
      code: "unknown-launch-site",
      message:
        /names no site; data\/spacex-site-names\.json says: On 6 entries of SpaceX's mission list .*It gives no pad/,
    },
    {
      what: "a mission generateEvents refused, passing its reports on",
      change: { rocket: "Falcon 1" },
      code: "unknown-rocket",
      message: /no vehicles are known for the rocket "Falcon 1"/,
    },
    {
      what: "a mission with no T-zero, with the caller's reason",
      change: { noTZero: true },
      code: "no-t-zero",
      message: /none is guessed: the caller's own reason$/,
    },
    {
      what: "a record a reader refuses",
      change: { link: "SL-99-1" },
      code: "refused-by-a-reader",
      message: /missionRecord\.mission\.spacexLink: expected lowercase/,
    },
    {
      what: "a mission the naming rule gives no name",
      change: { link: "untitled", title: " " },
      code: "no-mission-name",
      message: /leaves no name, and the link gives none/,
    },
    {
      what: "a payload batch with no event to show it at",
      change: { noDeployment: true },
      code: "no-event-to-show-the-batch-at",
      message:
        /"payload-batch" has neither a "deployment" nor a "deployment-end"/,
    },
    {
      what: "a title the generator's missions repeat, named with the launch date in UTC and noted",
      change: { link: "relay-a", title: " Relay Mission ", repeatedTitles },
      severity: "note" as const,
      code: "spacex-title-repeated",
      message:
        /"Relay Mission" is that of 2 missions \(relay-a, relay-b\), so the generated name adds the launch date in UTC: "Relay Mission \(2030-01-02\)"/,
      name: "Relay Mission (2030-01-02)",
    },
    {
      what: "a repeated title at the last second of a UTC day, dated that day",
      change: {
        link: "relay-a",
        title: "Relay Mission",
        repeatedTitles,
        tZeroUtc: "2030-01-02T23:59:59Z",
      },
      severity: "note" as const,
      code: "spacex-title-repeated",
      message: /"Relay Mission \(2030-01-02\)"/,
      name: "Relay Mission (2030-01-02)",
    },
    {
      what: "a repeated title at the first second of a UTC day, dated that day",
      change: {
        link: "relay-a",
        title: "Relay Mission",
        repeatedTitles,
        tZeroUtc: "2030-01-03T00:00:00Z",
      },
      severity: "note" as const,
      code: "spacex-title-repeated",
      message: /"Relay Mission \(2030-01-03\)"/,
      name: "Relay Mission (2030-01-03)",
    },
    {
      what: "a title no other mission has, undated and not noted",
      change: { link: "lone", title: "Lone Mission", repeatedTitles },
      severity: "note" as const,
      code: undefined,
      message: undefined,
      name: "Lone Mission",
    },
    {
      what: "a status other than final, noted and not refused",
      change: { missionStatus: "upcoming" },
      severity: "note" as const,
      code: "spacex-status-not-final",
      message: /gives the mission's status as "upcoming"/,
    },
  ])("$what", ({ change, severity = "refused", code, message, name }) => {
    const assembled = assembleMissionRecord(mission(change), references);
    const found = assembled.reports.filter(
      (report) => report.severity === severity,
    );
    expect(assembled.refused).toBe(severity === "refused");
    expect(found.map((report) => report.code)).toEqual(
      code === undefined ? [] : [code],
    );
    if (message !== undefined) expect(found[0]?.message).toMatch(message);
    if (name !== undefined && !assembled.refused) {
      expect(assembled.record.mission.title).toBe(name);
    }
  });
});

describe("the booster's planned return from SpaceX's return site, or a note saying why there is none", () => {
  const landingAs = (description: string | undefined): SpaceXTimelines => ({
    ...TIMELINES,
    postLaunchTimeline: (TIMELINES.postLaunchTimeline ?? []).flatMap((entry) =>
      entry.id !== 10
        ? [entry]
        : description === undefined
          ? []
          : [{ ...entry, description }],
    ),
  });
  // With no landing, nor the entry burn that comes before one.
  const expended: SpaceXTimelines = {
    ...TIMELINES,
    postLaunchTimeline: (TIMELINES.postLaunchTimeline ?? []).filter(
      ({ id }) => ![8, 9, 10].includes(id),
    ),
  };
  // With a landing burn before the landing.
  const withLandingBurn: SpaceXTimelines = {
    ...TIMELINES,
    postLaunchTimeline: (TIMELINES.postLaunchTimeline ?? []).flatMap((entry) =>
      entry.id === 10
        ? [
            {
              id: 13,
              time: "00:08:10",
              description: "1st stage landing burn begins",
            },
            entry,
          ]
        : [entry],
    ),
  };
  test.each([
    {
      what: "a droneship",
      returnSite: "Droneship",
      place: { kind: "droneship" },
    },
    {
      what: "the landing zone the booster's landing names",
      returnSite: "Landing Zone",
      timelines: landingAs("1st stage lands on Landing Zone 2"),
      place: { kind: "landing-zone", siteId: "lz-2" },
    },
    {
      what: "no landing zone where the landing names none, from a pad with several",
      returnSite: "Landing Zone",
      code: "landing-zone-not-named",
      message:
        /"1st stage landing", is not a wording data\/spacex-site-names\.json lists .*does not say which landing zones are in the area of Space Launch Complex 40/,
    },
    {
      // SLC-4E's one landing zone in its area is LZ-4.
      what: "the one landing zone in the pad's area, where the landing names none",
      returnSite: "Landing Zone",
      launchSiteId: "slc-4e",
      place: { kind: "landing-zone", siteId: "lz-4" },
    },
    {
      what: "no landing zone where the landing names none, from a pad whose area has several",
      returnSite: "Landing Zone",
      launchSiteZones: ["lz-1", "lz-2"],
      code: "landing-zone-not-named",
      message: /lists 2 landing zones in the area of Space Launch Complex 40/,
    },
    {
      what: "no landing",
      returnSite: "Expended",
      timelines: expended,
      place: { kind: "no-landing" },
    },
    {
      // "Expended" plus a landing burn is a splashdown.
      what: "a splashdown at sea where the timeline plans a landing burn",
      returnSite: "Expended",
      timelines: withLandingBurn,
      place: { kind: "splashdown" },
    },
    {
      what: "none where the timeline plans a landing with no landing burn",
      returnSite: "Expended",
      code: "return-site-disagrees-with-the-timeline",
      message: /a landing, "1st stage landing", with no landing burn/,
    },
    {
      what: "none where the landing names a landing zone",
      returnSite: "Droneship",
      timelines: landingAs("1st stage lands on Landing Zone 2"),
      code: "return-site-disagrees-with-the-timeline",
      message: /names a landing zone/,
    },
    {
      what: "none for another value",
      returnSite: "Mechazilla",
      code: "return-site-not-read",
      message: /not "Droneship", "Landing Zone" or "Expended"/,
    },
    {
      what: "none for no value",
      returnSite: null,
      code: "return-site-not-read",
      message: /gives no return site/,
    },
    {
      what: "none for a rocket with no one booster",
      returnSite: "Droneship",
      rocket: "Falcon Heavy",
      code: "return-site-not-read",
      message: /has no one booster/,
    },
  ])(
    "$returnSite: $what",
    ({
      returnSite,
      timelines = TIMELINES,
      rocket = "Falcon 9",
      launchSiteId = "slc-40",
      launchSiteZones,
      place,
      code,
      message,
    }) => {
      const generated = generateEvents(
        { rocket: "Falcon 9", timelines },
        { eventCatalog, wordings },
      );
      const vehicles =
        rocket === "Falcon 9"
          ? generated.vehicles
          : generated.vehicles.filter(({ id }) => id !== "booster");
      const { plannedReturn: given, reports } = plannedReturnFromReturnSite(
        {
          returnSite,
          rocket,
          launchSite: ((site) =>
            site === undefined || launchSiteZones === undefined
              ? site
              : { ...site, landingZoneIds: launchSiteZones })(
            sites.get(launchSiteId),
          ),
          listSource: SPACEX_MISSION_LIST_ADDRESS,
          detailSource: spacexMissionDetailAddress("sl-99-1"),
          vehicles,
          events: generated.events,
        },
        references.siteNames,
      );
      expect(given === undefined ? undefined : { ...given }).toEqual(
        place === undefined ? undefined : expect.objectContaining(place),
      );
      expect(reports.map((found) => found.code)).toEqual(
        code === undefined ? [] : [code],
      );
      expect(reports.every(({ severity }) => severity === "note")).toBe(true);
      if (message !== undefined) expect(reports[0]?.message).toMatch(message);
    },
  );
});

test("the one payload named in a nosecone opening is a Dragon, as the site knows one: Crew Dragon where its launch escape system is armed or SpaceX's title starts Crew-, Cargo Dragon where the title starts CRS-, and Dragon otherwise; a lone payload with none, or two the opening names, keep Payload N", () => {
  let preLaunch: readonly SpaceXTimelineEntry[] = [];
  let title = "Invented Mission";
  const payloadNames = (...entries: readonly SpaceXTimelineEntry[]) => {
    const timelines: SpaceXTimelines = {
      ...TIMELINES,
      // Before the liftoff, which ends the pre-launch timeline.
      preLaunchTimeline: [
        ...(TIMELINES.preLaunchTimeline ?? []).slice(0, -1),
        ...preLaunch,
        ...(TIMELINES.preLaunchTimeline ?? []).slice(-1),
      ],
      postLaunchTimeline: [
        // Every entry but the Starlink deployment.
        ...(TIMELINES.postLaunchTimeline ?? []).slice(0, -1),
        ...entries,
      ],
    };
    const assembled = assembleMissionRecord(
      {
        ...mission({ link: "invented-payload", title }),
        events: generateEvents(
          { rocket: "Falcon 9", timelines },
          { eventCatalog, wordings },
        ),
      },
      references,
    );
    if (assembled.refused) throw new Error("refused");
    return assembled.record.vehicles
      .filter(({ kind }) => kind === "payload")
      .map(({ id, name, nameReasoning }) => ({ id, name, nameReasoning }));
  };
  const dragonSeparates = {
    id: 12,
    time: "00:09:40",
    description: "Dragon separates from 2nd stage",
  };
  const noseconeOpens = {
    id: 13,
    time: "00:12:00",
    description: "Dragon nosecone open sequence begins",
  };
  const iceyeDeploys = {
    id: 14,
    time: "00:59:00",
    description: "ICEYE 1 deploys, manifested by Exolaunch",
  };

  const [dragon, ...more] = payloadNames(dragonSeparates, noseconeOpens);
  expect(more).toEqual([]);
  // With neither the launch escape event nor a title that says which, as
  // a private crew flight's may be: plain Dragon.
  expect(dragon).toMatchObject({ id: "payload-1", name: "Dragon" });
  expect(dragon?.nameReasoning).toMatch(/nosecone-opening-start/);
  // By SpaceX's title: a crew flight whose timeline starts after liftoff,
  // with no launch escape event, as Crew-11's; and a cargo flight.
  title = "Crew-11 Mission";
  const [byTitle] = payloadNames(dragonSeparates, noseconeOpens);
  expect(byTitle).toMatchObject({ id: "payload-1", name: "Crew Dragon" });
  // Its reasoning says what held: the title, not the event.
  expect(byTitle?.nameReasoning).toMatch(
    /SpaceX's title starts "Crew-"; no "launch-escape-system-armed" names it/,
  );
  title = "CRS-33 Mission";
  expect(payloadNames(dragonSeparates, noseconeOpens)).toMatchObject([
    { id: "payload-1", name: "Cargo Dragon" },
  ]);
  // The title's capitals do not matter.
  title = "CREW-99 MISSION";
  expect(payloadNames(dragonSeparates, noseconeOpens)).toMatchObject([
    { id: "payload-1", name: "Crew Dragon" },
  ]);
  title = "crs-99 mission";
  expect(payloadNames(dragonSeparates, noseconeOpens)).toMatchObject([
    { id: "payload-1", name: "Cargo Dragon" },
  ]);
  title = "Invented Mission";
  // A crew flight arms the capsule's launch escape system on the pad.
  preLaunch = [
    {
      id: 90,
      time: "00:37:00",
      description: "Dragon's launch escape system is armed",
    },
  ];
  const [byEvent] = payloadNames(dragonSeparates, noseconeOpens);
  expect(byEvent).toMatchObject({ id: "payload-1", name: "Crew Dragon" });
  expect(byEvent?.nameReasoning).toMatch(
    /launch escape system armed on the pad, which only a crew flight has; SpaceX's title does not start "Crew-"/,
  );
  preLaunch = [];

  expect(payloadNames(iceyeDeploys).map(({ name }) => name)).toEqual([
    "Payload 1",
  ]);

  // With another payload aboard, the opening is given to both, as every
  // event but a deployment is given to each vehicle of its kinds: which is
  // Dragon is not known.
  expect(
    payloadNames(dragonSeparates, noseconeOpens, iceyeDeploys).map(
      ({ id, name }) => [id, name],
    ),
  ).toEqual([
    ["payload-1", "Payload 1"],
    ["payload-2", "Payload 2"],
  ]);
});

test("the naming rule: a Starlink group from the link, SpaceX's title otherwise, and shared names said, not settled", () => {
  expect(missionName("sl-10-22", "Starlink Mission")).toEqual({
    name: "Starlink Group 10-22",
    rule: "starlink-group-from-link",
  });
  expect(missionName("crew99", " Crew-99 Mission ")).toEqual({
    name: "Crew-99 Mission",
    rule: "spacex-title",
  });
  expect(missionName("sl-10", "Starlink Mission")?.name).toBe(
    "Starlink Mission",
  );
  expect(missionName("untitled", " ")).toBeUndefined();
  expect(
    missionsSharingAName([
      { link: "relay-a", name: "Relay Mission" },
      { link: "sl-1-1", name: "Starlink Group 1-1" },
      { link: "relay-b", name: "Relay Mission" },
    ]),
  ).toEqual([{ name: "Relay Mission", links: ["relay-a", "relay-b"] }]);
});

test("a liftoff is added at T-zero, with T-zero's source, only where a T-zero is supplied and the timelines list none", () => {
  const noLiftoff: SpaceXTimelines = {
    preLaunchTimeline:
      TIMELINES.preLaunchTimeline?.filter(({ id }) => id !== 2) ?? null,
    postLaunchTimeline: TIMELINES.postLaunchTimeline,
  };
  const generate = (timelines: SpaceXTimelines, hasTZero: boolean) =>
    generateEvents(
      { rocket: "Falcon 9", timelines, hasTZero },
      { eventCatalog, wordings },
    );
  // None without a T-zero, nor where SpaceX lists a liftoff.
  expect(generate(noLiftoff, false).reports.map(({ code }) => code)).toEqual([
    "no-liftoff",
    "no-liftoff",
  ]);
  expect(generate(TIMELINES, true)).toEqual(generate(TIMELINES, false));

  const events = generate(noLiftoff, true);
  expect(events.reports.map(({ code, severity }) => [code, severity])).toEqual([
    ["liftoff-added-at-t-zero", "note"],
  ]);
  const assembled = assembleMissionRecord({ ...mission(), events }, references);
  if (assembled.refused) throw new Error(JSON.stringify(assembled.reports));
  // After the pre-launch timeline's one event, at T-zero's source.
  const liftoff = {
    name: "liftoff",
    missionClockSeconds: 0,
    vehicleIds: ["booster", "upper-stage"],
    wording: LIFTOFF_AT_T_ZERO_WORDING,
    basis: "t-zero",
  };
  expect(assembled.record.events[1]).toEqual({
    ...liftoff,
    source: "https://ll.thespacedevs.com/2.3.0/launches/invented/",
    sourceField: "net",
    derivation:
      "T-zero is the moment of liftoff (GLOSSARY.md), and SpaceX's timelines for the mission list no liftoff, so the generator adds one at T-zero, with T-zero's source.",
  });
  expect(assembled.plan.events[1]).toMatchObject({
    name: "liftoff",
    missionClockSeconds: 0,
  });

  // A hand T-zero gives the liftoff its own source.
  const hand = "https://example.com/invented-liftoff";
  const overlaid = applyOverlay(
    assembled.record,
    readMissionOverlay({
      missionId: "sl-99-1",
      items: [
        {
          kind: "t-zero",
          tZero: {
            utc: "2030-01-02T03:04:07Z",
            precision: "second",
            source: hand,
          },
          replaces: assembled.record.tZero,
          source: hand,
        },
      ],
    }),
    { eventCatalog, sites },
  );
  if (overlaid.refused) throw new Error(JSON.stringify(overlaid.reports));
  const handLiftoff = (overlaid.record.events as unknown[])[1];
  expect(handLiftoff).toMatchObject({ ...liftoff, source: hand });
  expect(handLiftoff).not.toHaveProperty("sourceField");
});
