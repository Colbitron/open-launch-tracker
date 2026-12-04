// A mission's overlay: the hand facts a person adds to, or corrects on, a
// generated mission record, kept in a file of their own so that the record
// can be generated again without losing them (data/README.md, "Overlays").
// This reads one; `applyOverlay` lays it over a generated record.

import { readMissionId } from "../published-files/read";
import {
  describeValue,
  fail,
  readArray,
  readObject,
  readOneOf,
  readString,
} from "../trajectory-file/read-json";
import {
  at,
  readDistinctNames,
  readMissionClockSeconds,
  readName,
} from "../plan/read-data";
import type { TimelineName } from "./timelines";
import { TIMELINE_NAMES } from "./timelines";

const ROOT = "missionOverlay";

/** A JSON value as an overlay gives it, to be written into a record as is. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** A JSON object as an overlay gives it. */
export type JsonObject = Readonly<Record<string, JsonValue>>;

/**
 * Where an item's fact comes from, in the data folder's form for a source: a
 * URL, a path to a file in `data/snapshots/`, or `"estimate"` with its
 * `reasoning`; beside it, the item's other keys of that form (`quote`,
 * `quotes`, `sourceField`, `note`, `notConfirmed`, …), kept as written.
 */
export interface ItemSource {
  readonly source: string;
  /** Every key of the item that is not one of its kind's own, as written. */
  readonly prose: JsonObject;
}

/** The fields of a generated event an event item may repair. */
export const REPAIRABLE_EVENT_FIELDS = [
  "name",
  "missionClockSeconds",
  "vehicleIds",
] as const;

export type RepairableEventField = (typeof REPAIRABLE_EVENT_FIELDS)[number];

/** The fields an event repair gives, each one the item repairs. */
export interface RepairedFields {
  readonly name?: string;
  readonly missionClockSeconds?: number;
  readonly vehicleIds?: readonly string[];
}

/**
 * The generated event an event item is keyed on: the timeline entry it came
 * from, its wording and time exactly as SpaceX wrote them, and, for each
 * field the item repairs (and any other it names, such as `name` to tell
 * apart two events placed at one entry), the value the generator gave it:
 * for a time reading, `missionClockSeconds` `null`, since the generator
 * could read none.
 */
export interface EventKey {
  readonly timeline: TimelineName;
  readonly entryId: number;
  readonly wording: string;
  readonly spacexTime: string;
  readonly generated: Partial<
    Readonly<Record<RepairableEventField, JsonValue>>
  >;
}

/**
 * One hand fact. `replaces` is what the generated record holds where the
 * fact goes, as the item's author saw it, `null` where it holds nothing;
 * the item applies only while the record still holds exactly that.
 */
export type OverlayItem = ItemSource &
  (
    | {
        readonly kind: "mission-name";
        readonly title: string;
        readonly replaces: JsonValue;
      }
    | {
        readonly kind: "t-zero";
        readonly tZero: JsonObject;
        readonly replaces: JsonValue;
      }
    | {
        readonly kind: "launch-direction";
        readonly launchDirection: JsonObject;
        readonly replaces: JsonValue;
      }
    | {
        readonly kind: "target-orbit";
        readonly targetOrbit: JsonObject;
        readonly replaces: JsonValue;
      }
    | {
        readonly kind: "vehicle-profile";
        readonly vehicleProfileId: string;
        readonly replaces: JsonValue;
      }
    | {
        readonly kind: "planned-end-point";
        readonly vehicleId: string;
        readonly plannedEndPoint: JsonObject;
        readonly replaces: JsonValue;
      }
    | {
        readonly kind: "hand-correction";
        readonly vehicleId: string;
        readonly handCorrection: JsonObject;
        readonly replaces: JsonValue;
      }
    | {
        readonly kind: "outcome";
        readonly vehicleId: string;
        readonly outcome: JsonObject;
        readonly replaces: JsonValue;
      }
    | {
        readonly kind: "event-repair";
        readonly key: EventKey;
        /** The repaired fields, each also named in `key.generated`. */
        readonly event: RepairedFields;
      }
    | {
        readonly kind: "event-removal";
        readonly key: EventKey;
      }
    | {
        readonly kind: "time-reading";
        readonly key: EventKey;
        /** The entry's time on the mission clock, read by hand. */
        readonly missionClockSeconds: number;
      }
  );

