// Assembles a whole mission record for a past SpaceX mission from its
// generated events and the few facts the caller supplies, in the format of
// data/missions/*.json, with the marker of a record a generator wrote. Pure:
// it fetches and writes nothing. It ends by reading its own record with the
// library's readers, so it never returns one the publisher would refuse.

import type { EventCatalog } from "../plan/event-catalog";
import type { MissionPlan } from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import type { SiteCatalog } from "../plan/sites";
import type { MissionDisplay } from "../publishing/mission-display";
import { readMissionDisplay } from "../publishing/mission-display";
import type { TimePrecision } from "../published-files/status-file/mission-status";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type {
  GeneratedEvents,
  GeneratedEventTimes,
  LiftoffAtTZero,
} from "./generate-events";
import type { GeneratedEvent } from "./generated-event";
import type { MissionNameRule } from "./mission-name";
import { missionName } from "./mission-name";
import type { JsonObject, JsonValue } from "./mission-overlay";
import type { RecordPlannedReturn } from "./planned-return";
import {
  plannedReturnFromReturnSite,
  RETURN_SITE_VEHICLE,
} from "./planned-return";
import { launchLibrary2LaunchAddress } from "./launch-library-2-outcomes";
import type { GenerationReport } from "./reports";
import { report } from "./reports";
import type { SpaceXSiteNames } from "./spacex-site-names";
import type { EntryTimelineName, TimelineName } from "./timelines";
import { LAUNCH_LIBRARY_2_TIMELINE } from "./timelines";
import type { GeneratedVehicle } from "./vehicles";

/** SpaceX's mission list, whose entry for the mission gives its name, rocket and site. */
export const SPACEX_MISSION_LIST_ADDRESS =
  "https://content.spacex.com/api/spacex-website/launches-page-tiles";

/** SpaceX's mission detail for a link, which gives the timelines. */
export function spacexMissionDetailAddress(link: string): string {
  return `https://content.spacex.com/api/spacex-website/missions/${encodeURIComponent(link)}`;
}

/**
 * The fields of SpaceX's mission list entry for the mission that the record
 * needs, each exactly as written, white space and all.
 */
export interface SpaceXListEntryFields {
  /** `title`, such as "Starlink Mission". */
  readonly title: string;
  /** `vehicle`, the rocket's name, such as "Falcon 9"; the one `generateEvents` was given. */
  readonly vehicle: string;
  /** `launchSite`, such as "SLC-40, Florida". */
  readonly launchSite: string;
  /** `returnSite`, such as "Droneship", where the entry gives one. */
  readonly returnSite: string | null;
  /** `missionStatus`, such as "final", where the entry gives one. */
  readonly missionStatus: string | null;
}

/**
 * T-zero as the caller has it, from a named source, to the precision the
 * source can be claimed to, such as Launch Library 2's `net` to the
 * minute. `utc` is written to the second (or the millisecond), as the
 * record's `tZero.utc` must be, even where it is known only to the minute.
 */
export interface SuppliedTZero {
  readonly utc: string;
  readonly precision: TimePrecision;
  /** A URL, in the data folder's form for a source. */
  readonly source: string;
  /** The field or entry of the source it came from, such as `net`. */
  readonly sourceField?: string;
  readonly note?: string;
}

/**
 * What the caller gives where no source gives a T-zero: why not, in its
 * own words, for the `no-t-zero` refusal's message. Only the caller knows
 * which sources it tried.
 */
export interface NoTZero {
  readonly why: string;
}

/** Everything one mission's record is assembled from, besides the data folder. */
export interface MissionToAssemble {
  /** SpaceX's link for the mission, exactly as given: the mission's identity. */
  readonly link: string;
  readonly listEntry: SpaceXListEntryFields;
  /** What `generateEvents` gave for the mission's timelines. */
  readonly events: GeneratedEvents;
  /** `NoTZero` where no source gives one; the mission is then refused. */
  readonly tZero: SuppliedTZero | NoTZero;
  /**
   * `repeatedSpaceXTitles` of every mission the generator has, such as
   * SpaceX's whole mission list, the same for each mission: a title it
   * holds has the launch date added to the name.
   */
  readonly repeatedTitles: ReadonlyMap<string, readonly string[]>;
}

