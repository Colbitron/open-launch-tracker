// Lays a mission's overlay, its hand facts, over its generated record, so
// that the record can be generated again and the hand facts laid over it
// again, never lost. Pure: it reads and writes nothing. Each item applies
// only where the generated record still holds what the item says it
// replaces; one that no longer fits holds the mission back, and is never
// dropped. The overlay's event items are laid earlier, by generateEvents,
// before its checks; here they are found where it laid them and listed
// with the rest. It ends by reading its own record with the library's
// readers, so it never returns one the publisher would refuse for its form.

import type { EventCatalog } from "../plan/event-catalog";
import type { MissionPlan } from "../plan/mission-plan";
import { readMissionPlan } from "../plan/read-mission-plan";
import type { SiteCatalog } from "../plan/sites";
import type { MissionDisplay } from "../publishing/mission-display";
import { readMissionDisplay } from "../publishing/mission-display";
import { MalformedTrajectoriesError } from "../trajectory/well-formed";
import type { GeneratedMissionRecord } from "./assemble-mission-record";
import type {
  EventItem,
  JsonObject,
  JsonValue,
  MissionOverlay,
  OverlayItem,
  OverlayItemKind,
} from "./mission-overlay";
import {
  BY_HAND_KEY,
  isEventItem,
  REPAIRABLE_EVENT_FIELDS,
} from "./mission-overlay";
import { isObject, orphanedReport, quoted, sameJson } from "./overlay-reports";
import type { GenerationReport } from "./reports";
import { report } from "./reports";
import type { TimelineName } from "./timelines";

/** What the data folder gives `applyOverlay`, read, for its readers. */
export interface OverlayReferences {
  /** `readEventCatalog`. */
  readonly eventCatalog: EventCatalog;
  /** `readSites`. */
  readonly sites: SiteCatalog;
}

/**
 * One hand fact in an overlaid record: its kind, where it is in the record
 * (`at`, such as `events[9]` or `flown.handCorrections[0]`; a removed
 * event is at `eventsRemovedByHand[…]`), what the generated record held
 * there (`replaced`, `null` for nothing), the item's source with the keys
 * beside it, as written (`itemSource`), and, for an event, the timeline
 * entry it came from.
 */
export interface HandFact {
  readonly kind: OverlayItemKind;
  readonly at: string;
  readonly replaced: JsonValue;
  readonly itemSource: JsonObject;
  readonly entry?: {
    readonly timeline: TimelineName;
    readonly entryId: number;
  };
}

/**
 * A generated record with its overlay's hand facts laid over it: still a
 * generated record, with the generator's marker, which now lists the hand
 * facts (`generated.handFacts`). Its other keys are a mission record's.
 */
export interface OverlaidMissionRecord {
  readonly generated: GeneratedMissionRecord["generated"] & {
    readonly handFacts: readonly HandFact[];
  };
  readonly [key: string]: unknown;
}

