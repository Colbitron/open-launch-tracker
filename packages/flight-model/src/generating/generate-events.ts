import type { EventCatalog } from "../plan/event-catalog";
import { deploymentRule } from "./deployments";
import type { EventWordings } from "./event-wordings";
import { matchDescription, normalizeDescription } from "./event-wordings";
import type {
  DraftEvent,
  EntryEvent,
  EventByHand,
  GeneratedEvent,
  LeftOutEvent,
  RemovedEvent,
} from "./generated-event";
import { generatedEvent } from "./generated-event";
import type { LaunchLibrary2TimelineTypes } from "./launch-library-2-timeline";
import {
  readLaunchLibrary2Entries,
  readLaunchLibrary2Timeline,
} from "./launch-library-2-timeline";
import type { PlacedItem, TimeReading } from "./lay-event-items";
import {
  entryName,
  eventItemsOf,
  layRepairs,
  timeReadingMark,
  timeReadingsOf,
} from "./lay-event-items";
import { missionChecks } from "./mission-checks";
import type { MissionOverlay } from "./mission-overlay";
import { failedNeighborChecks } from "./neighbor-checks";
import { orphanedReport, quoted } from "./overlay-reports";
import type { GenerationReport } from "./reports";
import { report } from "./reports";
import { readSpaceXTime } from "./spacex-time";
import type { SpaceXTimelines, TimelineEntryReference } from "./timelines";
import { entryReference, TIMELINE_NAMES } from "./timelines";
import type { GeneratedVehicle } from "./vehicles";
import { falconHeavyBoosters, ROCKET_KINDS, rocketVehicles } from "./vehicles";

/** What a mission's events are generated from, besides the event-name mapping. */
export interface EventsSource {
  /** The rocket's name as SpaceX's mission list gives it (`vehicle`), such as "Falcon 9". */
  readonly rocket: string;
  readonly timelines: SpaceXTimelines;
  /**
   * Whether the caller will supply the mission's T-zero. Where it will and
   * no entry of the timelines is a liftoff, a liftoff is added at T-zero,
   * which is liftoff by definition (`liftoffAtTZero`).
   */
  readonly hasTZero?: boolean;
  /**
   * The mission's Launch Library 2 launch, as the service gives it (one of
   * its launches list's `results`), where the caller has it. Its
   * `timeline` is the source of the events only where both of SpaceX's
   * timelines are absent or empty, and only for a rocket
   * data/launch-library-2-timeline-types.json covers (`rockets`).
   * Otherwise it is not read.
   */
  readonly launchLibrary2Launch?: unknown;
}

/**
 * The wording of a liftoff added at T-zero, published as an event's
 * wording is, which says that it is the project's and not SpaceX's.
 */
export const LIFTOFF_AT_T_ZERO_WORDING =
  "Liftoff at T-zero, added by Open Launch Tracker: SpaceX's timeline for this mission lists no liftoff";

/** A liftoff added at T-zero, where SpaceX's timelines list none. */
export interface LiftoffAtTZero {
  readonly name: "liftoff";
  readonly missionClockSeconds: 0;
  /** The rocket's own vehicles, whose trajectories start at liftoff. */
  readonly vehicleIds: readonly string[];
  readonly wording: typeof LIFTOFF_AT_T_ZERO_WORDING;
}

/** The event-name mapping, read: `readEventCatalog` and `readEventWordings`. */
export interface EventNames {
  readonly eventCatalog: EventCatalog;
  readonly wordings: EventWordings;
  /**
   * `readLaunchLibrary2TimelineTypes`; needed only with a Launch Library 2
   * launch (`EventsSource.launchLibrary2Launch`).
   */
  readonly launchLibrary2TimelineTypes?: LaunchLibrary2TimelineTypes;
}

/**
 * Where a mission's event times come from, as the record's marker says
 * (`generated.eventTimes`): SpaceX's published timelines, or Launch Library
 * 2's timeline for the launch, where SpaceX's detail has none.
 */
export type GeneratedEventTimes = "published" | "launch-library-2";

/** An entry deliberately not made an event: its wording is marked ignored. */
export interface IgnoredEntry extends TimelineEntryReference {
  readonly reason: string;
}

/**
 * A mission's vehicles and events, generated from SpaceX's timelines, with
 * what was left out and why. `refused` is true when any report holds the
 * mission back for the maintainer; the events are still given, for the
 * maintainer to look at.
 */