/** What the data folder gives the assembly, read. */
export interface AssemblyReferences {
  /** `readEventCatalog`: the catalog `generateEvents` was given. */
  readonly eventCatalog: EventCatalog;
  /** `readSites`. */
  readonly sites: SiteCatalog;
  /** `readSpaceXSiteNames`. */
  readonly siteNames: SpaceXSiteNames;
}

/** One event as a generated record holds it, in the hand-written record's form. */
export interface RecordEvent {
  readonly name: string;
  readonly missionClockSeconds: number;
  readonly vehicleIds: readonly string[];
  readonly wording: string;
  readonly source: string;
  readonly timeline: TimelineName;
  readonly entryId: number;
  readonly spacexTime: string;
  /** How `generateEvents` reached it; `deployment-rule` for one placed at another entry. */
  readonly basis: GeneratedEvent["basis"];
  /**
   * Where an item of the mission's overlay repaired it or gave it its time:
   * the fields as generated (`replaced`) and the item's source, with the
   * keys beside it, as written.
   */
  readonly repairedByHand?: {
    readonly replaced: Readonly<Record<string, JsonValue>>;
    readonly [key: string]: JsonValue;
  };
}

/**
 * One event from an entry of Launch Library 2's timeline for the launch,
 * where SpaceX's detail has none, as a generated record holds it: its
 * source the launch, the entry's place in its `timeline` (`sourceField`,
 * and `entryId`, as reports name it), the entry's type and time quoted as
 * the service writes them, and its credit. No `wording`: the type's
 * abbrev is Launch Library 2's, not the operator's wording, which the
 * mission file's `wording` is.
 */
export interface RecordLaunchLibrary2Event {
  readonly name: string;
  readonly missionClockSeconds: number;
  readonly vehicleIds: readonly string[];
  readonly source: string;
  readonly sourceField: string;
  readonly quotes: readonly string[];
  readonly credit: string;
  readonly timeline: typeof LAUNCH_LIBRARY_2_TIMELINE;
  readonly entryId: number;
  /** The entry's `relative_time`, exactly as written. */
  readonly relativeTime: string;
  /** `launch-library-2-type`, or `deployment-rule` for one placed at another entry. */
  readonly basis: GeneratedEvent["basis"];
}

/**
 * The liftoff `generateEvents` added at T-zero, where no entry gives one,
 * as a record holds it: its source is the T-zero's, since T-zero is
 * liftoff by definition, and its wording says it is the project's.
 */
export interface RecordLiftoffAtTZero {
  readonly name: "liftoff";
  readonly missionClockSeconds: 0;
  readonly vehicleIds: readonly string[];
  readonly wording: LiftoffAtTZero["wording"];
  /** The T-zero's `source`, and its `sourceField` where it gives one. */
  readonly source: string;
  readonly sourceField?: string;
  readonly derivation: string;
  readonly basis: "t-zero";
}

/**
 * One vehicle as a generated record holds it: no planned end point yet,
 * and, for the booster, the planned return SpaceX's return site gives, which
 * only the outcome rule reads (planned-return.ts).
 */
export interface RecordVehicle {
  readonly id: string;
  readonly kind: string;
  /** Its role, where its vehicle profile tells vehicles of its kind apart by one. */
  readonly role?: string;
  readonly name: string;
  readonly nameReasoning: string;
  readonly shownAt?: { readonly event: string; readonly reasoning: string };
  readonly plannedReturn?: RecordPlannedReturn;
}

/**
 * A mission record as this function writes it, the JSON of
 * data/missions/<mission id>.json. No launch direction, target orbit,
 * planned end point, outcome or hand correction: the inputs give none.
 * The booster's planned return, where SpaceX's return site gives one, is
 * not a planned end point.
 */