export type OverlayItemKind = OverlayItem["kind"];

export const OVERLAY_ITEM_KINDS: readonly OverlayItemKind[] = [
  "mission-name",
  "t-zero",
  "launch-direction",
  "target-orbit",
  "vehicle-profile",
  "planned-end-point",
  "hand-correction",
  "outcome",
  "event-repair",
  "event-removal",
  "time-reading",
];

/**
 * The items `generateEvents` lays on a mission's events, before its checks;
 * `applyOverlay` lays the others over the assembled record.
 */
export type EventItem = Extract<
  OverlayItem,
  { readonly kind: "event-repair" | "event-removal" | "time-reading" }
>;

export function isEventItem(item: OverlayItem): item is EventItem {
  return (
    item.kind === "event-repair" ||
    item.kind === "event-removal" ||
    item.kind === "time-reading"
  );
}

/** One mission's overlay, read. */
export interface MissionOverlay {
  /** The mission it is for: its record's `mission.spacexLink`. */
  readonly missionId: string;
  /** In the order written, which is the order they are applied and listed. */
  readonly items: readonly OverlayItem[];
}

/** Each kind's own keys, besides `kind`, `replaces` and the source's prose. */
const OWN_KEYS: Readonly<Record<OverlayItemKind, readonly string[]>> = {
  "mission-name": ["title"],
  "t-zero": ["tZero"],
  "launch-direction": ["launchDirection"],
  "target-orbit": ["targetOrbit"],
  "vehicle-profile": ["vehicleProfileId"],
  "planned-end-point": ["vehicleId", "plannedEndPoint"],
  "hand-correction": ["handCorrection"],
  outcome: ["outcome"],
  "event-repair": ["timeline", "entryId", "event"],
  "event-removal": ["timeline", "entryId"],
  "time-reading": ["timeline", "entryId", "event"],
};

/** Every kind's own keys, so that one on an item of another kind is refused. */
const ALL_OWN_KEYS: readonly string[] = [
  ...new Set(Object.values(OWN_KEYS).flat()),
];

/**
 * Where `applyOverlay` writes an item's source beside its fact, inside a
 * fact given as an object, so the object may not hold it already.
 */
export const BY_HAND_KEY = "byHand";

/**
 * Refuses a key not in `allowed`: it would be ignored, though its author
 * would believe it used, as `event.wording` on a repair would leave the
 * record's wording as generated.
 */
function refuseOtherKeys(
  value: unknown,
  path: string,
  allowed: readonly string[],
): void {
  for (const key of Object.keys(value as object)) {
    if (!allowed.includes(key)) {
      fail(
        `${path}.${key}`,
        `is not read here, so it would be ignored; the keys here are ${allowed.map((one) => `"${one}"`).join(", ")}`,
      );
    }
  }
}

const URL_SOURCE = /^https?:\/\/[^\s]+$/;
const SNAPSHOT_SOURCE = /^data\/snapshots\/[^\s]+$/;

/** Any JSON value, checked to be one, so that it can be written as given. */
function readJson(value: unknown, path: string): JsonValue {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail(path, "must be a finite number");
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry: unknown, index) =>
      readJson(entry, at(path, index)),
    );
  }
  if (typeof value === "object") {
    const copy = Object.create(null) as Record<string, JsonValue>;
    for (const [key, entry] of Object.entries(value)) {
      copy[key] = readJson(entry, `${path}.${key}`);
    }
    return copy;
  }
  return fail(path, `expected a JSON value, got ${describeValue(value)}`);
}

/** A fact given as an object, written into the record as it stands. */
function readJsonObject(value: unknown, path: string): JsonObject {
  readObject(value, path, []);
  if (Object.hasOwn(value as object, BY_HAND_KEY)) {
    fail(
      `${path}.${BY_HAND_KEY}`,
      "is where the item's own source is written beside the fact, so the fact may not give it; put the item's source on the item",
    );
  }
  return readJson(value, path) as JsonObject;
}

/** An object that must give its own `source`, as the record's form asks. */
function readSourcedObject(value: unknown, path: string): JsonObject {
  const json = readJsonObject(value, path);
  readSource(json, path);
  return json;
}

