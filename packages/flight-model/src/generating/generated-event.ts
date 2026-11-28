import type { CanonicalEvent } from "../plan/event-catalog";
import type { MatchedBy } from "./event-wordings";
import type {
  JsonObject,
  JsonValue,
  RepairableEventField,
} from "./mission-overlay";
import type { TimelineEntryReference } from "./timelines";

/**
 * How a generated event was reached: its entry's description matched a
 * wording (exactly, normalized or by the deployment pattern), the
 * deployment rule placed it for the carrying vehicle at a deployment entry
 * (`deployment-rule`; see `deployments.ts`), or, for a liftoff no entry
 * gives, it was added at T-zero, which is liftoff by definition (`t-zero`),
 * or its entry of Launch Library 2's timeline, read only where SpaceX's
 * detail has no timeline, matched a type of
 * data/launch-library-2-timeline-types.json (`launch-library-2-type`).
 */
export type EventBasis =
  MatchedBy | "deployment-rule" | "t-zero" | "launch-library-2-type";

/**
 * An item of the mission's overlay laid on one event before the checks: a
 * repair, or a time reading for an entry whose time could not be read.
 */
export interface EventByHand {
  /** Its place among the overlay's items. */
  readonly item: number;
  readonly kind: "event-repair" | "time-reading";
  /**
   * Each field the item repairs, as the generator gave it, in the order of
   * `REPAIRABLE_EVENT_FIELDS`: for a time reading, `missionClockSeconds`
   * `null`, since SpaceX's time could not be read.
   */
  readonly replaced: Readonly<Partial<Record<RepairableEventField, JsonValue>>>;
  /** The item's source with the keys beside it, as written. */
  readonly itemSource: JsonObject;
}

/** One event of a generated mission. */
export interface GeneratedEvent {
  /** Its canonical name. */
  readonly name: string;
  readonly missionClockSeconds: number;
  /** The vehicles it concerns, in the order of the mission's vehicles. */
  readonly vehicleIds: readonly string[];
  /** The entry it came from, or, for one the deployment rule placed, the entry it was placed at. */
  readonly source: TimelineEntryReference;
  readonly basis: EventBasis;
  /** The overlay's item laid on it, where one was. */
  readonly byHand?: EventByHand;
}

/** An event an item of the overlay removed, as generated, with the item. */
export interface RemovedEvent extends GeneratedEvent {
  readonly removedByHand: {
    /** Its place among the overlay's items. */
    readonly item: number;
    /** The item's source with the keys beside it, as written. */
    readonly itemSource: JsonObject;
  };
}

/**
 * A timeline entry the event-name mapping makes an event of, as read, before
 * its vehicles are known. Its time is `undefined` where it could not be read.
 */
export interface EntryEvent {
  readonly name: string;
  readonly canonical: CanonicalEvent;
  /** The vehicle kinds its wording concerned where it was seen. */
  readonly wordingKinds: readonly string[];
  /** The entry's description, normalized. */
  readonly key: string;
  readonly source: TimelineEntryReference;
  readonly basis: EventBasis;
  /** Its place in the mission's listing, pre-launch timeline first. */
  readonly listedAt: number;
  readonly missionClockSeconds: number | undefined;
}

/** An event while it is generated, with what the checks need to know. */
export interface DraftEvent extends EntryEvent, GeneratedEvent {
  readonly missionClockSeconds: number;
}

/**
 * An entry the mapping makes an event of that was left out, and reported,
 * with the vehicles it would have concerned (none where the mission has no
 * vehicle of its kind). The checks of the whole mission still see it, so
 * that leaving an entry out never makes a fault look like none.
 */
export interface LeftOutEvent extends EntryEvent {
  readonly vehicleIds: readonly string[];
}

export function generatedEvent({
  name,
  missionClockSeconds,
  vehicleIds,
  source,
  basis,
}: DraftEvent): GeneratedEvent {
  return { name, missionClockSeconds, vehicleIds, source, basis };
}