export interface GeneratedMissionRecord {
  readonly about: string;
  readonly generated: {
    readonly fromHistory: true;
    /** `launch-library-2` where Launch Library 2's timeline gave the events. */
    readonly eventTimes: GeneratedEventTimes;
  };
  readonly mission: {
    readonly title: string;
    readonly spacexLink: string;
    readonly nameRule: MissionNameRule;
    readonly source: string;
    /** The list entry's fields as written, which nothing reads. */
    readonly listEntry: SpaceXListEntryFields & { readonly link: string };
  };
  readonly rocket: {
    readonly name: string;
    readonly source: string;
    readonly sourceField: "vehicle";
  };
  readonly tZero: {
    readonly utc: string;
    /** Published in the status file beside T-zero (`tZeroPrecision`). */
    readonly precision: TimePrecision;
    readonly source: string;
    readonly sourceField?: string;
    readonly note?: string;
  };
  readonly launchSiteId: string;
  readonly launchSiteSource: {
    readonly source: string;
    readonly quote: string;
  };
  readonly vehicles: readonly RecordVehicle[];
  /** In the order listed, a liftoff added at T-zero after the pre-launch timeline's. */
  readonly events: readonly (
    RecordEvent | RecordLaunchLibrary2Event | RecordLiftoffAtTZero
  )[];
  readonly ignoredTimelineEntries: readonly {
    readonly timeline: EntryTimelineName;
    readonly entryId: number;
    readonly spacexTime: string;
    readonly wording: string;
    readonly source: string;
    readonly reason: string;
  }[];
  /**
   * The events items of the mission's overlay removed, as generated, each
   * with the item's source in `removedByHand`; none without such an item.
   */
  readonly eventsRemovedByHand?: readonly ((
    RecordEvent | RecordLaunchLibrary2Event
  ) & {
    readonly removedByHand: JsonObject;
  })[];
}

/**
 * A mission's record, with what the readers made of it, or a refusal. The
 * reports are `generateEvents`'s first, then the assembly's own, in the
 * same form; `refused` is true when any of them holds the mission back.
 */
export type AssembledMission =
  | {
      readonly refused: false;
      readonly record: GeneratedMissionRecord;
      /** `readMissionPlan` of the record. */
      readonly plan: MissionPlan;
      /** `readMissionDisplay` of the record. */
      readonly display: MissionDisplay;
      readonly reports: readonly GenerationReport[];
    }
  | {
      readonly refused: true;
      readonly reports: readonly GenerationReport[];
    };

const NAME_REASONING =
  "SpaceX's files name no vehicle, so the name says only what the vehicle is, in the glossary's terms: the rocket and its booster or second stage, or a payload or a payload batch, a payload numbered in the order its deployment is listed.";

const STARSHIP_REASONING =
  'SpaceX\'s files name no vehicle, so the name follows the hand-written Starship record\'s, data/missions/starship-flight-15.json, which names its booster and ship, the glossary\'s kinds for them, "Super Heavy" and "Starship".';

const DRAGON_REASONING =
  'SpaceX\'s files name no vehicle, so the name says only what the payload is: a Dragon, being the one payload named in the mission\'s "nosecone-opening-start", which data/event-names.json describes as "Dragon begins opening its nosecone in orbit, uncovering its docking port" and which is on every Dragon mission saved and on no other. The site knows a Dragon by the same event (packages/site/src/lib/3d-view/vehicle-model-catalog.ts, isDragon).';

const DRAGON_KIND_RULE =
  "The project's rule for a Dragon's kind: 'Crew Dragon' when the launch escape event names it or SpaceX's title starts 'Crew-'; 'Cargo Dragon' when the title starts 'CRS-'; plain 'Dragon' otherwise, as for a private crew flight with neither.";

/**
 * Why a Dragon is a Crew Dragon, by what held: the launch escape event,
 * SpaceX's title, or both.
 */
function crewDragonReasoning(byEvent: boolean, byTitle: boolean): string {
  const event =
    "the mission's \"launch-escape-system-armed\" names it, the crew capsule's launch escape system armed on the pad, which only a crew flight has";
  const title = 'SpaceX\'s title starts "Crew-"';
  const because =
    byEvent && byTitle
      ? `${event}, and ${title}`
      : byEvent
        ? `${event}; SpaceX's title does not start "Crew-"`
        : `${title}; no "launch-escape-system-armed" names it`;
  return `${DRAGON_REASONING} A Crew Dragon: ${because}. ${DRAGON_KIND_RULE}`;
}

const CARGO_DRAGON_REASONING = `${DRAGON_REASONING} A Cargo Dragon: no "launch-escape-system-armed" names it, and SpaceX's title starts "CRS-". ${DRAGON_KIND_RULE}`;

const PLAIN_DRAGON_REASONING = `${DRAGON_REASONING} Neither Crew nor Cargo is said: no "launch-escape-system-armed" names it, and SpaceX's title starts neither "Crew-" nor "CRS-", as a private crew flight's may not. ${DRAGON_KIND_RULE}`;

