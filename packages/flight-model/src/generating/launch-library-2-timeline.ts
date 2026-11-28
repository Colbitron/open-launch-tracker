// Launch Library 2's timeline for a launch, as the source of a mission's
// events where SpaceX's mission detail has no timeline at all (data/README.md,
// "Events from Launch Library 2's timeline"), and the mapping of its entry types to canonical events,
// data/launch-library-2-timeline-types.json, read. Nothing here fetches.

import type { EventCatalog } from "../plan/event-catalog";
import { at, readDistinctNames, readName } from "../plan/read-data";
import { readText, readWholeNumber } from "../published-files/read";
import { fail, readArray, readObject } from "../trajectory-file/read-json";
import type { EntryEvent } from "./generated-event";
import type { GenerationReport } from "./reports";
import { report } from "./reports";
import type { TimelineEntryReference } from "./timelines";
import { LAUNCH_LIBRARY_2_TIMELINE } from "./timelines";

/** One entry type of Launch Library 2's timelines, and the event it is. */
export interface LaunchLibrary2TimelineType {
  readonly id: number;
  /** Its `abbrev`, exactly as the service writes it. */
  readonly abbrev: string;
  /** The canonical event an entry of the type is. */
  readonly event: string;
  /** The kinds of vehicle an entry of the type concerns, as a wording's do. */
  readonly vehicleKinds: readonly string[];
}

/** The mapping of Launch Library 2's timeline types, read. */
export interface LaunchLibrary2TimelineTypes {
  /**
   * The rockets, as SpaceX's mission list names them, whose launches the
   * mapping was evidenced on; a timeline is read for these alone.
   */
  readonly rockets: readonly string[];
  /** The types, by Launch Library 2's id for each. */
  readonly types: ReadonlyMap<number, LaunchLibrary2TimelineType>;
}

const ROOT = "timelineTypes";

/** The quotation an entry's evidence must give of its type's id and abbrev. */
function typeQuote(id: number, abbrev: string): string {
  return `"type":{"id":${String(id)},"abbrev":${JSON.stringify(abbrev)}`;
}

/**
 * Reads the mapping of Launch Library 2's timeline types
 * (`data/launch-library-2-timeline-types.json`, parsed), checked against
 * the event catalog (`readEventCatalog`). Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with paths starting `timelineTypes`: no rocket; an id that is not a whole
 * number or is listed twice; an event the catalog does not have; vehicle
 * kinds that are not distinct, are none, or include one the event does not
 * concern; an entry without its `reasoning`; or one without its
 * `evidence`, a `source` and a `quote` that must be exactly
 * `"type":{"id":<id>,"abbrev":<abbrev as JSON>`. Keys this reader does not
 * need are ignored.
 */
export function readLaunchLibrary2TimelineTypes(
  json: unknown,
  eventCatalog: EventCatalog,
): LaunchLibrary2TimelineTypes {
  const file = readObject(json, ROOT, ["rockets", "types"]);
  const rockets = readDistinctNames(file.rockets, `${ROOT}.rockets`);
  if (rockets.length === 0) fail(`${ROOT}.rockets`, "must name a rocket");
  const types = new Map<number, LaunchLibrary2TimelineType>();
  readArray(file.types, `${ROOT}.types`).forEach((value, index) => {
    const path = at(`${ROOT}.types`, index);
    const entry = readObject(value, path, [
      "id",
      "abbrev",
      "event",
      "vehicleKinds",
      "reasoning",
      "evidence",
    ]);
    const id = readWholeNumber(
      entry.id,
      `${path}.id`,
      0,
      Number.MAX_SAFE_INTEGER,
    );
    if (types.has(id)) fail(`${path}.id`, `${String(id)} is listed twice`);
    const abbrev = readName(entry.abbrev, `${path}.abbrev`);
    const event = readName(entry.event, `${path}.event`);
    const canonical = eventCatalog.events.get(event);
    if (canonical === undefined) {
      fail(`${path}.event`, `"${event}" is not a canonical event name`);
    }
    const vehicleKinds = readDistinctNames(
      entry.vehicleKinds,
      `${path}.vehicleKinds`,
    );
    if (vehicleKinds.length === 0) {
      fail(`${path}.vehicleKinds`, "must name a kind of vehicle");
    }
    vehicleKinds.forEach((kind, kindIndex) => {
      if (!canonical.vehicleKinds.includes(kind)) {
        fail(
          at(`${path}.vehicleKinds`, kindIndex),
          `"${event}" concerns only ${canonical.vehicleKinds.join(", ")}`,
        );
      }
    });
    // Prose for people, of any length; only that it is given is read.
    readText(entry.reasoning, `${path}.reasoning`, Number.MAX_SAFE_INTEGER);
    const evidencePath = `${path}.evidence`;
    const evidence = readObject(entry.evidence, evidencePath, [
      "source",
      "quote",
    ]);
    readText(
      evidence.source,
      `${evidencePath}.source`,
      Number.MAX_SAFE_INTEGER,
    );
    const quote = typeQuote(id, abbrev);
    if (evidence.quote !== quote) {
      fail(
        `${evidencePath}.quote`,
        `must quote the id and abbrev, as ${quote}`,
      );
    }
    types.set(id, { id, abbrev, event, vehicleKinds });
  });
  return { rockets, types };
}

