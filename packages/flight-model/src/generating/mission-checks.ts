// The checks that hold a whole mission back. Some repeat a rule the plan
// reader enforces (`readMissionPlan`, `well-formed.ts`), some anticipate the
// trajectory builder's (`vehicle-timeline.ts`) as far as events show them,
// and some hold the faults in SpaceX's timelines that data/README.md lists
// ("Faults in the source timelines") by the generator's own rule; the README
// of this package says which is which. None of them repairs anything.
//
// The reader's rules judge the events the reader would be given, so they
// see the kept events alone. The others judge the timeline or whether the
// plan is whole, so they also see the entries left out: leaving an entry out
// must never make a fault look like none.

import { wholeMilliseconds } from "../trajectory/limits";
import type { DraftEvent, EntryEvent, LeftOutEvent } from "./generated-event";
import type { GenerationReport } from "./reports";
import { report } from "./reports";
import { LAUNCH_LIBRARY_2_TIMELINE, TIMELINE_NAMES } from "./timelines";
import type { GeneratedVehicle } from "./vehicles";
import { ROCKET_KINDS } from "./vehicles";

function seconds(value: number | undefined): string {
  return value === undefined ? "an unreadable time" : `${String(value)} s`;
}

function inListedOrder<T extends EntryEvent>(
  ...lists: readonly (readonly T[])[]
): readonly T[] {
  return lists.flat().toSorted((a, b) => a.listedAt - b.listedAt);
}

function concerning<T extends { readonly vehicleIds: readonly string[] }>(
  events: readonly T[],
  vehicleId: string,
): readonly T[] {
  return events.filter(({ vehicleIds }) => vehicleIds.includes(vehicleId));
}

/** A wording given twice in one mission (data/README.md, "Faults"). */
function repeatedWordings(entries: readonly EntryEvent[]): GenerationReport[] {
  const byKey = new Map<string, EntryEvent[]>();
  for (const event of entries) {
    byKey.set(event.key, [...(byKey.get(event.key) ?? []), event]);
  }
  return [...byKey.values()]
    .filter((same) => same.length > 1)
    .map((same) =>
      report(
        "wording-repeated",
        `the same wording is listed ${String(same.length)} times, at ${same.map(({ missionClockSeconds }) => seconds(missionClockSeconds)).join(", ")}`,
        { entries: same.map(({ source }) => source) },
      ),
    );
}

/** Two events of one vehicle with one name, which the plan reader refuses. */
function sameEventTwice(
  events: readonly DraftEvent[],
  vehicles: readonly GeneratedVehicle[],
): GenerationReport[] {
  return vehicles.flatMap(({ id }) => {
    const byName = new Map<string, DraftEvent[]>();
    for (const event of concerning(events, id)) {
      byName.set(event.name, [...(byName.get(event.name) ?? []), event]);
    }
    return [...byName]
      .filter(([, same]) => same.length > 1)
      .map(([name, same]) =>
        report(
          "same-event-twice-for-a-vehicle",
          `"${id}" has ${String(same.length)} events named "${name}"; a vehicle's events must have distinct names`,
          { entries: same.map(({ source }) => source), vehicleIds: [id] },
        ),
      );
  });
}

/**
 * Two carried events of one vehicle in the same whole millisecond, which
 * the plan reader refuses, since each needs a phase boundary of its own.
 */
function carriedInOneMillisecond(
  events: readonly DraftEvent[],
  vehicles: readonly GeneratedVehicle[],
): GenerationReport[] {
  return vehicles.flatMap(({ id }) => {
    const byMs = new Map<number, DraftEvent[]>();
    for (const event of concerning(events, id).filter(
      ({ canonical }) => canonical.carriedByTrajectory,
    )) {
      const ms = wholeMilliseconds(event.missionClockSeconds);
      byMs.set(ms, [...(byMs.get(ms) ?? []), event]);
    }
    return [...byMs.values()]
      .filter((same) => same.length > 1)
      .map((same) =>
        report(
          "carried-events-in-one-millisecond",
          `"${id}" has ${same.map(({ name }) => `"${name}"`).join(", ")}, all carried, at ${seconds(same[0]?.missionClockSeconds)}; each needs a phase boundary of its own`,
          { entries: same.map(({ source }) => source), vehicleIds: [id] },
        ),
      );
  });
}

/**
 * The events listed before one that its listing order is checked against:
 * for each vehicle it concerns, the latest listed before it that concerns
 * that vehicle too, and the latest listed before it that concerns no
 * vehicle. An event that concerns no vehicle, as an entry left out for
 * having no vehicle of its kind does, belongs to every vehicle's order, so
 * it is checked against the latest of every vehicle listed before it and
 * the latest that concerns none; and it never hides an earlier event of a
 * vehicle from a later one of the same vehicle.
 */
