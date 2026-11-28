// Hand facts laid over a generated record, and kept across regeneration:
// the event items by generateEvents, before its checks, and the rest by
// applyOverlay. Every input is invented: a Falcon 9 mission worded as the
// repository's event-name mapping records, with times, entry ids, a link,
// a T-zero, positions and sources made up for the test, and an overlay.

import { describe, expect, test } from "vitest";
import eventNamesJson from "../../../../data/event-names.json";
import siteNamesJson from "../../../../data/spacex-site-names.json";
import sitesJson from "../../../../data/sites.json";
import { readEventCatalog } from "../plan/event-catalog";
import { readSites } from "../plan/sites";
import { expectRefusal } from "../testing/expect-refusal";
import type {
  AssembledMission,
  GeneratedMissionRecord,
} from "./assemble-mission-record";
import { assembleMissionRecord } from "./assemble-mission-record";
import type { OverlaidMission } from "./apply-overlay";
import { applyOverlay } from "./apply-overlay";
import { readEventWordings } from "./event-wordings";
import { generateEvents } from "./generate-events";
import type { MissionOverlay } from "./mission-overlay";
import { readMissionOverlay } from "./mission-overlay";
import { readSpaceXSiteNames } from "./spacex-site-names";
import type { SpaceXTimelineEntry, SpaceXTimelines } from "./timelines";

const eventCatalog = readEventCatalog(eventNamesJson);
const wordings = readEventWordings(eventNamesJson, eventCatalog);
const sites = readSites(sitesJson);
const references = { eventCatalog, sites };

const PRE_LAUNCH: readonly SpaceXTimelineEntry[] = [
  {
    id: 1,
    time: "00:38:00",
    description: "SpaceX Launch Director verifies go for propellant load",
  },
  { id: 2, time: "00:00:00", description: "Falcon 9 liftoff" },
];
const POST_LAUNCH: readonly SpaceXTimelineEntry[] = [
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
  { id: 11, time: "00:08:40", description: "2nd stage engine cutoff (SECO-1)" },
  { id: 12, time: "00:59:00", description: "Starlink satellites deploy" },
];

const TIMELINES: SpaceXTimelines = {
  preLaunchTimeline: PRE_LAUNCH,
  postLaunchTimeline: POST_LAUNCH,
};

/**
 * The invented mission, its events generated from these timelines with the
 * overlay's event items laid on them, where one is given, and assembled.
 */