export interface GeneratedEvents {
  readonly eventTimes: GeneratedEventTimes;
  /** The Launch Library 2 launch whose timeline gave the events, where one did. */
  readonly launchLibrary2LaunchId?: string;
  readonly vehicles: readonly GeneratedVehicle[];
  /**
   * In the order listed, pre-launch timeline first, with the overlay's
   * event items laid on them, each event an item repaired or gave a time
   * marked `byHand`.
   */
  readonly events: readonly GeneratedEvent[];
  /** The events the overlay's removals took away, as generated; none without one. */
  readonly removedByHand: readonly RemovedEvent[];
  /**
   * The liftoff added at T-zero, where the caller will supply one and no
   * entry is a liftoff; not in `events`, which come from entries. It goes
   * after the pre-launch timeline's events, at the T-zero's source.
   */
  readonly liftoffAtTZero?: LiftoffAtTZero;
  readonly ignored: readonly IgnoredEntry[];
  readonly reports: readonly GenerationReport[];
  readonly refused: boolean;
}

/**
 * Reads each entry's description and time; reports what cannot be read.
 * An entry the overlay gives a time reading has that time where SpaceX's
 * cannot be read; a reading that does not fit its entry is reported in
 * `problems`.
 */
function readEntries(
  timelines: SpaceXTimelines,
  { eventCatalog, wordings }: EventNames,
  reports: GenerationReport[],
  ignored: IgnoredEntry[],
  readings: ReadonlyMap<string, PlacedItem<TimeReading>>,
  problems: GenerationReport[],
): {
  readonly read: readonly EntryEvent[];
  /** Entries the mapping makes events of, left out as they were read. */
  readonly leftOut: readonly EntryEvent[];
  /** The time readings whose time was read for their entry, by entry. */
  readonly readByHand: ReadonlyMap<string, PlacedItem<TimeReading>>;
} {
  const read: EntryEvent[] = [];
  const leftOut: EntryEvent[] = [];
  const seen = new Set<string>();
  const readByHand = new Map<string, PlacedItem<TimeReading>>();
  let listedAt = 0;
  for (const timeline of TIMELINE_NAMES) {
    const entries = timelines[timeline];
    if (entries === null) {
      reports.push(
        report("timeline-missing", `the mission detail has no ${timeline}`),
      );
      continue;
    }
    for (const entry of entries) {
      const source = entryReference(timeline, entry);
      const name = entryName(timeline, entry.id);
      let reading = readings.get(name);
      if (reading !== undefined) {
        seen.add(name);
        const { wording, spacexTime } = reading.item.key;
        if (entry.description !== wording || entry.time !== spacexTime) {
          problems.push(
            orphanedReport(
              reading.item,
              reading.index,
              `SpaceX now writes ${name} as ${quoted(entry.description)} at ${quoted(entry.time)}, not ${quoted(wording)} at ${quoted(spacexTime)}`,
              "events",
            ),
          );
          reading = undefined;
        }
      }
      // A reading for an entry that is made no event fits nothing.
      const notAnEvent = (why: string): void => {
        if (reading === undefined) return;
        problems.push(
          orphanedReport(
            reading.item,
            reading.index,
            `the generator makes no event of ${name}: ${why}`,
            "events",
          ),
        );
      };
      const match = matchDescription(wordings, entry.description);
      if (match === undefined || match.kind === "awaiting-ruling") {
        notAnEvent("its wording is not in the event-name mapping");
        reports.push(
          report(
            "unmapped-wording",
            match === undefined
              ? "the wording is not in the event-name mapping"
              : `the wording awaits the maintainer's ruling: ${match.reason}`,
            { entries: [source] },
          ),
        );
        continue;
      }
      if (match.kind === "ignored") {
        notAnEvent("its wording is marked ignored");
        ignored.push({ ...source, reason: match.reason });
        continue;
      }
      if (match.matchedBy === "pattern") {
        reports.push(
          report(
            "matched-by-pattern",
            `the wording is not in the event-name mapping, and is read as "${match.event.name}" by its form, "<payload> deploys, manifested by <who>"; add it to the mapping`,
            { entries: [source] },
          ),
        );
      }
      const canonical = eventCatalog.events.get(match.event.name);
      if (canonical === undefined) {
        notAnEvent("its event is not in the event catalog passed");
        reports.push(
          report(
            "event-not-in-the-catalog",
            `the event-name mapping reads the wording as "${match.event.name}", and the event catalog passed has no such event`,
            { entries: [source] },
          ),
        );
        continue;
      }
      let time = readSpaceXTime(entry.time, timeline);
      if (reading !== undefined) {
        if ("problem" in time) {
          time = { missionClockSeconds: reading.item.missionClockSeconds };
          readByHand.set(name, reading);
        } else {
          problems.push(
            orphanedReport(
              reading.item,
              reading.index,
              `SpaceX's time for ${name}, ${quoted(entry.time)}, is now read, as ${String(time.missionClockSeconds)} s; a time reading is only for a time that cannot be read`,
              "events",
            ),
          );
        }
      }
      const missionClockSeconds =
        "problem" in time ? undefined : time.missionClockSeconds;
      const event: EntryEvent = {
        name: canonical.name,
        canonical,
        wordingKinds: match.vehicleKinds,
        key: normalizeDescription(entry.description),
        source,
        basis: match.matchedBy,
        listedAt: listedAt++,
        missionClockSeconds,
      };
      if ("problem" in time) {
        reports.push(
          report("time-not-in-a-listed-form", time.problem, {
            entries: [source],
          }),
        );
        leftOut.push(event);
      } else if (
        canonical.carriedByTrajectory &&
        time.missionClockSeconds < 0
      ) {
        reports.push(
          report(
            "carried-event-before-liftoff",
            `"${canonical.name}" is carried by trajectories, which start at liftoff, but falls before it, at ${String(time.missionClockSeconds)} s`,
            { entries: [source] },
          ),
        );
        leftOut.push(event);
      } else {
        read.push(event);
      }
    }
  }
  for (const [name, { item, index }] of readings) {
    if (!seen.has(name)) {
      problems.push(
        orphanedReport(
          item,
          index,
          `SpaceX's timelines have no ${name}: SpaceX renumbered or removed it`,
          "events",
        ),
      );
    }
  }
  return { read, leftOut, readByHand };
}