const CENTER_CORE_REASONING =
  "SpaceX's files name no vehicle, so the name says only what the vehicle is: Falcon Heavy's center core, as its id and the event-name mapping's descriptions and notes call it: a booster in the role of center core, the glossary's term for which of the rocket's boosters it is.";

/**
 * Each vehicle's name and the reasoning for it, by the rocket and the
 * vehicle's id. SpaceX's files name no vehicle, so the name says only what
 * the vehicle is, from the rocket, as the generated ids do (vehicles.ts),
 * in GLOSSARY.md's terms where they read well: a booster, a second stage.
 * Starship's follow Flight 15's hand-written record, and Falcon Heavy's
 * center core keeps the name its id and the event-name mapping's
 * descriptions give it.
 */
const VEHICLE_NAMES: ReadonlyMap<
  string,
  ReadonlyMap<string, { readonly name: string; readonly reasoning: string }>
> = new Map([
  [
    "Falcon 9",
    new Map([
      ["booster", { name: "Falcon 9 booster", reasoning: NAME_REASONING }],
      [
        "upper-stage",
        { name: "Falcon 9 second stage", reasoning: NAME_REASONING },
      ],
    ]),
  ],
  [
    "Falcon Heavy",
    new Map([
      [
        "side-booster-1",
        { name: "Falcon Heavy side booster 1", reasoning: NAME_REASONING },
      ],
      [
        "side-booster-2",
        { name: "Falcon Heavy side booster 2", reasoning: NAME_REASONING },
      ],
      [
        "center-core",
        { name: "Falcon Heavy center core", reasoning: CENTER_CORE_REASONING },
      ],
      [
        "upper-stage",
        { name: "Falcon Heavy second stage", reasoning: NAME_REASONING },
      ],
    ]),
  ],
  [
    "Starship",
    new Map([
      ["booster", { name: "Super Heavy", reasoning: STARSHIP_REASONING }],
      ["ship", { name: "Starship", reasoning: STARSHIP_REASONING }],
    ]),
  ],
]);

/**
 * Whether a payload is a Dragon: the one payload named in the mission's
 * `nosecone-opening-start`, the rule the site's 3D view uses
 * (packages/site/src/lib/3d-view/vehicle-model-catalog.ts, isDragon), so
 * the name and the drawn model agree. Dragon is the only payload that
 * opens a nosecone; that event is on every Dragon mission saved (Crew-11
 * to 13, CRS-33 to 35) and on no other. Exactly one: the generator gives an event
 * that is not a deployment to every vehicle of its wording's kinds
 * (generate-events.ts), so with Dragon and another payload aboard the
 * event names both, and which is Dragon is not known; each keeps
 * "Payload N".
 */
function isDragon(
  vehicle: GeneratedVehicle,
  vehicles: readonly GeneratedVehicle[],
  events: readonly GeneratedEvent[],
): boolean {
  const payloads = new Set(
    vehicles.filter(({ kind }) => kind === "payload").map(({ id }) => id),
  );
  return (
    payloads.has(vehicle.id) &&
    events.some(({ name, vehicleIds }) => {
      if (name !== "nosecone-opening-start") return false;
      const named = vehicleIds.filter((id) => payloads.has(id));
      return named.length === 1 && named[0] === vehicle.id;
    })
  );
}

function vehicleName(
  rocket: string,
  spacexTitle: string,
  vehicle: GeneratedVehicle,
  vehicles: readonly GeneratedVehicle[],
  events: readonly GeneratedEvent[],
): { readonly name: string; readonly reasoning: string } {
  const own = VEHICLE_NAMES.get(rocket)?.get(vehicle.id);
  if (own !== undefined) return own;
  if (vehicle.kind === "payload-batch") {
    return { name: "Payload batch", reasoning: NAME_REASONING };
  }
  if (isDragon(vehicle, vehicles, events)) {
    // Crew where the launch escape system's arming names the capsule, a
    // crew flight's alone, or SpaceX's title says Crew; Cargo where the
    // title says CRS; plain Dragon otherwise. The title's capitals do not
    // matter ("CREW-" is "Crew-").
    const title = spacexTitle.trim().toLowerCase();
    const byTitle = title.startsWith("crew-");
    const byEvent = events.some(
      ({ name, vehicleIds }) =>
        name === "launch-escape-system-armed" &&
        vehicleIds.includes(vehicle.id),
    );
    if (byEvent || byTitle) {
      return {
        name: "Crew Dragon",
        reasoning: crewDragonReasoning(byEvent, byTitle),
      };
    }
    return title.startsWith("crs-")
      ? { name: "Cargo Dragon", reasoning: CARGO_DRAGON_REASONING }
      : { name: "Dragon", reasoning: PLAIN_DRAGON_REASONING };
  }
  const number = /^payload-([0-9]+)$/.exec(vehicle.id)?.[1];
  return {
    name: number === undefined ? vehicle.id : `Payload ${number}`,
    reasoning: NAME_REASONING,
  };
}