function assemble(
  timelines: SpaceXTimelines = TIMELINES,
  laid?: MissionOverlay,
): AssembledMission {
  return assembleMissionRecord(
    {
      link: "sl-99-1",
      listEntry: {
        title: "Starlink Mission",
        vehicle: "Falcon 9",
        launchSite: "SLC-40, Florida",
        returnSite: "Droneship",
        missionStatus: "final",
      },
      events: generateEvents(
        { rocket: "Falcon 9", timelines },
        { eventCatalog, wordings },
        laid,
      ),
      tZero: {
        utc: "2030-01-02T03:04:05Z",
        precision: "minute",
        source: "https://ll.thespacedevs.com/2.3.0/launches/invented/",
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
}

/** The invented mission's record, generated without an overlay. */
function generated(
  timelines: SpaceXTimelines = TIMELINES,
): GeneratedMissionRecord {
  const assembled = assemble(timelines);
  if (assembled.refused) throw new Error("the invented mission was refused");
  return assembled.record;
}

/**
 * The invented mission with an overlay of these items, as the history
 * runner makes it: its event items laid by generateEvents, the rest by
 * applyOverlay; or the reports of the step that held it.
 */
function overlaid(
  items: readonly unknown[] = ITEMS,
  timelines: SpaceXTimelines = TIMELINES,
): OverlaidMission {
  const read = overlay(items);
  const assembled = assemble(timelines, read);
  return assembled.refused
    ? { refused: true, reports: assembled.reports }
    : applyOverlay(assembled.record, read, references);
}

const INVENTED = "https://example.com/invented-report";

/** One item of every kind, each with its source, as a file would give it. */
const ITEMS = [
  {
    kind: "mission-name",
    title: "Starlink Group 99-1 (invented)",
    replaces: "Starlink Group 99-1",
    source: INVENTED,
    quote: "Starlink Group 99-1 (invented)",
  },
  {
    kind: "t-zero",
    tZero: {
      utc: "2030-01-02T03:04:07Z",
      precision: "second",
      source: INVENTED,
      quote: "liftoff at 03:04:07 UTC",
    },
    replaces: {
      utc: "2030-01-02T03:04:05Z",
      precision: "minute",
      source: "https://ll.thespacedevs.com/2.3.0/launches/invented/",
      sourceField: "net",
    },
    source: INVENTED,
  },
  {
    kind: "launch-direction",
    launchDirection: {
      direction: "northeast",
      azimuthInertialDeg: 43,
      azimuthGroundRelativeDeg: 40.5,
      source: INVENTED,
      quote: "flew northeast",
    },
    replaces: null,
    source: INVENTED,
  },
  {
    kind: "target-orbit",
    targetOrbit: {
      perigeeAltitudeM: 279000,
      apogeeAltitudeM: 279000,
      inclinationDeg: 53.16,
      source: INVENTED,
      quotes: ["279 km", "53.16°"],
    },
    replaces: null,
    source: INVENTED,
  },
  {
    kind: "vehicle-profile",
    vehicleProfileId: "falcon-9-droneship",
    replaces: null,
    source: "estimate",
    reasoning: "The booster landed on a droneship, as the profile has it.",
  },
  {
    kind: "planned-end-point",
    vehicleId: "booster",
    plannedEndPoint: {
      kind: "droneship",
      event: "landing",
      typicalPosition: {
        approximate: true,
        latitudeDeg: 32.5,
        longitudeDeg: -75.9,
        height: { heightAboveEllipsoidM: 0, published: false },
        source: "data/droneship-positions.json",
        uncertainty: { kind: "radius", radiusM: 75000 },
        basis: "published",
      },
    },
    replaces: null,
    source: INVENTED,
  },
  {
    kind: "planned-end-point",
    vehicleId: "upper-stage",
    plannedEndPoint: { kind: "orbit", event: "deployment" },
    replaces: null,
    source: INVENTED,
  },
  {
    kind: "hand-correction",
    handCorrection: {
      vehicleId: "booster",
      replaces: "plannedEndPoint",
      vehicleLost: {
        lost: false,
        sources: [{ source: INVENTED, quote: "landed intact elsewhere" }],
      },
      departsFromPlan: { event: "entry-burn-start" },
      endTime: {
        missionClockSeconds: 515,
        published: false,
        source: "estimate",
      },
      endPoint: {
        approximate: true,
        latitudeDeg: 32.2,
        longitudeDeg: -76.1,
        height: { heightAboveEllipsoidM: 0 },
      },
      eventsNotFlownAsPlanned: [
        {
          name: "landing",
          vehicleId: "booster",
          missionClockSeconds: 510,
          flown: false,
        },
      ],
    },
    replaces: null,
    source: INVENTED,
  },
  {
    kind: "outcome",
    outcome: {
      vehicleId: "upper-stage",
      plannedEndReached: {
        event: "deployment",
        sources: [{ source: INVENTED, quote: "satellites deployed" }],
      },
    },
    replaces: null,
    source: INVENTED,
  },
  {
    kind: "event-repair",
    timeline: "postLaunchTimeline",
    entryId: 7,
    replaces: {
      wording: "Fairing separation",
      spacexTime: "00:03:00",
      missionClockSeconds: 180,
    },
    event: { missionClockSeconds: 182 },
    source: INVENTED,
    quote: "the fairing separated at T+3:02",
  },
  {
    kind: "event-removal",
    timeline: "postLaunchTimeline",
    entryId: 3,
    replaces: {
      wording: "Max Q (moment of peak mechanical stress on the rocket)",
      spacexTime: "00:01:10",
    },
    source: "estimate",
    reasoning: "Invented: a removal, to show one.",
  },
];

/** A time reading for SECO-1, where its time is written "00:08:400". */
const READING = {
  kind: "time-reading",
  timeline: "postLaunchTimeline",
  entryId: 11,
  replaces: {
    wording: "2nd stage engine cutoff (SECO-1)",
    spacexTime: "00:08:400",
    missionClockSeconds: null,
  },
  event: { missionClockSeconds: 520 },
  source: INVENTED,
  quote: "SECO-1 at T+8:40",
};

const overlay = (items: readonly unknown[] = ITEMS) =>
  readMissionOverlay({ missionId: "sl-99-1", items });

test("each kind of item is applied where it goes, and the record says which facts are hand facts, keeping the generator's marker", () => {
  const laid = overlaid();
  if (laid.refused) throw new Error(JSON.stringify(laid.reports));
  const { record, plan, display } = laid;

  // Still a generated record, now with its hand facts listed.
  expect(display.generatedFromHistory).toBe(true);
  expect(display.reviewed).toBe(false);
  expect(record.generated).toMatchObject({
    fromHistory: true,
    eventTimes: "published",
  });
  expect(record.generated.handFacts.map(({ kind, at }) => [kind, at])).toEqual([
    ["mission-name", "mission.title"],
    ["t-zero", "tZero"],
    ["launch-direction", "launchDirection"],
    ["target-orbit", "targetOrbit"],
    ["vehicle-profile", "rocket.vehicleProfileId"],
    ["planned-end-point", "vehicles[0].plannedEndPoint"],
    ["planned-end-point", "vehicles[1].plannedEndPoint"],
    ["hand-correction", "flown.handCorrections[0]"],
    ["outcome", "flown.outcomes[0]"],
    ["event-repair", "events[5]"],
    ["event-removal", "eventsRemovedByHand[0]"],
  ]);
  expect(record.generated.handFacts[1]?.replaced).toMatchObject({
    utc: "2030-01-02T03:04:05Z",
  });

  // What the readers make of it.
  expect(plan.title).toBe("Starlink Group 99-1 (invented)");
  expect(plan.tZeroMs).toBe(Date.parse("2030-01-02T03:04:07Z"));
  expect(plan.vehicleProfileId).toBe("falcon-9-droneship");
  expect(plan.launchDirection).toBeDefined();
  expect(plan.targetOrbit?.perigeeAltitudeM).toBe(279000);
  expect(plan.vehicles.map(({ plannedEnd }) => plannedEnd?.kind)).toEqual([
    "droneship",
    "orbit",
    undefined,
  ]);
  expect(plan.handCorrections.map(({ vehicleId }) => vehicleId)).toEqual([
    "booster",
  ]);
  expect(display.correctedVehicleLost.get("booster")).toBe(false);
  expect(display.plannedEndsReached.get("upper-stage")).toEqual({
    event: "deployment",
    reportedBy: "hand-entered-report",
  });
  // The repair keeps SpaceX's wording and time, with its source beside it.
  expect(plan.events.map(({ name }) => name)).not.toContain("max-q");
  expect(plan.events[5]).toMatchObject({
    name: "fairing-separation",
    missionClockSeconds: 182,
  });
  expect((record.events as unknown[])[5]).toMatchObject({
    wording: "Fairing separation",
    spacexTime: "00:03:00",
    repairedByHand: {
      replaced: { missionClockSeconds: 180 },
      source: INVENTED,
    },
  });
  expect((record.eventsRemovedByHand as unknown[])[0]).toMatchObject({
    name: "max-q",
    entryId: 3,
    removedByHand: { source: "estimate" },
  });
  expect(record.mission).toMatchObject({
    nameRule: "hand",
    nameByHand: { replaced: "Starlink Group 99-1", source: INVENTED },
  });
});

test("an item whose entry SpaceX renumbered or rewrote is reported orphaned, every one at once, and the mission held", () => {
  const held = overlaid(ITEMS, {
    preLaunchTimeline: PRE_LAUNCH,
    postLaunchTimeline: POST_LAUNCH.map((entry) =>
      entry.id === 7
        ? { ...entry, id: 70 }
        : entry.id === 3
          ? {
              ...entry,
              description:
                "Max Q (Moment of peak mechanical stress on the rocket)",
            }
          : entry,
    ),
  });
  expect(held.refused).toBe(true);
  expect(
    held.reports.map(({ code, severity, entries }) => ({
      code,
      severity,
      entries: entries.map(({ entryId }) => entryId),
    })),
  ).toEqual([
    { code: "overlay-orphaned", severity: "refused", entries: [7] },
    { code: "overlay-orphaned", severity: "refused", entries: [3] },
  ]);
  expect(held.reports[0]?.message).toMatch(
    /missionOverlay\.items\[9\] \(event-repair\) .*no event of the generated record comes from postLaunchTimeline entry 7: SpaceX renumbered or removed it.*none of the overlay's event items was laid/,
  );
  expect(held.reports[1]?.message).toMatch(
    /SpaceX now writes postLaunchTimeline entry 3 as "Max Q \(Moment of peak.* at "00:01:10", not "Max Q \(moment of peak.* at "00:01:10"/,
  );
});

test("a fact that leaves the record unreadable is refused with the reader's words", () => {
  // A hand correction for a vehicle the overlay gives no planned end point.
  const refused = overlaid(
    ITEMS.filter(({ kind }) => kind === "hand-correction"),
  );
  expect(refused.refused).toBe(true);
  expect(refused.reports.map(({ code }) => code)).toEqual([
    "overlay-refused-by-a-reader",
  ]);
  expect(refused.reports[0]?.message).toMatch(
    /missionRecord\.flown\.handCorrections\[0\]\.vehicleId: no vehicle "booster" with a planned end point/,
  );
});

test("regenerating from a changed detail keeps the overlay's facts where their keys still match", () => {
  const first = overlaid();
  // SpaceX adds an entry and moves one no item is keyed on.
  const again = overlaid(ITEMS, {
    preLaunchTimeline: [
      ...PRE_LAUNCH.slice(0, 1),
      { id: 13, time: "00:16:00", description: "2nd stage LOX loading begins" },
      ...PRE_LAUNCH.slice(1),
    ],
    postLaunchTimeline: POST_LAUNCH.map((entry) =>
      entry.id === 8 ? { ...entry, time: "00:06:05" } : entry,
    ),
  });
  if (first.refused || again.refused) throw new Error("refused");

  expect(again.record.generated.handFacts.map(({ kind }) => kind)).toEqual(
    first.record.generated.handFacts.map(({ kind }) => kind),
  );
  expect(again.plan.title).toBe(first.plan.title);
  expect(again.plan.tZeroMs).toBe(first.plan.tZeroMs);
  expect(again.plan.handCorrections).toEqual(first.plan.handCorrections);
  expect(again.display.plannedEndsReached).toEqual(
    first.display.plannedEndsReached,
  );
  const time = (
    events: typeof first.plan.events,
    name: string,
  ): number | undefined =>
    events.find((event) => event.name === name)?.missionClockSeconds;
  expect(time(again.plan.events, "fairing-separation")).toBe(182);
  expect(time(again.plan.events, "max-q")).toBeUndefined();
  // What SpaceX changed comes through.
  expect(time(again.plan.events, "entry-burn-start")).toBe(365);
  expect(time(again.plan.events, "lox-load-start")).toBe(-960);
});

test("every hand fact keeps its own source, beside the fact and in generated.handFacts, so that adopting the record loses none", () => {
  const sourced = ITEMS.map((item, index) => ({
    ...item,
    source: `${INVENTED}#item-${String(index)}`,
    note: `Item ${String(index)}'s note.`,
  }));
  const laid = overlaid(sourced);
  if (laid.refused) throw new Error(JSON.stringify(laid.reports));
  const { handFacts, ...marker } = laid.record.generated;
  expect(marker).toEqual({ fromHistory: true, eventTimes: "published" });
  handFacts.forEach((fact, index) => {
    expect(fact.itemSource).toMatchObject({
      source: `${INVENTED}#item-${String(index)}`,
      note: `Item ${String(index)}'s note.`,
    });
  });
  // Adopted: the marker, and with it handFacts, removed. Each item's own
  // source and note still stand in the record, beside its fact.
  const adopted: Record<string, unknown> = { ...laid.record };
  delete adopted.generated;
  const holders = [
    ["mission", "nameByHand"],
    ["tZero", "byHand"],
    ["launchDirection", "byHand"],
    ["targetOrbit", "byHand"],
    ["rocket", "vehicleProfileByHand"],
    ["vehicles", 0, "plannedEndPoint", "byHand"],
    ["vehicles", 1, "plannedEndPoint", "byHand"],
    ["flown", "handCorrections", 0, "byHand"],
    ["flown", "outcomes", 0, "byHand"],
    ["events", 5, "repairedByHand"],
    ["eventsRemovedByHand", 0, "removedByHand"],
  ] as const;
  expect(holders).toHaveLength(ITEMS.length);
  holders.forEach((holder, index) => {
    const found = holder.reduce<unknown>(
      (value, key) => (value as Record<string | number, unknown>)[key],
      adopted,
    );
    expect(found, holder.join(".")).toMatchObject({
      source: `${INVENTED}#item-${String(index)}`,
      note: `Item ${String(index)}'s note.`,
    });
  });
});

describe("one item that no longer fits is reported orphaned, for each thing it is keyed on", () => {
  const item = (index: number) => ITEMS[index] as Record<string, unknown>;
  test.each([
    {
      what: "an entry SpaceX retimed",
      items: [item(10)],
      timelines: {
        preLaunchTimeline: PRE_LAUNCH,
        postLaunchTimeline: POST_LAUNCH.map((entry) =>
          entry.id === 3 ? { ...entry, time: "00:01:12" } : entry,
        ),
      },
      message:
        /SpaceX now writes postLaunchTimeline entry 3 as .* at "00:01:12", not .* at "00:01:10"/,
    },
    {
      what: "a repaired field the generator now gives another value",
      items: [
        {
          ...item(9),
          replaces: {
            ...(item(9).replaces as object),
            missionClockSeconds: 181,
          },
        },
      ],
      message:
        /the generated event from postLaunchTimeline entry 7 now has "missionClockSeconds" 180, not 181/,
    },
    {
      what: "a vehicle the record does not have",
      items: [{ ...item(6), vehicleId: "payload-1" }],
      message: /the generated record has no vehicle "payload-1"/,
    },
    {
      what: "a generated value other than the one it replaces",
      items: [{ ...item(0), replaces: "Another name" }],
      message:
        /it replaces "Another name", but the generated record holds "Starlink Group 99-1" there/,
    },
    {
      what: "a generated name no event at the entry has",
      items: [
        {
          ...item(10),
          replaces: {
            ...(item(10).replaces as object),
            name: "main-engine-cutoff",
          },
        },
      ],
      message:
        /no event of the generated record from postLaunchTimeline entry 3 is named "main-engine-cutoff"; the generator gives "max-q"/,
    },
  ])("$what", ({ items, timelines, message }) => {
    const held = overlaid(items, timelines);
    expect(held.refused).toBe(true);
    expect(held.reports.map(({ code }) => code)).toEqual(["overlay-orphaned"]);
    expect(held.reports[0]?.message).toMatch(message);
  });

  test("an event item laid over a record generated without it", () => {
    const held = applyOverlay(generated(), overlay([item(9)]), references);
    expect(held.reports.map(({ code }) => code)).toEqual(["overlay-orphaned"]);
    expect(held.reports[0]?.message).toMatch(
      /generateEvents laid no such item on the postLaunchTimeline entry 7: it lays an overlay's event items before its checks, when it is given the overlay/,
    );
  });
});

test("an overlay for another mission, and an event item whose entry places two events without saying which, are refused", () => {
  const other = readMissionOverlay({ missionId: "sl-99-2", items: ITEMS });
  const laid = assemble(TIMELINES, other);
  if (laid.refused) throw new Error(JSON.stringify(laid.reports));
  const another = applyOverlay(laid.record, other, references);
  expect(another.reports.map(({ code }) => code)).toEqual([
    "overlay-for-another-mission",
  ]);

  // Two single payloads: the second stage's deployment-start is placed at
  // the first payload's entry, beside that payload's own deployment.
  const ambiguous = overlaid(
    [
      {
        kind: "event-removal",
        timeline: "postLaunchTimeline",
        entryId: 12,
        replaces: {
          wording: "Alpha deploys, manifested by Invented Co.",
          spacexTime: "00:59:00",
        },
        source: INVENTED,
      },
    ],
    {
      preLaunchTimeline: PRE_LAUNCH,
      postLaunchTimeline: [
        ...POST_LAUNCH.filter(({ id }) => id !== 12),
        {
          id: 12,
          time: "00:59:00",
          description: "Alpha deploys, manifested by Invented Co.",
        },
        {
          id: 13,
          time: "01:05:00",
          description: "Beta deploys, manifested by Invented Co.",
        },
      ],
    },
  );
  expect(ambiguous.refused).toBe(true);
  expect(refusals(ambiguous)).toEqual(["overlay-item-ambiguous"]);
  expect(ambiguous.reports.at(-1)?.message).toMatch(
    /places 2 events \("deployment", "deployment-start"\); give the event's generated "name"/,
  );
});

/** The codes of the reports that held a mission, in order. */
const refusals = (mission: AssembledMission | OverlaidMission) =>
  mission.reports
    .filter(({ severity }) => severity === "refused")
    .map(({ code }) => code);

describe("event items are laid before the generator's checks", () => {
  // Main engine cutoff's and stage separation's times exchanged.
  const exchanged: SpaceXTimelines = {
    preLaunchTimeline: PRE_LAUNCH,
    postLaunchTimeline: POST_LAUNCH.map((entry) =>
      entry.id === 4
        ? { ...entry, time: "00:02:34" }
        : entry.id === 5
          ? { ...entry, time: "00:02:30" }
          : entry,
    ),
  };
  const repair = (
    entryId: number,
    wording: string,
    spacexTime: string,
    missionClockSeconds: number,
    to: number,
  ) => ({
    kind: "event-repair",
    timeline: "postLaunchTimeline",
    entryId,
    replaces: { wording, spacexTime, missionClockSeconds },
    event: { missionClockSeconds: to },
    source: "estimate",
    reasoning: "Invented: the two times are exchanged.",
  });
  const cutoff = (to: number) =>
    repair(4, "1st stage main engine cutoff (MECO)", "00:02:34", 154, to);
  const separation = repair(
    5,
    "1st and 2nd stages separate",
    "00:02:30",
    150,
    154,
  );

  test("so repairs mend a mission the checks refuse without them", () => {
    expect(refusals(assemble(exchanged))).toEqual(["times-out-of-order"]);
    const mended = overlaid([cutoff(150), separation], exchanged);
    if (mended.refused) throw new Error(JSON.stringify(mended.reports));
    const time = (name: string) =>
      mended.plan.events.find((event) => event.name === name)
        ?.missionClockSeconds;
    expect([time("main-engine-cutoff"), time("stage-separation")]).toEqual([
      150, 154,
    ]);
    expect(
      mended.record.generated.handFacts.map(({ kind, replaced }) => [
        kind,
        replaced,
      ]),
    ).toEqual([
      [
        "event-repair",
        {
          name: "main-engine-cutoff",
          missionClockSeconds: 154,
          vehicleIds: ["booster"],
        },
      ],
      [
        "event-repair",
        {
          name: "stage-separation",
          missionClockSeconds: 150,
          vehicleIds: ["booster", "upper-stage"],
        },
      ],
    ]);
  });

  test("and a repair that leaves a fault still refuses, laid but held by the check", () => {
    expect(refusals(overlaid([cutoff(151)], exchanged))).toEqual([
      "times-out-of-order",
    ]);
  });

  test("and an overlay with no event item leaves the events as generated", () => {
    const source = { rocket: "Falcon 9", timelines: exchanged };
    expect(
      generateEvents(
        source,
        { eventCatalog, wordings },
        overlay(ITEMS.filter(({ kind }) => !kind.startsWith("event-"))),
      ),
    ).toEqual(generateEvents(source, { eventCatalog, wordings }));
  });
});

describe("a time reading gives an entry whose time could not be read its time", () => {
  const unreadable = (time: string): SpaceXTimelines => ({
    preLaunchTimeline: PRE_LAUNCH,
    postLaunchTimeline: POST_LAUNCH.map((entry) =>
      entry.id === 11 ? { ...entry, time } : entry,
    ),
  });

  test("so the entry is read like any other, and the mission no longer held", () => {
    expect(
      assemble(unreadable("00:08:400")).reports.map(({ code }) => code),
    ).toEqual(["time-not-in-a-listed-form", "engine-start-without-cutoff"]);
    const laid = assemble(unreadable("00:08:400"), overlay([READING]));
    expect(laid.reports).toEqual([]);
    const read = overlaid([READING], unreadable("00:08:400"));
    if (read.refused) throw new Error(JSON.stringify(read.reports));
    const events = read.record.events as readonly Record<string, unknown>[];
    const at = events.findIndex(({ entryId }) => entryId === 11);
    expect(events[at]).toMatchObject({
      name: "second-engine-cutoff-1",
      missionClockSeconds: 520,
      spacexTime: "00:08:400",
      repairedByHand: {
        replaced: { missionClockSeconds: null },
        source: INVENTED,
      },
    });
    expect(read.record.generated.handFacts).toEqual([
      {
        kind: "time-reading",
        at: `events[${String(at)}]`,
        replaced: {
          name: "second-engine-cutoff-1",
          missionClockSeconds: null,
          vehicleIds: ["upper-stage"],
        },
        itemSource: { source: INVENTED, quote: "SECO-1 at T+8:40" },
        entry: { timeline: "postLaunchTimeline", entryId: 11 },
      },
    ]);
  });

  test("once SpaceX corrects the time, the reading no longer fits", () => {
    const held = overlaid([READING], unreadable("00:08:40"));
    expect(refusals(held)).toEqual(["overlay-orphaned"]);
    expect(held.reports.at(-1)?.message).toMatch(
      /SpaceX now writes postLaunchTimeline entry 11 as .* at "00:08:40", not .* at "00:08:400"/,
    );
  });
});

describe("the overlay reader refuses, naming the path", () => {
  const name = ITEMS[0] as Record<string, unknown>;
  const repair = ITEMS[9] as Record<string, unknown>;
  const removal = ITEMS[10] as Record<string, unknown>;
  const read =
    (items: readonly unknown[], root: object = {}) =>
    () =>
      readMissionOverlay({ missionId: "sl-99-1", items, ...root });
  test.each([
    {
      what: "a key at the root it would ignore",
      call: read([name], { comment: "x" }),
      path: "missionOverlay.comment",
      problem: /is not read here, so it would be ignored/,
    },
    {
      what: "a key in a repair's event it would ignore",
      call: read([{ ...repair, event: { wording: "Fairing jettison" } }]),
      path: "missionOverlay.items[0].event.wording",
      problem: /is not read here, so it would be ignored/,
    },
    {
      what: "a key in an event item's replaces it would ignore",
      call: read([
        {
          ...removal,
          replaces: { ...(removal.replaces as object), entryId: 3 },
        },
      ]),
      path: "missionOverlay.items[0].replaces.entryId",
      problem: /is not read here, so it would be ignored/,
    },
    {
      what: "an event on a removal",
      call: read([{ ...removal, event: { missionClockSeconds: 71 } }]),
      path: "missionOverlay.items[0].event",
      problem: /a key of another kind of item, not of a "event-removal"/,
    },
    {
      what: "a source not in the data README's form",
      call: read([{ ...name, source: "a press release" }]),
      path: "missionOverlay.items[0].source",
      problem:
        /must be a URL, a path to a file in data\/snapshots\/, or "estimate"/,
    },
    {
      what: "an estimate without its reasoning",
      call: read([{ ...name, source: "estimate" }]),
      path: "missionOverlay.items[0]",
      problem: /needs its "reasoning"/,
    },
    {
      what: "a repair that does not say the generated value it replaces",
      call: read([
        {
          ...repair,
          replaces: { wording: "Fairing separation", spacexTime: "00:03:00" },
        },
      ]),
      path: "missionOverlay.items[0].replaces",
      problem: /must give "missionClockSeconds" as the generated event has it/,
    },
    {
      what: "a T-zero with no source of its own",
      call: read([{ ...ITEMS[1], tZero: { utc: "2030-01-02T03:04:07Z" } }]),
      path: "missionOverlay.items[0].tZero",
      problem: /is missing "source"/,
    },
    {
      what: "a fact that gives byHand, where the item's source goes",
      call: read([
        {
          ...ITEMS[2],
          launchDirection: {
            ...((ITEMS[2] as Record<string, unknown>)
              .launchDirection as object),
            byHand: {},
          },
        },
      ]),
      path: "missionOverlay.items[0].launchDirection.byHand",
      problem: /is where the item's own source is written/,
    },
    {
      what: "two items for one place",
      call: read([name, { ...name, title: "Another" }]),
      path: "missionOverlay.items[1]",
      problem:
        /is a second item for the mission-name \(missionOverlay\.items\[0\] is the first\)/,
    },
    {
      what: "a key named replaced, which the record keeps for what the generated record held",
      call: read([{ ...name, replaced: "An author's note" }]),
      path: "missionOverlay.items[0].replaced",
      problem: /is where the record says what the generated record held/,
    },
    {
      what: "a repair that repairs nothing",
      call: read([{ ...repair, event: {} }]),
      path: "missionOverlay.items[0].event",
      problem:
        /must repair at least one of "name", "missionClockSeconds", "vehicleIds"/,
    },
    {
      what: "an event item for a whole entry after one for an event of it",
      call: read([
        {
          ...repair,
          replaces: {
            ...(repair.replaces as object),
            name: "fairing-separation",
          },
        },
        {
          ...removal,
          entryId: 7,
          replaces: { wording: "Fairing separation", spacexTime: "00:03:00" },
        },
      ]),
      path: "missionOverlay.items[1]",
      problem:
        /is a second item for the postLaunchTimeline entry 7 \(missionOverlay\.items\[0\] is the first\)/,
    },
    {
      what: "a time reading that says the generator gave a time",
      call: read([
        {
          ...READING,
          replaces: { ...READING.replaces, missionClockSeconds: 520 },
        },
      ]),
      path: "missionOverlay.items[0].replaces.missionClockSeconds",
      problem: /must be null, as the generator has it/,
    },
    {
      what: "a time reading that gives more than the time",
      call: read([
        {
          ...READING,
          event: { ...READING.event, name: "second-engine-cutoff-1" },
        },
      ]),
      path: "missionOverlay.items[0].event.name",
      problem: /is not read here, so it would be ignored/,
    },
    {
      what: "no items",
      call: read([]),
      path: "missionOverlay.items",
      problem: /has no items/,
    },
  ])("$what", ({ call, path, problem }) => {
    expectRefusal(call, path, problem);
  });
});

test("a source may be a path to a file in data/snapshots/", () => {
  expect(
    readMissionOverlay({
      missionId: "sl-99-1",
      items: [
        {
          ...(ITEMS[0] as Record<string, unknown>),
          source: "data/snapshots/spacex/sl-99-1/mission-detail.json",
        },
      ],
    }).items[0]?.source,
  ).toBe("data/snapshots/spacex/sl-99-1/mission-detail.json");
});

test("a profile item replaces a profile the generated record already names", () => {
  const record = generated();
  const named: GeneratedMissionRecord = {
    ...record,
    rocket: { ...record.rocket, vehicleProfileId: "falcon-9-generated" },
  } as GeneratedMissionRecord;
  const overlaid = applyOverlay(
    named,
    overlay([
      {
        ...(ITEMS[4] as Record<string, unknown>),
        replaces: "falcon-9-generated",
      },
    ]),
    references,
  );
  if (overlaid.refused) throw new Error(JSON.stringify(overlaid.reports));
  expect(overlaid.plan.vehicleProfileId).toBe("falcon-9-droneship");
  expect(overlaid.record.generated.handFacts[0]?.replaced).toBe(
    "falcon-9-generated",
  );
});
