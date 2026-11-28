// What `generateEvents` and `applyOverlay` share when they match a
// mission's overlay items to what was generated: how two values are
// compared, how an item is named in a report, and the report of an item
// that no longer fits.

import type { OverlayItem } from "./mission-overlay";
import type { GenerationReport } from "./reports";
import { report } from "./reports";

type Json = Record<string, unknown>;

export const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether two JSON values are the same, whatever the order of their keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, index) => sameJson(entry, b[index]))
    );
  }
  if (isObject(a) || isObject(b)) {
    if (!isObject(a) || !isObject(b)) return false;
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
    );
  }
  return a === b;
}

/** A value as a report quotes it, cut short. */
export function quoted(value: unknown): string {
  const text = value === undefined ? "nothing" : JSON.stringify(value);
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

export const itemPath = (index: number): string =>
  `missionOverlay.items[${String(index)}]`;

/** The timeline entry an event item is keyed on, as a report names entries. */
export function entriesOf(item: OverlayItem): GenerationReport["entries"] {
  if (!("key" in item)) return [];
  const { timeline, entryId, wording, spacexTime } = item.key;
  return [{ timeline, entryId, wording, spacexTime }];
}

/**
 * An item that no longer fits what was generated, held for a person. One
 * reported as the events are generated (`events`) means none of the
 * overlay's event items was laid; one reported over the assembled record
 * (`record`), that none of its other items was.
 */
export function orphanedReport(
  item: OverlayItem,
  index: number,
  why: string,
  where: "events" | "record",
): GenerationReport {
  const notLaid =
    where === "events"
      ? "none of the overlay's event items was laid, so the mission is held, with its events as generated"
      : "none of the overlay's items was laid over the record, so the mission is held";
  return report(
    "overlay-orphaned",
    `${itemPath(index)} (${item.kind}) no longer fits the generated record: ${why}. As one item does not fit, ${notLaid}, and the item kept, for a person to look again: correct its "replaces", or remove it`,
    {
      entries: entriesOf(item),
      vehicleIds: "vehicleId" in item ? [item.vehicleId] : [],
    },
  );
}