/**
 * The vehicles an event concerns: every vehicle of a kind its wording
 * concerned, except where the deployment rule decides which payload a
 * deployment concerns, and that on Falcon Heavy an event of the booster kind
 * concerns the boosters `falconHeavyBoosters` gives.
 */
function vehiclesConcerned(
  event: EntryEvent,
  rocket: string,
  vehicles: readonly GeneratedVehicle[],
  concernsPayload: (
    event: EntryEvent,
    vehicle: GeneratedVehicle,
  ) => boolean | undefined,
): readonly string[] {
  return vehicles
    .filter((vehicle) => {
      if (!event.wordingKinds.includes(vehicle.kind)) return false;
      const byRule = concernsPayload(event, vehicle);
      if (byRule !== undefined) return byRule;
      if (vehicle.kind === "booster" && rocket === "Falcon Heavy") {
        return falconHeavyBoosters(event.source.wording, event.name).includes(
          vehicle.id,
        );
      }
      return true;
    })
    .map(({ id }) => id);
}

/**
 * Generates a mission's vehicles and events from SpaceX's two timelines for
 * it, as the README of this package describes ("Generating a mission's
 * events"). It never throws for anything in the timelines: what it cannot
 * read or attach is left out and reported, and what it holds the mission
 * back for is reported as refused. Nothing is repaired by the generator.
 *
 * Given the mission's overlay, it lays the overlay's event items on the
 * events before the checks that hold a mission back, so that the checks
 * judge the repaired timeline: a time reading as the entries are read, a
 * repair or removal once the deployment rule has attached the events. An
 * item that does not fit is reported, and then none is laid: the mission
 * is held, with the reports of its events generated without them. Its
 * other items are `applyOverlay`'s. Without an overlay, or with one that
 * has no event items, it is as if none were given.
 */
export function generateEvents(
  source: EventsSource,
  eventNames: EventNames,
  overlay?: MissionOverlay,
): GeneratedEvents {
  const items = eventItemsOf(overlay);
  if (items.length === 0) return generate(source, eventNames, []).generated;
  const laid = generate(source, eventNames, items);
  if (laid.problems.length === 0) return laid.generated;
  const plain = generate(source, eventNames, []).generated;
  return {
    ...plain,
    reports: [...plain.reports, ...laid.problems],
    refused: true,
  };
}

/**
 * The entries of the Launch Library 2 launch's timeline, where they are the
 * source of the events: SpaceX's timelines are both absent or empty, a
 * launch is given, its rocket is one the mapping covers, and its timeline
 * has entries. Otherwise `undefined`, with a note where a launch was given
 * and its timeline is not used for another reason than SpaceX's.
 */