/** A source in the data folder's form, at `<path>.source`. */
function readSource(
  json: Readonly<Record<string, unknown>>,
  path: string,
): string {
  if (!Object.hasOwn(json, "source")) fail(path, 'is missing "source"');
  const source = readName(json.source, `${path}.source`);
  if (source === "estimate") {
    if (!Object.hasOwn(json, "reasoning")) {
      fail(path, 'is an "estimate", which needs its "reasoning"');
    }
    readName(json.reasoning, `${path}.reasoning`);
    return source;
  }
  if (!URL_SOURCE.test(source) && !SNAPSHOT_SOURCE.test(source)) {
    fail(
      `${path}.source`,
      `must be a URL, a path to a file in data/snapshots/, or "estimate" with its reasoning, got ${describeValue(source)}`,
    );
  }
  return source;
}

function readEntryId(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    fail(path, `expected a whole number, got ${describeValue(value)}`);
  }
  return value;
}

function readEventKey(
  json: Readonly<Record<string, unknown>>,
  path: string,
  repaired: readonly string[],
): EventKey {
  const timeline = readOneOf(json.timeline, `${path}.timeline`, TIMELINE_NAMES);
  const entryId = readEntryId(json.entryId, `${path}.entryId`);
  const replacesPath = `${path}.replaces`;
  const replacesKeys = ["wording", "spacexTime", ...REPAIRABLE_EVENT_FIELDS];
  const replaces = readObject(
    json.replaces,
    replacesPath,
    ["wording", "spacexTime"],
    REPAIRABLE_EVENT_FIELDS,
  );
  refuseOtherKeys(json.replaces, replacesPath, replacesKeys);
  const generated: Partial<Record<RepairableEventField, JsonValue>> = {};
  for (const field of REPAIRABLE_EVENT_FIELDS) {
    if (Object.hasOwn(replaces, field)) {
      generated[field] = readJson(replaces[field], `${replacesPath}.${field}`);
    }
  }
  for (const field of repaired) {
    if (!Object.hasOwn(generated, field)) {
      fail(
        replacesPath,
        `must give "${field}" as the generated event has it, since the item repairs it, so that the item says what it replaces`,
      );
    }
  }
  return {
    timeline,
    entryId,
    wording: readString(replaces.wording, `${replacesPath}.wording`),
    spacexTime: readString(replaces.spacexTime, `${replacesPath}.spacexTime`),
    generated,
  };
}