/**
 * The event at which a payload batch is shown: its deployment, or, where
 * SpaceX lists the deployment's start and end, its end, as Flight 15's
 * record shows its batch.
 */
function shownAtEvent(
  vehicleId: string,
  events: readonly GeneratedEvent[],
): string | undefined {
  const names = new Set(
    events
      .filter(({ vehicleIds }) => vehicleIds.includes(vehicleId))
      .map(({ name }) => name),
  );
  return ["deployment", "deployment-end"].find((name) => names.has(name));
}

function launchSite(
  spacexName: string,
  siteNames: SpaceXSiteNames,
): { readonly siteId: string } | { readonly problem: string } {
  const siteId = siteNames.siteIds.get(spacexName);
  if (siteId !== undefined) return { siteId };
  const reason = siteNames.notMapped.get(spacexName);
  return {
    problem:
      reason === undefined
        ? `SpaceX's launch site ${JSON.stringify(spacexName)} is not in data/spacex-site-names.json; add it there, to a site or with the reason it names none`
        : `SpaceX's launch site ${JSON.stringify(spacexName)} names no site; data/spacex-site-names.json says: ${reason}`,
  };
}

const LAUNCH_LIBRARY_2_CREDIT =
  "Launch Library 2, by The Space Devs (https://thespacedevs.com).";

/**
 * An event as the record holds it, in the hand-written record's form: from
 * SpaceX's detail, or, for an entry of Launch Library 2's timeline, from
 * the launch (`launchLibrary2LaunchId`).
 */
function recordEvent(
  event: GeneratedEvent,
  detail: string,
  launchLibrary2LaunchId: string | undefined,
): RecordEvent | RecordLaunchLibrary2Event {
  const { timeline } = event.source;
  if (timeline === LAUNCH_LIBRARY_2_TIMELINE) {
    if (launchLibrary2LaunchId === undefined) {
      throw new Error(
        "assembleMissionRecord: an event from Launch Library 2's timeline, with no launch named",
      );
    }
    const { entryId, wording: abbrev, spacexTime: relativeTime } = event.source;
    return {
      name: event.name,
      missionClockSeconds: event.missionClockSeconds,
      vehicleIds: event.vehicleIds,
      source: launchLibrary2LaunchAddress(launchLibrary2LaunchId),
      sourceField: `timeline[${String(entryId)}]`,
      quotes: [
        `"abbrev":${JSON.stringify(abbrev)}`,
        `"relative_time":${JSON.stringify(relativeTime)}`,
      ],
      credit: LAUNCH_LIBRARY_2_CREDIT,
      timeline,
      entryId,
      relativeTime,
      basis: event.basis,
    };
  }
  return {
    name: event.name,
    missionClockSeconds: event.missionClockSeconds,
    vehicleIds: event.vehicleIds,
    wording: event.source.wording,
    source: detail,
    timeline,
    entryId: event.source.entryId,
    spacexTime: event.source.spacexTime,
    basis: event.basis,
  };
}

/**
 * The record's events with the liftoff added at T-zero, where there is
 * one, after the pre-launch timeline's events, or, for events from Launch
 * Library 2's one timeline, after those before T-zero, at the T-zero's
 * source.
 */
function withLiftoffAtTZero(
  events: readonly (RecordEvent | RecordLaunchLibrary2Event)[],
  liftoff: LiftoffAtTZero | undefined,
  tZero: SuppliedTZero,
): readonly (RecordEvent | RecordLaunchLibrary2Event | RecordLiftoffAtTZero)[] {
  if (liftoff === undefined) return events;
  const firstAfter = events.findIndex(
    ({ timeline, missionClockSeconds }) =>
      timeline === "postLaunchTimeline" ||
      (timeline === LAUNCH_LIBRARY_2_TIMELINE && missionClockSeconds >= 0),
  );
  const at = firstAfter === -1 ? events.length : firstAfter;
  const added: RecordLiftoffAtTZero = {
    name: liftoff.name,
    missionClockSeconds: liftoff.missionClockSeconds,
    vehicleIds: liftoff.vehicleIds,
    wording: liftoff.wording,
    source: tZero.source,
    ...(tZero.sourceField === undefined
      ? {}
      : { sourceField: tZero.sourceField }),
    derivation:
      "T-zero is the moment of liftoff (GLOSSARY.md), and SpaceX's timelines for the mission list no liftoff, so the generator adds one at T-zero, with T-zero's source.",
    basis: "t-zero",
  };
  return [...events.slice(0, at), added, ...events.slice(at)];
}