function launchLibrary2Source(
  { rocket, timelines, launchLibrary2Launch }: EventsSource,
  { eventCatalog, launchLibrary2TimelineTypes: types }: EventNames,
  reports: GenerationReport[],
):
  | {
      readonly launchId: string;
      readonly read: readonly EntryEvent[];
      readonly leftOut: readonly EntryEvent[];
    }
  | undefined {
  const spacexHasNone = TIMELINE_NAMES.every(
    (timeline) => (timelines[timeline]?.length ?? 0) === 0,
  );
  if (!spacexHasNone || launchLibrary2Launch === undefined) return undefined;
  if (types === undefined) {
    throw new Error(
      "generateEvents: a Launch Library 2 launch was given without the mapping of its timeline types (EventNames.launchLibrary2TimelineTypes)",
    );
  }
  const notUsed = (why: string) => {
    reports.push(
      report(
        "launch-library-2-timeline-not-used",
        `SpaceX's mission detail has no timeline, and Launch Library 2's timeline for the launch is not used: ${why}`,
      ),
    );
  };
  if (!types.rockets.includes(rocket)) {
    notUsed(
      `data/launch-library-2-timeline-types.json covers ${types.rockets.map((name) => JSON.stringify(name)).join(", ")}, not ${JSON.stringify(rocket)}`,
    );
    return undefined;
  }
  const timeline = readLaunchLibrary2Timeline(launchLibrary2Launch);
  if ("problem" in timeline) {
    notUsed(`it cannot be read: ${timeline.problem}`);
    return undefined;
  }
  if (timeline.entries.length === 0) {
    notUsed("the launch has no timeline either");
    return undefined;
  }
  reports.push(
    report(
      "events-from-launch-library-2",
      `SpaceX's mission detail has no timeline, so the events and their times are Launch Library 2's timeline for the launch, ${timeline.launchId}, each by its type, as data/launch-library-2-timeline-types.json maps it`,
    ),
  );
  return {
    launchId: timeline.launchId,
    ...readLaunchLibrary2Entries(
      timeline.entries,
      types,
      eventCatalog,
      reports,
    ),
  };
}