/** An overlaid record, with what the readers made of it, or a refusal. */
export type OverlaidMission =
  | {
      readonly refused: false;
      readonly record: OverlaidMissionRecord;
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

type Json = Record<string, unknown>;

/** Where in the generated record an item's fact goes, found. */
type Resolved =
  | { readonly kind: "value"; readonly current: unknown }
  | {
      readonly kind: "event";
      /** Where generateEvents laid it, such as `events[5]`. */
      readonly at: string;
      /** The event's generated name, time and vehicles. */
      readonly replaced: JsonValue;
    }
  | { readonly kind: "problem"; readonly report: GenerationReport };

function orphaned(item: OverlayItem, index: number, why: string): Resolved {
  return {
    kind: "problem",
    report: orphanedReport(item, index, why, "record"),
  };
}

const pick = (event: Json): Record<string, JsonValue> =>
  Object.fromEntries(
    REPAIRABLE_EVENT_FIELDS.map((field) => [field, event[field] as JsonValue]),
  );

/** The generated record's value an item replaces, or why there is none. */
function resolve(item: OverlayItem, index: number, record: Json): Resolved {
  const vehicles = (record.vehicles as readonly Json[] | undefined) ?? [];
  const flown = isObject(record.flown) ? record.flown : {};
  const flownFor = (key: string, vehicleId: string): unknown =>
    ((flown[key] as readonly Json[] | undefined) ?? []).find(
      (entry) => entry.vehicleId === vehicleId,
    );
  const ofVehicle = (vehicleId: string, current: () => unknown): Resolved =>
    vehicles.some(({ id }) => id === vehicleId)
      ? { kind: "value", current: current() }
      : orphaned(
          item,
          index,
          `the generated record has no vehicle "${vehicleId}"`,
        );
  switch (item.kind) {
    case "mission-name":
      return { kind: "value", current: (record.mission as Json).title };
    case "t-zero":
      return { kind: "value", current: record.tZero };
    case "launch-direction":
      return { kind: "value", current: record.launchDirection };
    case "target-orbit":
      return { kind: "value", current: record.targetOrbit };
    case "vehicle-profile":
      return {
        kind: "value",
        current: (record.rocket as Json).vehicleProfileId,
      };
    case "planned-end-point":
      return ofVehicle(
        item.vehicleId,
        () => vehicles.find(({ id }) => id === item.vehicleId)?.plannedEndPoint,
      );
    case "hand-correction":
      return ofVehicle(item.vehicleId, () =>
        flownFor("handCorrections", item.vehicleId),
      );
    case "outcome":
      return ofVehicle(item.vehicleId, () =>
        flownFor("outcomes", item.vehicleId),
      );
    case "event-repair":
    case "event-removal":
    case "time-reading":
      return laidEvent(item, index, record);
  }
}

/**
 * The event generateEvents laid an event item on, found by its mark: a
 * repaired event, or one given its time, by `repairedByHand`, and a
 * removed one under `eventsRemovedByHand`, at the item's entry and, where
 * the item names it, with the event's generated name. An item is laid only
 * where it fits, so one not found was not laid: the events were generated
 * without the overlay, or the generator left the event out.
 */
function laidEvent(item: EventItem, index: number, record: Json): Resolved {
  const { key } = item;
  const removal = item.kind === "event-removal";
  const list = removal ? "eventsRemovedByHand" : "events";
  const mark = removal ? "removedByHand" : "repairedByHand";
  const candidates = ((record[list] as readonly Json[] | undefined) ?? [])
    .map((event, at) => ({ event, at }))
    .filter(
      ({ event }) =>
        event.timeline === key.timeline &&
        event.entryId === key.entryId &&
        isObject(event[mark]),
    )
    .map(({ event, at }) => {
      const replaced = removal
        ? {}
        : ((event[mark] as Json).replaced as Readonly<Record<string, unknown>>);
      return {
        at: `${list}[${String(at)}]`,
        generated: { ...pick(event), ...replaced } as Record<string, JsonValue>,
      };
    })
    .filter(
      ({ generated }) =>
        key.generated.name === undefined ||
        generated.name === key.generated.name,
    );
  const [found, ...others] = candidates;
  if (found === undefined || others.length > 0) {
    return orphaned(
      item,
      index,
      `generateEvents laid no such item on the ${key.timeline} entry ${String(key.entryId)}: it lays an overlay's event items before its checks, when it is given the overlay, and only where they fit`,
    );
  }
  return { kind: "event", at: found.at, replaced: found.generated };
}

/** A record's keys in the order a hand-written record gives them. */
const RECORD_KEY_ORDER = [
  "about",
  "generated",
  "mission",
  "rocket",
  "tZero",
  "launchSiteId",
  "launchSiteSource",
  "launchDirection",
  "targetOrbit",
  "vehicles",
  "events",
  "ignoredTimelineEntries",
  "eventsRemovedByHand",
  "flown",
];

function ordered(record: Json): Json {
  const out: Json = {};
  for (const key of RECORD_KEY_ORDER) {
    if (record[key] !== undefined) out[key] = record[key];
  }
  for (const [key, value] of Object.entries(record)) {
    if (!(key in out) && value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * Lays a mission's overlay over its generated record, as the README of
 * this package describes ("Hand facts over a generated record"). The
 * overlay's event items must already be laid, by `generateEvents` given
 * the same overlay; here they are found and listed. It never throws for
 * anything in its inputs. It refuses, with reports, an overlay for another
 * mission; any item that no longer fits the record, or an event item
 * `generateEvents` did not lay, each reported (`overlay-orphaned`),
 * applying none of them; and a record the library's readers refuse once
 * the facts are laid over it. The record it returns keeps the generator's
 * marker, which lists the hand facts.
 */
export function applyOverlay(
  generated: GeneratedMissionRecord,
  overlay: MissionOverlay,
  { eventCatalog, sites }: OverlayReferences,
): OverlaidMission {
  // A copy, through JSON as a file would be, that this function may change.
  const record = JSON.parse(JSON.stringify(generated)) as Json;
  const link = generated.mission.spacexLink;
  if (overlay.missionId !== link) {
    return {
      refused: true,
      reports: [
        report(
          "overlay-for-another-mission",
          `the overlay is for "${overlay.missionId}", but the record is "${link}"'s`,
        ),
      ],
    };
  }

  // Every item is matched to the generated record as it was generated,
  // before anything is laid over it, and every one that does not fit is
  // reported at once.
  const resolved = overlay.items.map((item, index) => {
    const found = resolve(item, index, record);
    if (
      found.kind === "value" &&
      "replaces" in item &&
      !sameJson(found.current ?? null, item.replaces)
    ) {
      return orphaned(
        item,
        index,
        `it replaces ${quoted(item.replaces)}, but the generated record holds ${quoted(found.current ?? null)} there`,
      );
    }
    return found;
  });
  const problems = resolved.flatMap((found) =>
    found.kind === "problem" ? [found.report] : [],
  );
  if (problems.length > 0) return { refused: true, reports: problems };

  const handFacts: HandFact[] = [];
  const mission = record.mission as Json;
  const rocket = record.rocket as Json;
  const vehicles = record.vehicles as Json[];
  const flown: Json = isObject(record.flown) ? { ...record.flown } : {};
  const pushFlown = (key: string, value: Json): string => {
    const list = [...((flown[key] as Json[] | undefined) ?? []), value];
    flown[key] = list;
    return `flown.${key}[${String(list.length - 1)}]`;
  };
  overlay.items.forEach((item, index) => {
    const found = resolved[index];
    const replaced =
      found?.kind === "value"
        ? ((found.current ?? null) as JsonValue)
        : found?.kind === "event"
          ? found.replaced
          : null;
    // A fact given as an object, with the item's source beside it inside.
    const withSource = (fact: JsonObject): JsonObject => ({
      ...fact,
      [BY_HAND_KEY]: item.prose,
    });
    // Lays the item's fact in the record, and says where it went.
    const lay = (): string => {
      switch (item.kind) {
        case "mission-name":
          mission.title = item.title;
          mission.nameRule = "hand";
          mission.nameByHand = { replaced: item.replaces, ...item.prose };
          return "mission.title";
        case "t-zero":
          record.tZero = withSource(item.tZero);
          // A liftoff added at T-zero takes the hand T-zero's source.
          record.events = (record.events as readonly Json[]).map((event) => {
            if (event.basis !== "t-zero") return event;
            const out: Json = {};
            for (const [key, value] of Object.entries(event)) {
              if (key === "sourceField") continue;
              out[key] = key === "source" ? item.tZero.source : value;
              if (key === "source" && item.tZero.sourceField !== undefined) {
                out.sourceField = item.tZero.sourceField;
              }
            }
            return out;
          });
          return "tZero";
        case "launch-direction":
          record.launchDirection = withSource(item.launchDirection);
          return "launchDirection";
        case "target-orbit":
          record.targetOrbit = withSource(item.targetOrbit);
          return "targetOrbit";
        case "vehicle-profile": {
          // The generated profile, if any, is what the item replaces.
          const { name, ...rest } = rocket;
          delete rest.vehicleProfileId;
          record.rocket = {
            name,
            vehicleProfileId: item.vehicleProfileId,
            vehicleProfileByHand: item.prose,
            ...rest,
          };
          return "rocket.vehicleProfileId";
        }
        case "planned-end-point": {
          const at = vehicles.findIndex(({ id }) => id === item.vehicleId);
          vehicles[at] = {
            ...vehicles[at],
            plannedEndPoint: withSource(item.plannedEndPoint),
          };
          return `vehicles[${String(at)}].plannedEndPoint`;
        }
        case "hand-correction":
          return pushFlown("handCorrections", withSource(item.handCorrection));
        case "outcome":
          return pushFlown("outcomes", withSource(item.outcome));
        case "event-repair":
        case "event-removal":
        case "time-reading":
          // Laid by generateEvents, before its checks.
          return found?.kind === "event" ? found.at : "";
      }
    };
    const at = lay();
    handFacts.push(
      isEventItem(item)
        ? {
            kind: item.kind,
            at,
            replaced,
            itemSource: item.prose,
            entry: { timeline: item.key.timeline, entryId: item.key.entryId },
          }
        : { kind: item.kind, at, replaced, itemSource: item.prose },
    );
  });
  if (Object.keys(flown).length > 0) {
    record.flown = {
      about:
        "Facts known as flown, from the mission's overlay: hand facts, each with its sources. Nothing here changes the plan above.",
      ...flown,
    };
  }
  record.about = `${String(record.about)} The hand facts of its overlay are laid over it, its event items by the flight model's generateEvents, before the generator's checks, and the rest by applyOverlay, and where what is said above differs, they hold: generated.handFacts lists each, where it is and what it replaced.`;
  record.generated = { ...(record.generated as Json), handFacts };

  // Through JSON, as a file would be: what is returned is what is read.
  const out = JSON.parse(
    JSON.stringify(ordered(record)),
  ) as OverlaidMissionRecord;
  try {
    const plan = readMissionPlan(out, { eventCatalog, sites });
    const display = readMissionDisplay(out, plan);
    return { refused: false, record: out, plan, display, reports: [] };
  } catch (error) {
    if (!(error instanceof MalformedTrajectoriesError)) throw error;
    return {
      refused: true,
      reports: [
        report(
          "overlay-refused-by-a-reader",
          `the record with the overlay's hand facts laid over it is refused by the library's readers: ${error.message}`,
        ),
      ],
    };
  }
}