/**
 * Assembles a mission record for a past SpaceX mission from its generated
 * events and the facts the caller supplies. It never throws for anything
 * in its inputs: it refuses, with reports, a mission `generateEvents`
 * refused, one whose launch site is not a known site, one with no T-zero or
 * no name, and any record `readMissionPlan` or `readMissionDisplay` would
 * refuse. Nothing is invented: what the inputs do not give is left out.
 */
export function assembleMissionRecord(
  {
    link,
    listEntry,
    events: generated,
    tZero: given,
    repeatedTitles,
  }: MissionToAssemble,
  { eventCatalog, sites, siteNames }: AssemblyReferences,
): AssembledMission {
  const reports: GenerationReport[] = [...generated.reports];

  if (listEntry.missionStatus !== "final") {
    reports.push(
      report(
        "spacex-status-not-final",
        `SpaceX's mission list gives the mission's status as ${JSON.stringify(listEntry.missionStatus)}, not "final"; the status lags (data-sources.md), so the record is still generated from history`,
      ),
    );
  }
  const site = launchSite(listEntry.launchSite, siteNames);
  if ("problem" in site) {
    reports.push(report("unknown-launch-site", site.problem));
  }
  const tZero = "why" in given ? undefined : given;
  if ("why" in given) {
    reports.push(
      report(
        "no-t-zero",
        `no T-zero was supplied, and none is guessed: ${given.why}`,
      ),
    );
  }
  const name = missionName(
    link,
    listEntry.title,
    tZero === undefined
      ? undefined
      : { titles: repeatedTitles, tZeroUtc: tZero.utc },
  );
  if (name?.rule === "spacex-title-and-launch-date") {
    const links = repeatedTitles.get(listEntry.title.trim()) ?? [];
    reports.push(
      report(
        "spacex-title-repeated",
        `SpaceX's title ${JSON.stringify(listEntry.title.trim())} is that of ${String(links.length)} missions (${links.join(", ")}), so the generated name adds the launch date in UTC: ${JSON.stringify(name.name)}`,
      ),
    );
  }
  if (name === undefined) {
    reports.push(
      report(
        "no-mission-name",
        `SpaceX's title is ${JSON.stringify(listEntry.title)}, which leaves no name, and the link gives none`,
      ),
    );
  }
  const batchesShownAt = generated.vehicles
    .filter(({ kind }) => kind === "payload-batch")
    .map((vehicle) => ({
      vehicle,
      event: shownAtEvent(vehicle.id, generated.events),
    }));
  for (const { vehicle, event } of batchesShownAt) {
    if (event === undefined) {
      reports.push(
        report(
          "no-event-to-show-the-batch-at",
          `the payload batch "${vehicle.id}" has neither a "deployment" nor a "deployment-end", at which it would be shown`,
          { vehicleIds: [vehicle.id] },
        ),
      );
    }
  }

  if (
    reports.some(({ severity }) => severity === "refused") ||
    "problem" in site ||
    tZero === undefined ||
    name === undefined
  ) {
    return { refused: true, reports };
  }

  const detail = spacexMissionDetailAddress(link);
  const planned = plannedReturnFromReturnSite(
    {
      returnSite: listEntry.returnSite,
      rocket: listEntry.vehicle,
      launchSite: sites.get(site.siteId),
      listSource: SPACEX_MISSION_LIST_ADDRESS,
      detailSource: detail,
      vehicles: generated.vehicles,
      events: generated.events,
    },
    siteNames,
  );
  reports.push(...planned.reports);
  const record: GeneratedMissionRecord = {
    about: `Generated by the flight model's assembleMissionRecord from SpaceX's mission list entry and mission detail for ${link}, ${generated.launchLibrary2LaunchId === undefined ? "" : `the events and their times from Launch Library 2's timeline for the launch, ${launchLibrary2LaunchAddress(generated.launchLibrary2LaunchId)}, since SpaceX's mission detail has no timeline, `}and a T-zero from ${tZero.source}. Not hand-checked. No vehicle has a planned end point yet, so no trajectory is built, and the record gives no launch direction or target orbit, which SpaceX's files do not give.${planned.plannedReturn === undefined ? "" : " The booster's plannedReturn, from SpaceX's return site, is not a planned end point: only the outcomes from Launch Library 2 are judged against it."}`,
    generated: { fromHistory: true, eventTimes: generated.eventTimes },
    mission: {
      title: name.name,
      spacexLink: link,
      nameRule: name.rule,
      source: SPACEX_MISSION_LIST_ADDRESS,
      listEntry: {
        link,
        title: listEntry.title,
        vehicle: listEntry.vehicle,
        launchSite: listEntry.launchSite,
        returnSite: listEntry.returnSite,
        missionStatus: listEntry.missionStatus,
      },
    },
    rocket: {
      name: listEntry.vehicle,
      source: SPACEX_MISSION_LIST_ADDRESS,
      sourceField: "vehicle",
    },
    tZero: {
      utc: tZero.utc,
      precision: tZero.precision,
      source: tZero.source,
      ...(tZero.sourceField === undefined
        ? {}
        : { sourceField: tZero.sourceField }),
      ...(tZero.note === undefined ? {} : { note: tZero.note }),
    },
    launchSiteId: site.siteId,
    launchSiteSource: {
      source: SPACEX_MISSION_LIST_ADDRESS,
      quote: `"launchSite": ${JSON.stringify(listEntry.launchSite)}`,
    },
    vehicles: generated.vehicles.map((vehicle) => {
      const named = vehicleName(
        listEntry.vehicle,
        listEntry.title,
        vehicle,
        generated.vehicles,
        generated.events,
      );
      const shownAt = batchesShownAt.find(
        (batch) => batch.vehicle === vehicle,
      )?.event;
      return {
        id: vehicle.id,
        kind: vehicle.kind,
        ...(vehicle.role === undefined ? {} : { role: vehicle.role }),
        name: named.name,
        nameReasoning: named.reasoning,
        ...(shownAt === undefined
          ? {}
          : {
              shownAt: {
                event: shownAt,
                reasoning:
                  shownAt === "deployment"
                    ? "Its deployment, the one event at which it leaves the vehicle carrying it."
                    : "The end of its deployment, as Starship Flight 15's record shows its batch, once every payload of it has left.",
              },
            }),
        ...(planned.plannedReturn === undefined ||
        vehicle.id !== RETURN_SITE_VEHICLE
          ? {}
          : { plannedReturn: planned.plannedReturn }),
      };
    }),
    events: withLiftoffAtTZero(
      generated.events.map((event) => ({
        ...recordEvent(event, detail, generated.launchLibrary2LaunchId),
        ...(event.byHand === undefined
          ? {}
          : {
              repairedByHand: {
                replaced: event.byHand.replaced,
                ...event.byHand.itemSource,
              },
            }),
      })),
      generated.liftoffAtTZero,
      tZero,
    ),
    ignoredTimelineEntries: generated.ignored.map((entry) => ({
      timeline: entry.timeline,
      entryId: entry.entryId,
      spacexTime: entry.spacexTime,
      wording: entry.wording,
      source: detail,
      reason: entry.reason,
    })),
    ...(generated.removedByHand.length === 0
      ? {}
      : {
          eventsRemovedByHand: generated.removedByHand.map((event) => ({
            ...recordEvent(event, detail, generated.launchLibrary2LaunchId),
            removedByHand: event.removedByHand.itemSource,
          })),
        }),
  };

  // The readers take parsed JSON; what is written is what is read.
  const json: unknown = JSON.parse(JSON.stringify(record));
  try {
    const plan = readMissionPlan(json, { eventCatalog, sites });
    const display = readMissionDisplay(json, plan);
    return { refused: false, record, plan, display, reports };
  } catch (error) {
    if (!(error instanceof MalformedTrajectoriesError)) throw error;
    reports.push(
      report(
        "refused-by-a-reader",
        `the assembled record is refused by the library's readers: ${error.message}`,
      ),
    );
    return { refused: true, reports };
  }
}