function generate(
  source: EventsSource,
  eventNames: EventNames,
  items: readonly PlacedItem[],
): {
  readonly generated: GeneratedEvents;
  /** Items that do not fit; where there are any, `generated` is discarded. */
  readonly problems: readonly GenerationReport[];
} {
  const { rocket, timelines, hasTZero = false } = source;
  const reports: GenerationReport[] = [];
  const ignored: IgnoredEntry[] = [];
  const problems: GenerationReport[] = [];
  const spacex = readEntries(
    timelines,
    eventNames,
    reports,
    ignored,
    timeReadingsOf(items),
    problems,
  );
  const fromLaunchLibrary2 = launchLibrary2Source(source, eventNames, reports);
  const { read, leftOut: leftOutOnReading } = fromLaunchLibrary2 ?? spacex;
  const { readByHand } = spacex;
  const eventsFrom = {
    eventTimes:
      fromLaunchLibrary2 === undefined
        ? ("published" as const)
        : ("launch-library-2" as const),
    ...(fromLaunchLibrary2 === undefined
      ? {}
      : { launchLibrary2LaunchId: fromLaunchLibrary2.launchId }),
  };

  const own = rocketVehicles(rocket);
  if (own === undefined) {
    reports.push(
      report(
        "unknown-rocket",
        `no vehicles are known for the rocket ${JSON.stringify(rocket)}, so no event can be attached`,
      ),
    );
    return {
      generated: {
        ...eventsFrom,
        vehicles: [],
        events: [],
        removedByHand: [],
        ignored,
        reports,
        refused: true,
      },
      problems,
    };
  }
  const rule = deploymentRule(read, eventNames.eventCatalog);
  const vehicles = [...own, ...rule.payloads];
  const concerned = (event: EntryEvent) =>
    vehiclesConcerned(event, rocket, vehicles, rule.concerns);

  const leftOut: LeftOutEvent[] = leftOutOnReading.map((event) => ({
    ...event,
    vehicleIds: concerned(event),
  }));
  const attached: DraftEvent[] = [];
  for (const event of read) {
    const vehicleIds = concerned(event);
    if (vehicleIds.length === 0) {
      reports.push(
        report(
          "no-vehicle-of-its-kind",
          `"${event.name}" concerns ${event.wordingKinds.join(", ")}, and the mission has no such vehicle`,
          { entries: [event.source] },
        ),
      );
      leftOut.push({ ...event, vehicleIds });
      continue;
    }
    // Read entries all have a time.
    attached.push({
      ...event,
      missionClockSeconds: event.missionClockSeconds ?? Number.NaN,
      vehicleIds,
    });
  }

  const failed = failedNeighborChecks(attached, vehicles);
  for (const [event, { code, why }] of failed) {
    reports.push(
      report(code, `"${event.source.wording.trim()}" ${why}`, {
        entries: [event.source],
      }),
    );
    leftOut.push(event);
  }
  const listed = attached.filter((event) => !failed.has(event));
  const attachedByRule = rule.attach(listed);
  reports.push(...attachedByRule.reports);

  // The overlay's repairs and removals, on the events as a generated
  // record shows them; the checks below see the events they leave.
  const repaired =
    items.length === 0
      ? undefined
      : layRepairs(attachedByRule.events, items, eventNames.eventCatalog);
  if (repaired?.laid === false) problems.push(...repaired.reports);
  const laid = repaired?.laid === true ? repaired : undefined;
  const events = laid?.events ?? attachedByRule.events;

  // A liftoff at T-zero, where one is supplied and no entry is a liftoff,
  // listed, or left out: one left out is a fault, not an absence.
  const liftoffListed = [...read, ...leftOutOnReading].some(
    ({ name }) => name === "liftoff",
  );
  const liftoffAtTZero: LiftoffAtTZero | undefined =
    hasTZero && !liftoffListed
      ? {
          name: "liftoff",
          missionClockSeconds: 0,
          vehicleIds: vehicles
            .filter(({ kind }) => ROCKET_KINDS.includes(kind))
            .map(({ id }) => id),
          wording: LIFTOFF_AT_T_ZERO_WORDING,
        }
      : undefined;
  if (liftoffAtTZero !== undefined) {
    reports.push(
      eventNames.eventCatalog.events.has("liftoff")
        ? report(
            "liftoff-added-at-t-zero",
            `SpaceX's timelines list no liftoff, so one is added at T-zero, which is liftoff by definition, for ${liftoffAtTZero.vehicleIds.map((id) => `"${id}"`).join(", ")}, with the T-zero's source`,
            { vehicleIds: liftoffAtTZero.vehicleIds },
          )
        : report(
            "event-not-in-the-catalog",
            `the generator adds "liftoff" at T-zero, and the event catalog passed has no such event`,
            { vehicleIds: liftoffAtTZero.vehicleIds },
          ),
    );
  }

  reports.push(
    ...missionChecks({
      // The kept events from entries, before the rule placed any, as laid.
      listed:
        items.length === 0
          ? listed
          : events.filter(({ basis }) => basis !== "deployment-rule"),
      events,
      leftOut: leftOut.toSorted((a, b) => a.listedAt - b.listedAt),
      vehicles,
      addedLiftoff: liftoffAtTZero?.vehicleIds ?? [],
    }),
  );

  // Each event a time reading gave its time, which must still be kept.
  const markOf = (event: DraftEvent): EventByHand | undefined => {
    const marked = laid?.marks.get(event);
    if (marked !== undefined || event.basis === "deployment-rule") {
      return marked;
    }
    const reading = readByHand.get(
      entryName(event.source.timeline, event.source.entryId),
    );
    return reading === undefined ? undefined : timeReadingMark(reading);
  };
  for (const [name, reading] of readByHand) {
    const kept = events.some(
      (event) =>
        event.basis !== "deployment-rule" &&
        entryName(event.source.timeline, event.source.entryId) === name,
    );
    if (kept) continue;
    const why = reports
      .filter(
        ({ severity, entries }) =>
          severity === "left-out" &&
          entries.some(
            (entry) => entryName(entry.timeline, entry.entryId) === name,
          ),
      )
      .map(({ code }) => code);
    problems.push(
      orphanedReport(
        reading.item,
        reading.index,
        `the generator still leaves ${name} out with its time read${why.length === 0 ? "" : ` (${why.join(", ")})`}`,
        "events",
      ),
    );
  }

  return {
    generated: {
      ...eventsFrom,
      vehicles,
      events: events.map((event) => {
        const byHand = markOf(event);
        const generated = generatedEvent(event);
        return byHand === undefined ? generated : { ...generated, byHand };
      }),
      removedByHand: (laid?.removed ?? []).map((event) => ({
        ...generatedEvent(event),
        removedByHand: event.removedByHand,
      })),
      ...(liftoffAtTZero === undefined ? {} : { liftoffAtTZero }),
      ignored,
      reports,
      refused: reports.some(({ severity }) => severity === "refused"),
    },
    problems,
  };
}