/** One entry of a launch's timeline, its fields exactly as written. */
export interface LaunchLibrary2TimelineEntry {
  /** Its `type.id`. */
  readonly typeId: number;
  /** Its `type.abbrev`. */
  readonly abbrev: string;
  /** Its `relative_time`, such as `PT1M12S` or `-PT38M`. */
  readonly relativeTime: string;
}

/**
 * A launch's `id` and its `timeline`, from the launch as Launch Library 2
 * gives it (one of its launches list's `results`); its entries, in the
 * order listed, none where it has no timeline (`null`, absent or empty).
 * Or why they cannot be read.
 */
export function readLaunchLibrary2Timeline(launch: unknown):
  | {
      readonly launchId: string;
      readonly entries: readonly LaunchLibrary2TimelineEntry[];
    }
  | { readonly problem: string } {
  if (typeof launch !== "object" || launch === null) {
    return { problem: "the launch is not an object" };
  }
  const { id, timeline } = launch as Readonly<Record<string, unknown>>;
  if (typeof id !== "string" || id === "") {
    return { problem: "the launch has no id" };
  }
  if (timeline === null || timeline === undefined) {
    return { launchId: id, entries: [] };
  }
  if (!Array.isArray(timeline)) {
    return { problem: "its timeline is not a list" };
  }
  const entries: LaunchLibrary2TimelineEntry[] = [];
  for (const [index, value] of (timeline as readonly unknown[]).entries()) {
    const entry =
      typeof value === "object" && value !== null
        ? (value as Readonly<Record<string, unknown>>)
        : undefined;
    const type =
      typeof entry?.type === "object" && entry.type !== null
        ? (entry.type as Readonly<Record<string, unknown>>)
        : undefined;
    if (
      entry === undefined ||
      type === undefined ||
      typeof type.id !== "number" ||
      !Number.isInteger(type.id) ||
      typeof type.abbrev !== "string" ||
      typeof entry.relative_time !== "string"
    ) {
      return {
        problem: `its timeline's entry ${String(index)} has no type with a whole-number id and an abbrev, or no relative_time as text`,
      };
    }
    entries.push({
      typeId: type.id,
      abbrev: type.abbrev,
      relativeTime: entry.relative_time,
    });
  }
  return { launchId: id, entries };
}

/**
 * An ISO 8601 duration as Launch Library 2 writes `relative_time`, signed:
 * `P0D`, `PT1M12S`, `-PT38M`, `PT1H4M6S`, with days and a decimal second
 * allowed. No other form is read.
 */
const RELATIVE_TIME =
  /^(?<sign>-)?P(?:(?<d>\d+)D)?(?:T(?:(?<h>\d+)H)?(?:(?<m>\d+)M)?(?:(?<s>\d+(?:\.\d+)?)S)?)?$/;