function readItem(value: unknown, path: string): OverlayItem {
  const kind = readOneOf(
    readObject(value, path, ["kind"]).kind,
    `${path}.kind`,
    OVERLAY_ITEM_KINDS,
  );
  const own = OWN_KEYS[kind];
  const isEvent =
    kind === "event-repair" ||
    kind === "event-removal" ||
    kind === "time-reading";
  // Another kind's key, such as "event" on a removal, would be kept as
  // prose and its fact never applied.
  for (const key of ALL_OWN_KEYS) {
    if (!own.includes(key) && Object.hasOwn(value as object, key)) {
      fail(
        `${path}.${key}`,
        `is a key of another kind of item, not of a "${kind}", so it would be ignored`,
      );
    }
  }
  // The record writes what the generated record held as `replaced`,
  // beside the item's source, so an item's own `replaced` would overwrite it.
  if (Object.hasOwn(value as object, "replaced")) {
    fail(
      `${path}.replaced`,
      'is where the record says what the generated record held, beside the item\'s source, so an item may not give it; say what the item replaces in "replaces"',
    );
  }
  const json = readObject(value, path, ["kind", "replaces", "source", ...own]);
  const source = readSource(value as Readonly<Record<string, unknown>>, path);
  const prose = Object.create(null) as Record<string, JsonValue>;
  for (const [key, entry] of Object.entries(value as object)) {
    if (key === "kind" || key === "replaces" || own.includes(key)) continue;
    prose[key] = readJson(entry, `${path}.${key}`);
  }
  const base = { source, prose };
  const replaces = isEvent ? null : readJson(json.replaces, `${path}.replaces`);
  switch (kind) {
    case "mission-name":
      return {
        ...base,
        kind,
        title: readName(json.title, `${path}.title`),
        replaces,
      };
    case "t-zero":
      return {
        ...base,
        kind,
        tZero: readSourcedObject(json.tZero, `${path}.tZero`),
        replaces,
      };
    case "launch-direction":
      return {
        ...base,
        kind,
        launchDirection: readSourcedObject(
          json.launchDirection,
          `${path}.launchDirection`,
        ),
        replaces,
      };
    case "target-orbit":
      return {
        ...base,
        kind,
        targetOrbit: readSourcedObject(json.targetOrbit, `${path}.targetOrbit`),
        replaces,
      };
    case "vehicle-profile":
      return {
        ...base,
        kind,
        vehicleProfileId: readName(
          json.vehicleProfileId,
          `${path}.vehicleProfileId`,
        ),
        replaces,
      };
    case "planned-end-point":
      return {
        ...base,
        kind,
        vehicleId: readName(json.vehicleId, `${path}.vehicleId`),
        plannedEndPoint: readJsonObject(
          json.plannedEndPoint,
          `${path}.plannedEndPoint`,
        ),
        replaces,
      };
    case "hand-correction": {
      const handCorrection = readJsonObject(
        json.handCorrection,
        `${path}.handCorrection`,
      );
      return {
        ...base,
        kind,
        vehicleId: readName(
          readObject(handCorrection, `${path}.handCorrection`, ["vehicleId"])
            .vehicleId,
          `${path}.handCorrection.vehicleId`,
        ),
        handCorrection,
        replaces,
      };
    }
    case "outcome": {
      const outcome = readJsonObject(json.outcome, `${path}.outcome`);
      return {
        ...base,
        kind,
        vehicleId: readName(
          readObject(outcome, `${path}.outcome`, ["vehicleId"]).vehicleId,
          `${path}.outcome.vehicleId`,
        ),
        outcome,
        replaces,
      };
    }
    case "event-repair": {
      const eventPath = `${path}.event`;
      const event = readObject(
        json.event,
        eventPath,
        [],
        REPAIRABLE_EVENT_FIELDS,
      );
      refuseOtherKeys(json.event, eventPath, REPAIRABLE_EVENT_FIELDS);
      const repaired = REPAIRABLE_EVENT_FIELDS.filter((field) =>
        Object.hasOwn(event, field),
      );
      if (repaired.length === 0) {
        fail(
          eventPath,
          `must repair at least one of ${REPAIRABLE_EVENT_FIELDS.map((field) => `"${field}"`).join(", ")}; to take an event away, use an "event-removal"`,
        );
      }
      const fieldPath = (field: string) => `${eventPath}.${field}`;
      const fields: RepairedFields = {
        ...(Object.hasOwn(event, "name")
          ? { name: readName(event.name, fieldPath("name")) }
          : {}),
        ...(Object.hasOwn(event, "missionClockSeconds")
          ? {
              missionClockSeconds: readMissionClockSeconds(
                event.missionClockSeconds,
                fieldPath("missionClockSeconds"),
              ),
            }
          : {}),
        ...(Object.hasOwn(event, "vehicleIds")
          ? {
              vehicleIds: readDistinctNames(
                event.vehicleIds,
                fieldPath("vehicleIds"),
              ),
            }
          : {}),
      };
      return {
        ...base,
        kind,
        key: readEventKey(json, path, repaired),
        event: fields,
      };
    }
    case "event-removal":
      return { ...base, kind, key: readEventKey(json, path, []) };
    case "time-reading":
      return { ...base, kind, ...readTimeReading(json, path) };
  }
}

/**
 * A time reading's key and time: the entry, its wording and time exactly
 * as SpaceX wrote them, and `missionClockSeconds` `null`, as the generator
 * has it, beside the time read by hand. It reads the time and nothing
 * else: the event's name and vehicles are the generator's, from the
 * entry's wording, as for any entry.
 */
function readTimeReading(
  json: Readonly<Record<string, unknown>>,
  path: string,
): { readonly key: EventKey; readonly missionClockSeconds: number } {
  const replacesPath = `${path}.replaces`;
  const keys = ["wording", "spacexTime", "missionClockSeconds"];
  const replaces = readObject(json.replaces, replacesPath, keys);
  refuseOtherKeys(json.replaces, replacesPath, keys);
  if (replaces.missionClockSeconds !== null) {
    fail(
      `${replacesPath}.missionClockSeconds`,
      `must be null, as the generator has it: a time reading is for an entry whose time could not be read; to change a time that was read, use an "event-repair"`,
    );
  }
  const eventPath = `${path}.event`;
  const event = readObject(json.event, eventPath, ["missionClockSeconds"]);
  refuseOtherKeys(json.event, eventPath, ["missionClockSeconds"]);
  return {
    key: {
      timeline: readOneOf(json.timeline, `${path}.timeline`, TIMELINE_NAMES),
      entryId: readEntryId(json.entryId, `${path}.entryId`),
      wording: readString(replaces.wording, `${replacesPath}.wording`),
      spacexTime: readString(replaces.spacexTime, `${replacesPath}.spacexTime`),
      generated: { missionClockSeconds: null },
    },
    missionClockSeconds: readMissionClockSeconds(
      event.missionClockSeconds,
      `${eventPath}.missionClockSeconds`,
    ),
  };
}