function checkedAgainst(
  listed: readonly LeftOutEvent[],
  index: number,
): readonly LeftOutEvent[] {
  const event = listed[index];
  if (event === undefined || index === 0) return [];
  const before = listed.slice(0, index);
  const ids =
    event.vehicleIds.length === 0
      ? [...new Set(before.flatMap(({ vehicleIds }) => vehicleIds))]
      : event.vehicleIds;
  const latest = [
    ...ids.map((id) =>
      before.findLast(({ vehicleIds }) => vehicleIds.includes(id)),
    ),
    before.findLast(({ vehicleIds }) => vehicleIds.length === 0),
  ].filter((found) => found !== undefined);
  return [...new Set(latest)].toSorted((a, b) => a.listedAt - b.listedAt);
}

/**
 * An event listed after another with a later time, in one timeline, SpaceX's
 * or Launch Library 2's, among the entries whose time could be read, kept or
 * left out, where the two concern a vehicle in common, or one concerns
 * none (`checkedAgainst`): the order is each
 * vehicle's. Events of different vehicles may be listed in either order:
 * SpaceX lists Crew-13's booster flip after its upper stage's first engine
 * start, with a time 4 s before it, and both times fit their neighbors
 * (data/README.md, "Faults in the source timelines").
 */
function timesOutOfOrder(entries: readonly LeftOutEvent[]): GenerationReport[] {
  return [...TIMELINE_NAMES, LAUNCH_LIBRARY_2_TIMELINE].flatMap((timeline) => {
    const listed = entries.filter(
      ({ source, missionClockSeconds }) =>
        source.timeline === timeline && missionClockSeconds !== undefined,
    );
    return listed.flatMap((event, index) =>
      checkedAgainst(listed, index)
        .filter(
          (previous) =>
            (event.missionClockSeconds ?? 0) <
            (previous.missionClockSeconds ?? 0),
        )
        .map((previous) =>
          report(
            "times-out-of-order",
            `"${event.name}" at ${seconds(event.missionClockSeconds)} is listed after "${previous.name}" at ${seconds(previous.missionClockSeconds)}${event.vehicleIds.length === 0 || previous.vehicleIds.length === 0 ? "" : ", and they concern a vehicle in common"}`,
            { entries: [previous.source, event.source] },
          ),
        ),
    );
  });
}

/** The rocket's own vehicles: the ones a trajectory will fly from liftoff. */
function rocketsOwn(
  vehicles: readonly GeneratedVehicle[],
): readonly GeneratedVehicle[] {
  return vehicles.filter(({ kind }) => ROCKET_KINDS.includes(kind));
}

/**
 * Exactly one separating event among each flying vehicle's carried events,
 * or, for a vehicle that takes part in more (`separations`), as Falcon
 * Heavy's center core takes part in two, that many. A left-out separating
 * entry counts: a vehicle that keeps one separation only because another
 * was left out does not have one.
 */
function separations(
  events: readonly DraftEvent[],
  leftOut: readonly LeftOutEvent[],
  vehicles: readonly GeneratedVehicle[],
): GenerationReport[] {
  const parts = ({ canonical }: EntryEvent) =>
    canonical.carriedByTrajectory && canonical.separatesVehicles;
  return rocketsOwn(vehicles).flatMap(({ id, separations: wanted = 1 }) => {
    const kept = concerning(events, id).filter(parts);
    const lost = concerning(leftOut, id).filter(parts);
    if (kept.length === wanted && lost.length === 0) return [];
    return [
      report(
        "not-one-separation",
        `"${id}" separates at ${kept.length === 0 ? "no event" : kept.map(({ name }) => `"${name}"`).join(" and ")}${lost.length === 0 ? "" : `, and its timeline's ${lost.map(({ name }) => `"${name}"`).join(" and ")} was left out`}; the trajectory builder needs exactly ${wanted === 1 ? "one" : String(wanted)}`,
        {
          entries: inListedOrder<EntryEvent>(kept, lost).map(
            ({ source }) => source,
          ),
          vehicleIds: [id],
        },
      ),
    ];
  });
}

/**
 * A liftoff for each flying vehicle, where its trajectory starts, listed
 * or added at T-zero.
 */
function liftoffs(
  events: readonly DraftEvent[],
  vehicles: readonly GeneratedVehicle[],
  addedLiftoff: readonly string[],
): GenerationReport[] {
  return rocketsOwn(vehicles)
    .filter(
      ({ id }) =>
        !addedLiftoff.includes(id) &&
        !concerning(events, id).some(({ name }) => name === "liftoff"),
    )
    .map(({ id }) =>
      report(
        "no-liftoff",
        `no "liftoff" concerns "${id}", whose trajectory would start there`,
        { vehicleIds: [id] },
      ),
    );
}

const ENGINE_EVENT = /^second-engine-(?<what>start|cutoff)-(?<number>\d+)$/;

