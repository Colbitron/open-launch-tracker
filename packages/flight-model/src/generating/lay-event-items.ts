// A mission overlay's event items, laid on its events while they are
// generated, before the checks that hold a mission back, so that what is
// checked is the repaired timeline (data/README.md, "Overlays"). A time reading gives its entry a time as
// the entries are read, so the entry is read like any other; a repair or
// removal is laid on the events as the generator gives them, keyed on what
// a generated record shows. `generateEvents` calls these; nothing else does.

import type { EventCatalog } from "../plan/event-catalog";
import type { DraftEvent, EventByHand, RemovedEvent } from "./generated-event";
import type {
  EventItem,
  JsonValue,
  MissionOverlay,
  RepairableEventField,
} from "./mission-overlay";
import { isEventItem, REPAIRABLE_EVENT_FIELDS } from "./mission-overlay";
import {
  entriesOf,
  itemPath,
  orphanedReport,
  quoted,
  sameJson,
} from "./overlay-reports";
import type { GenerationReport } from "./reports";
import { report } from "./reports";
import type { EntryTimelineName } from "./timelines";

/** An event item, with its place among the overlay's items. */
export interface PlacedItem<T extends EventItem = EventItem> {
  readonly item: T;
  readonly index: number;
}

export type TimeReading = Extract<EventItem, { readonly kind: "time-reading" }>;
type Repair = Extract<EventItem, { readonly kind: "event-repair" }>;
type Removal = Extract<EventItem, { readonly kind: "event-removal" }>;

/** An entry as reports name it, such as "postLaunchTimeline entry 7". */
export const entryName = (
  timeline: EntryTimelineName,
  entryId: number,
): string => `${timeline} entry ${String(entryId)}`;

/** The overlay's event items, in its order; none without an overlay. */
export function eventItemsOf(
  overlay: MissionOverlay | undefined,
): readonly PlacedItem[] {
  return (overlay?.items ?? []).flatMap((item, index) =>
    isEventItem(item) ? [{ item, index }] : [],
  );
}

/** The time readings, by the entry each is for. */
export function timeReadingsOf(
  items: readonly PlacedItem[],
): ReadonlyMap<string, PlacedItem<TimeReading>> {
  const readings = new Map<string, PlacedItem<TimeReading>>();
  for (const { item, index } of items) {
    if (item.kind === "time-reading") {
      readings.set(entryName(item.key.timeline, item.key.entryId), {
        item,
        index,
      });
    }
  }
  return readings;
}

/** A time reading's mark on the event it gave a time. */
export function timeReadingMark({
  item,
  index,
}: PlacedItem<TimeReading>): EventByHand {
  return {
    item: index,
    kind: "time-reading",
    replaced: { missionClockSeconds: null },
    itemSource: item.prose,
  };
}

/** The repairs and removals laid on the events, or why none could be. */
export type LaidRepairs =
  | {
      readonly laid: true;
      /** The events, repaired, without those removed, in their order. */
      readonly events: readonly DraftEvent[];
      /** Each repaired event's mark. */
      readonly marks: ReadonlyMap<DraftEvent, EventByHand>;
      readonly removed: readonly (DraftEvent &
        Pick<RemovedEvent, "removedByHand">)[];
    }
  | { readonly laid: false; readonly reports: readonly GenerationReport[] };