/** A `relative_time` in mission-clock seconds, or `undefined` where it is not in that form. */
export function readRelativeTime(text: string): number | undefined {
  const groups = RELATIVE_TIME.exec(text)?.groups;
  if (groups === undefined) return undefined;
  const { sign, d, h, m, s } = groups;
  if (
    d === undefined &&
    h === undefined &&
    m === undefined &&
    s === undefined
  ) {
    return undefined;
  }
  // "PT" with nothing after it is not a duration.
  if (text.endsWith("T")) return undefined;
  const seconds =
    Number(d ?? 0) * 86_400 +
    Number(h ?? 0) * 3_600 +
    Number(m ?? 0) * 60 +
    Number(s ?? 0);
  return sign === undefined || seconds === 0 ? seconds : -seconds;
}

/** Where an entry of a launch's timeline is, as reports and records name it. */
export function launchLibrary2EntryReference(
  entry: LaunchLibrary2TimelineEntry,
  index: number,
): TimelineEntryReference {
  return {
    timeline: LAUNCH_LIBRARY_2_TIMELINE,
    entryId: index,
    wording: entry.abbrev,
    spacexTime: entry.relativeTime,
  };
}

/**
 * Reads each entry of a launch's timeline as an event, by its type, as
 * `readEntries` in generate-events.ts reads SpaceX's: a type the mapping
 * does not list, or lists under another abbrev, is reported, not guessed,
 * and left out (`unmapped-launch-library-2-type`), as an unmapped wording
 * is; a time not in the form `readRelativeTime` reads, and a carried event
 * before liftoff, are reported and left out, the entry still seen by the
 * checks of the whole mission.
 */
export function readLaunchLibrary2Entries(
  entries: readonly LaunchLibrary2TimelineEntry[],
  timelineTypes: LaunchLibrary2TimelineTypes,
  eventCatalog: EventCatalog,
  reports: GenerationReport[],
): {
  readonly read: readonly EntryEvent[];
  readonly leftOut: readonly EntryEvent[];
} {
  const read: EntryEvent[] = [];
  const leftOut: EntryEvent[] = [];
  let listedAt = 0;
  entries.forEach((entry, index) => {
    const source = launchLibrary2EntryReference(entry, index);
    const type = timelineTypes.types.get(entry.typeId);
    if (type?.abbrev !== entry.abbrev) {
      reports.push(
        report(
          "unmapped-launch-library-2-type",
          `Launch Library 2's timeline type ${String(entry.typeId)}, "${entry.abbrev}", is ${type === undefined ? "not in data/launch-library-2-timeline-types.json" : `listed in data/launch-library-2-timeline-types.json as "${type.abbrev}"`}`,
          { entries: [source] },
        ),
      );
      return;
    }
    const canonical = eventCatalog.events.get(type.event);
    if (canonical === undefined) {
      reports.push(
        report(
          "event-not-in-the-catalog",
          `data/launch-library-2-timeline-types.json reads the type as "${type.event}", and the event catalog passed has no such event`,
          { entries: [source] },
        ),
      );
      return;
    }
    const missionClockSeconds = readRelativeTime(entry.relativeTime);
    const event: EntryEvent = {
      name: canonical.name,
      canonical,
      wordingKinds: type.vehicleKinds,
      // A key of its own, apart from SpaceX's normalized wordings, so that
      // a type listed twice is a wording repeated and no neighbor check
      // for a SpaceX wording applies.
      key: `launch-library-2-type ${String(type.id)}`,
      source,
      basis: "launch-library-2-type",
      listedAt: listedAt++,
      missionClockSeconds,
    };
    if (missionClockSeconds === undefined) {
      reports.push(
        report(
          "time-not-in-a-listed-form",
          `Launch Library 2's relative_time ${JSON.stringify(entry.relativeTime)} is not an ISO 8601 duration such as PT1M12S or -PT38M`,
          { entries: [source] },
        ),
      );
      leftOut.push(event);
    } else if (canonical.carriedByTrajectory && missionClockSeconds < 0) {
      reports.push(
        report(
          "carried-event-before-liftoff",
          `"${canonical.name}" is carried by trajectories, which start at liftoff, but falls before it, at ${String(missionClockSeconds)} s`,
          { entries: [source] },
        ),
      );
      leftOut.push(event);
    } else {
      read.push(event);
    }
  });
  return { read, leftOut };
}