/**
 * Where an item's fact goes, as a string, so that two items for one place
 * can be found. An event item keyed on an entry without the generated
 * `name` takes every event placed at that entry, so it is placed at the
 * entry alone.
 */
function placeOf(item: OverlayItem): {
  readonly place: string;
  readonly entry?: string;
} {
  switch (item.kind) {
    case "planned-end-point":
    case "hand-correction":
    case "outcome":
      return { place: `${item.kind} of "${item.vehicleId}"` };
    case "event-repair":
    case "event-removal":
    case "time-reading": {
      const entry = `${item.key.timeline} entry ${String(item.key.entryId)}`;
      const { name } = item.key.generated;
      return {
        place:
          name === undefined
            ? entry
            : `${entry}, event ${JSON.stringify(name)}`,
        entry,
      };
    }
    default:
      return { place: item.kind };
  }
}

/**
 * Reads a mission's overlay (`data/overlays/<mission id>.json`, parsed),
 * as data/README.md describes it ("Overlays"). Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with paths starting `missionOverlay`: a `missionId` that is not a
 * mission id; no items; an item of another kind, without `replaces`, or
 * without a source in the data folder's form (a URL, a path in
 * `data/snapshots/`, or `"estimate"` with its `reasoning`); a T-zero,
 * launch direction or target orbit that gives no `source` of its own, as
 * the record's form asks of an object holding numbers; a hand correction
 * or outcome that names no `vehicleId`; an event item whose `replaces`
 * does not give the entry's `wording` and `spacexTime`, or does not give
 * the generated value of a field it repairs; a repair that repairs
 * nothing or a field other than `name`, `missionClockSeconds` and
 * `vehicleIds`, or gives a name that is not text, a time out of the
 * model's limits, or vehicles not distinct; a time reading whose
 * `replaces` does not give `missionClockSeconds` `null`, or whose `event`
 * gives anything but `missionClockSeconds`; a key the reader would ignore at the overlay's root, in
 * an event item's `event` or `replaces`, or of another kind of item, such
 * as `event` on a removal; a fact given as an object that holds `byHand`,
 * where the item's source is written; an item key `replaced`, where the
 * record says what the generated record held; and two items for one place (one name, T-zero, launch
 * direction, target orbit or profile; one planned end point, hand
 * correction or outcome a vehicle; one item an event, a time reading
 * taking its whole entry).
 *
 * It reads where each fact goes and what it replaces, not whether the fact
 * is right: `generateEvents` checks the events it lays the event items on,
 * and `applyOverlay` reads the record it makes with the record's readers,
 * which judge the rest.
 */
export function readMissionOverlay(json: unknown): MissionOverlay {
  const root = readObject(json, ROOT, ["missionId", "items"], ["about"]);
  refuseOtherKeys(json, ROOT, ["missionId", "items", "about"]);
  const missionId = readMissionId(root.missionId, `${ROOT}.missionId`);
  const itemsPath = `${ROOT}.items`;
  const list = readArray(root.items, itemsPath);
  if (list.length === 0) {
    fail(itemsPath, "has no items; an overlay with none is deleted instead");
  }
  const items = list.map((item, index) => readItem(item, at(itemsPath, index)));
  const places = new Map<string, number>();
  const entries = new Map<string, number>();
  items.forEach((item, index) => {
    const { place, entry } = placeOf(item);
    const earlier =
      places.get(place) ??
      (entry === undefined
        ? undefined
        : place === entry
          ? entries.get(entry)
          : places.get(entry));
    if (earlier !== undefined) {
      fail(
        at(itemsPath, index),
        `is a second item for the ${place} (${at(itemsPath, earlier)} is the first); give each place one item`,
      );
    }
    places.set(place, index);
    if (entry !== undefined && !entries.has(entry)) entries.set(entry, index);
  });
  return { missionId, items };
}