/** The event a repair or removal is keyed on, or why it does not fit. */
function resolve(
  { item, index }: PlacedItem<Repair | Removal>,
  events: readonly DraftEvent[],
): number | GenerationReport {
  const { key } = item;
  const entry = entryName(key.timeline, key.entryId);
  const fromEntry = events.flatMap((event, at) =>
    event.source.timeline === key.timeline &&
    event.source.entryId === key.entryId
      ? [{ event, at }]
      : [],
  );
  if (fromEntry.length === 0) {
    return orphanedReport(
      item,
      index,
      `no event of the generated record comes from ${entry}: SpaceX renumbered or removed it, or the generator now leaves it out`,
      "events",
    );
  }
  const { name } = key.generated;
  const named =
    name === undefined
      ? fromEntry
      : fromEntry.filter(({ event }) => event.name === name);
  if (named.length === 0) {
    return orphanedReport(
      item,
      index,
      `no event of the generated record from ${entry} is named ${quoted(name)}; the generator gives ${fromEntry.map(({ event }) => quoted(event.name)).join(", ")}`,
      "events",
    );
  }
  const [found, ...others] = named;
  if (found === undefined || others.length > 0) {
    return report(
      "overlay-item-ambiguous",
      `${itemPath(index)} (${item.kind}) is keyed on ${entry}, at which the generated record places ${String(named.length)} events (${named.map(({ event }) => quoted(event.name)).join(", ")}); give the event's generated "name" in its "replaces", to say which`,
      { entries: entriesOf(item) },
    );
  }
  const { source } = found.event;
  if (source.wording !== key.wording || source.spacexTime !== key.spacexTime) {
    return orphanedReport(
      item,
      index,
      `SpaceX now writes ${entry} as ${quoted(source.wording)} at ${quoted(source.spacexTime)}, not ${quoted(key.wording)} at ${quoted(key.spacexTime)}`,
      "events",
    );
  }
  for (const field of REPAIRABLE_EVENT_FIELDS) {
    const replaced = key.generated[field];
    if (replaced !== undefined && !sameJson(found.event[field], replaced)) {
      return orphanedReport(
        item,
        index,
        `the generated event from ${entry} now has "${field}" ${quoted(found.event[field])}, not ${quoted(replaced)}`,
        "events",
      );
    }
  }
  return found.at;
}

/**
 * Lays the overlay's repairs and removals on the events as the generator
 * gives them, after the deployment rule and before the checks. Every item
 * is matched to the events first, and every one that does not fit is
 * reported at once; then none is laid.
 */
export function layRepairs(
  events: readonly DraftEvent[],
  items: readonly PlacedItem[],
  eventCatalog: EventCatalog,
): LaidRepairs {
  const problems: GenerationReport[] = [];
  const repairs = new Map<number, PlacedItem<Repair>>();
  const removals = new Map<number, PlacedItem<Removal>>();
  for (const placed of items) {
    const { item } = placed;
    if (item.kind === "time-reading") continue;
    const found = resolve({ item, index: placed.index }, events);
    if (typeof found !== "number") {
      problems.push(found);
    } else if (item.kind === "event-repair") {
      repairs.set(found, { item, index: placed.index });
    } else {
      removals.set(found, { item, index: placed.index });
    }
  }

  const laid: DraftEvent[] = [];
  const marks = new Map<DraftEvent, EventByHand>();
  const removed: (DraftEvent & Pick<RemovedEvent, "removedByHand">)[] = [];
  events.forEach((event, at) => {
    const removal = removals.get(at);
    if (removal !== undefined) {
      removed.push({
        ...event,
        removedByHand: {
          item: removal.index,
          itemSource: removal.item.prose,
        },
      });
      return;
    }
    const repair = repairs.get(at);
    if (repair === undefined) {
      laid.push(event);
      return;
    }
    const { item, index } = repair;
    const name = item.event.name ?? event.name;
    const canonical =
      name === event.name ? event.canonical : eventCatalog.events.get(name);
    if (canonical === undefined) {
      problems.push(
        report(
          "event-not-in-the-catalog",
          `${itemPath(index)} (${item.kind}) names the event "${name}", and the event catalog passed has no such event`,
          { entries: entriesOf(item) },
        ),
      );
      return;
    }
    const fields = REPAIRABLE_EVENT_FIELDS.filter(
      (field) => item.event[field] !== undefined,
    );
    const replaced: Partial<Record<RepairableEventField, JsonValue>> = {};
    for (const field of fields) replaced[field] = event[field];
    const repaired: DraftEvent = { ...event, ...item.event, canonical };
    laid.push(repaired);
    marks.set(repaired, {
      item: index,
      kind: item.kind,
      replaced,
      itemSource: item.prose,
    });
  });
  if (problems.length > 0) return { laid: false, reports: problems };
  return { laid: true, events: laid, marks, removed };
}