/** A vehicle's numbered engine starts and cutoffs, the first of each number. */
function engineEvents<T extends EntryEvent>(
  events: readonly T[],
): {
  readonly starts: ReadonlyMap<number, T>;
  readonly cutoffs: ReadonlyMap<number, T>;
} {
  const starts = new Map<number, T>();
  const cutoffs = new Map<number, T>();
  for (const event of events) {
    const groups = ENGINE_EVENT.exec(event.name)?.groups;
    if (groups === undefined) continue;
    const number = Number(groups.number);
    const into = groups.what === "start" ? starts : cutoffs;
    if (!into.has(number)) into.set(number, event);
  }
  return { starts, cutoffs };
}

/**
 * An upper stage's numbered engine starts and cutoffs, each with its
 * partner, the cutoff after the start. A start whose cutoff entry is in the
 * timeline but was left out has no cutoff in the plan, so it is a fault. A
 * start with no cutoff entry at all is a fault where the timeline goes on to
 * a later numbered start or cutoff, kept or left out; where nothing later is
 * numbered, the timeline ends there, which is not a fault (data/README.md,
 * "Faults"). A ship's first start is within hot staging, so these apply to
 * upper stages alone.
 */
function engineBurns(
  events: readonly DraftEvent[],
  leftOut: readonly LeftOutEvent[],
  vehicles: readonly GeneratedVehicle[],
): GenerationReport[] {
  return vehicles
    .filter(({ kind }) => kind === "upper-stage")
    .flatMap(({ id }) => {
      const { starts, cutoffs } = engineEvents(concerning(events, id));
      const left = engineEvents(concerning(leftOut, id));
      const numbers = [
        ...new Set([
          ...starts.keys(),
          ...cutoffs.keys(),
          ...left.starts.keys(),
          ...left.cutoffs.keys(),
        ]),
      ].toSorted((a, b) => a - b);
      const highest = Math.max(...numbers);
      return numbers.flatMap((number) => {
        const start = starts.get(number);
        const cutoff = cutoffs.get(number);
        const leftOutCutoff = left.cutoffs.get(number);
        if (start !== undefined && cutoff === undefined) {
          if (leftOutCutoff !== undefined) {
            return [
              report(
                "engine-start-without-cutoff",
                `"${start.name}" of "${id}" has no cutoff in the plan: its cutoff's entry was left out`,
                {
                  entries: [start.source, leftOutCutoff.source],
                  vehicleIds: [id],
                },
              ),
            ];
          }
          return [
            number < highest
              ? report(
                  "engine-start-without-cutoff",
                  `"${start.name}" of "${id}" has no cutoff, though the timeline goes on to later engine events`,
                  { entries: [start.source], vehicleIds: [id] },
                )
              : report(
                  "timeline-ends-at-engine-start",
                  `the timeline stops following "${id}" at "${start.name}", with no cutoff; a timeline that ends, not a fault`,
                  { entries: [start.source], vehicleIds: [id] },
                ),
          ];
        }
        if (start === undefined && cutoff !== undefined) {
          return [
            report(
              "engine-cutoff-without-start",
              `"${cutoff.name}" of "${id}" has no start in the plan${left.starts.has(number) ? ": its start's entry was left out" : ""}`,
              { entries: [cutoff.source], vehicleIds: [id] },
            ),
          ];
        }
        if (
          start !== undefined &&
          cutoff !== undefined &&
          cutoff.missionClockSeconds < start.missionClockSeconds
        ) {
          return [
            report(
              "engine-cutoff-before-start",
              `"${cutoff.name}" at ${seconds(cutoff.missionClockSeconds)} comes before "${start.name}" at ${seconds(start.missionClockSeconds)}`,
              { entries: [start.source, cutoff.source], vehicleIds: [id] },
            ),
          ];
        }
        return [];
      });
    });
}

/**
 * Every check that holds the mission back, in a fixed order. `listed` are
 * the kept events from the timeline's entries, before the deployment rule
 * placed any; `events` the kept events after it; `leftOut` the entries
 * left out, in the order listed; `addedLiftoff` the vehicles of a liftoff
 * added at T-zero, none where none was.
 */
export function missionChecks({
  listed,
  events,
  leftOut,
  vehicles,
  addedLiftoff,
}: {
  readonly listed: readonly DraftEvent[];
  readonly events: readonly DraftEvent[];
  readonly leftOut: readonly LeftOutEvent[];
  readonly vehicles: readonly GeneratedVehicle[];
  readonly addedLiftoff: readonly string[];
}): readonly GenerationReport[] {
  const entries = inListedOrder<LeftOutEvent>(listed, leftOut);
  return [
    ...repeatedWordings(entries),
    ...sameEventTwice(events, vehicles),
    ...carriedInOneMillisecond(events, vehicles),
    ...timesOutOfOrder(entries),
    ...liftoffs(events, vehicles, addedLiftoff),
    ...separations(events, leftOut, vehicles),
    ...engineBurns(events, leftOut, vehicles),
  ];
}
