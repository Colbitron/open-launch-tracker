// What the Missions page shows for a view (missions-view.ts), from the
// published mission list: the missions that match it, in two groups,
// Upcoming and Active on top and Ended below, each in the view's order; and
// beside each value of each filter, how many missions it would show.
//
// An entry of the mission list written before the list gave a mission's
// rocket, launch site and whether it is reviewed has none of the three
// (the flight-model library's MissionListEntry). Such a mission is not
// left out: it is listed, its rocket and launch site are shown as not
// listed yet, and each filter has a value of its own for it, NOT_LISTED
// or "not-listed", with its own count, so the counts of a filter always
// add up to the missions it is chosen from. Sorted by rocket or launch
// site, missions that do not list it come last, whichever the order.
//
// Nothing here reads a file, the address or the clock: names are compared
// by the caller's collator, in the viewer's language, and T-zero's range
// arrives as instants, from days of the viewer's calendar.
import type {
  LifecycleState,
  MissionListEntry,
} from "@open-launch-tracker/flight-model";
import {
  findTerms,
  foldedForFinding,
} from "#lib/missions-page/find-by-name.js";
import {
  NOT_LISTED,
  type MissionsView,
  type ReviewedValue,
} from "#lib/missions-page/missions-view.js";

/** One value of a filter, and how many missions choosing it would show. */
export interface FilterValue<Value extends string = string> {
  readonly value: Value;
  readonly count: number;
}

/**
 * The values of each filter, each with its count: how many missions match
 * the rest of the view and have that value. The values are in an order
 * that does not change as the view does: states as the glossary gives
 * them, rockets and launch sites by how many missions have them in all,
 * the most first, then by name, with NOT_LISTED last. A value chosen that
 * no mission has, as a shared link may name, is there too, with no
 * missions, so that it can be cleared.
 */
export interface Filters {
  readonly states: readonly FilterValue<LifecycleState>[];
  readonly rockets: readonly FilterValue[];
  readonly launchSites: readonly FilterValue[];
  readonly reviewed: readonly FilterValue<ReviewedValue>[];
}

/** A group of the table: its missions, in the view's order. */
export interface MissionGroup {
  readonly kind: "upcoming-and-active" | "ended";
  readonly missions: readonly MissionListEntry[];
}

export interface MissionsShown {
  /** Every mission in the list. */
  readonly total: number;
  /** The missions the view shows. */
  readonly found: number;
  /** The groups that hold any of them, Upcoming and Active first. */
  readonly groups: readonly MissionGroup[];
}

/** T-zero's range as instants: from `startMs`, up to but not at `endMs`. */
export interface TZeroRange {
  readonly startMs?: number;
  readonly endMs?: number;
}

/** Compares two names, for sorting, in the viewer's language. */
export type CompareText = (a: string, b: string) => number;

/** A mission's rocket by name, or NOT_LISTED. */
export function rocketOf(mission: MissionListEntry): string {
  return mission.rocket?.name ?? NOT_LISTED;
}

/** A mission's launch site by name, or NOT_LISTED. */
export function launchSiteOf(mission: MissionListEntry): string {
  return mission.launchSite?.name ?? NOT_LISTED;
}

/** Whether a mission is reviewed, or whether the list does not say. */
export function reviewedOf(mission: MissionListEntry): ReviewedValue {
  if (mission.reviewed === undefined) return "not-listed";
  return mission.reviewed ? "reviewed" : "not-reviewed";
}

const STATES: readonly LifecycleState[] = ["Upcoming", "Active", "Ended"];

/**
 * Each mission's name as it is compared when finding one, folded once per
 * entry read rather than once a keystroke (each keystroke runs the matcher
 * five times over the list: once for the table, once for each filter's
 * counts).
 */
const foldedNames = new WeakMap<MissionListEntry, string>();
function foldedName(mission: MissionListEntry): string {
  let folded = foldedNames.get(mission);
  if (folded === undefined) {
    folded = foldedForFinding(mission.name);
    foldedNames.set(mission, folded);
  }
  return folded;
}

/** The parts of a view that each narrow the missions shown. */
type Criterion = "states" | "rockets" | "launchSites" | "reviewed" | "other";

/** Whether a mission matches every part of the view but `except`. */
function matcher(
  view: MissionsView,
  range: TZeroRange,
  except?: Criterion,
): (mission: MissionListEntry) => boolean {
  const terms = findTerms(view.search);
  const ranged = range.startMs !== undefined || range.endMs !== undefined;
  const chosen = <Value>(
    criterion: Criterion,
    values: readonly Value[],
    value: Value,
  ) => criterion === except || values.length === 0 || values.includes(value);
  return (mission) => {
    if (!chosen("states", view.states, mission.lifecycleState)) return false;
    if (!chosen("rockets", view.rockets, rocketOf(mission))) return false;
    if (!chosen("launchSites", view.launchSites, launchSiteOf(mission))) {
      return false;
    }
    if (!chosen("reviewed", view.reviewed, reviewedOf(mission))) return false;
    if (terms.length > 0) {
      const name = foldedName(mission);
      if (!terms.every((term) => name.includes(term))) return false;
    }
    if (ranged) {
      // A mission with no T-zero yet is in no range.
      const tZeroMs = mission.tZeroMs;
      if (tZeroMs === undefined) return false;
      if (range.startMs !== undefined && tZeroMs < range.startMs) return false;
      if (range.endMs !== undefined && tZeroMs >= range.endMs) return false;
    }
    return true;
  };
}

/** The missions a view shows, in its groups and its order. */
export function missionsShown(
  missions: readonly MissionListEntry[],
  view: MissionsView,
  range: TZeroRange,
  compareText: CompareText,
): MissionsShown {
  const matching = missions.filter(matcher(view, range));
  const order = comparer(view, compareText);
  const groups: MissionGroup[] = [
    {
      kind: "upcoming-and-active",
      missions: matching
        .filter(({ lifecycleState }) => lifecycleState !== "Ended")
        .sort(order),
    },
    {
      kind: "ended",
      missions: matching
        .filter(({ lifecycleState }) => lifecycleState === "Ended")
        .sort(order),
    },
  ];
  return {
    total: missions.length,
    found: matching.length,
    groups: groups.filter((group) => group.missions.length > 0),
  };
}

/** How many missions a view shows, without ordering or grouping them. */
export function countShown(
  missions: readonly MissionListEntry[],
  view: MissionsView,
  range: TZeroRange,
): number {
  return missions.filter(matcher(view, range)).length;
}

/** Each filter's values, with their counts, for a view. */
export function filtersFor(
  missions: readonly MissionListEntry[],
  view: MissionsView,
  range: TZeroRange,
  compareText: CompareText,
): Filters {
  const counted = <Value extends string>(
    criterion: Criterion,
    valueOf: (mission: MissionListEntry) => Value,
  ) => {
    const counts = new Map<Value, number>();
    for (const mission of missions.filter(matcher(view, range, criterion))) {
      const value = valueOf(mission);
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return (value: Value) => counts.get(value) ?? 0;
  };

  const named = (
    criterion: "rockets" | "launchSites",
    valueOf: (mission: MissionListEntry) => string,
  ): FilterValue[] => {
    const inAll = new Map<string, number>();
    for (const mission of missions) {
      const value = valueOf(mission);
      inAll.set(value, (inAll.get(value) ?? 0) + 1);
    }
    for (const value of view[criterion]) {
      if (!inAll.has(value)) inAll.set(value, 0);
    }
    const count = counted(criterion, valueOf);
    return [...inAll]
      .sort(
        ([a, inA], [b, inB]) =>
          Number(a === NOT_LISTED) - Number(b === NOT_LISTED) ||
          inB - inA ||
          compareText(a, b),
      )
      .map(([value]) => ({ value, count: count(value) }));
  };

  const stateCount = counted("states", (mission) => mission.lifecycleState);
  const reviewedCount = counted("reviewed", reviewedOf);
  const reviewedValues: ReviewedValue[] = ["reviewed", "not-reviewed"];
  if (
    view.reviewed.includes("not-listed") ||
    missions.some((mission) => reviewedOf(mission) === "not-listed")
  ) {
    reviewedValues.push("not-listed");
  }
  return {
    states: STATES.map((value) => ({ value, count: stateCount(value) })),
    rockets: named("rockets", rocketOf),
    launchSites: named("launchSites", launchSiteOf),
    reviewed: reviewedValues.map((value) => ({
      value,
      count: reviewedCount(value),
    })),
  };
}

/**
 * The view's order. Ties, and missions that do not list what is sorted
 * by, which come last whatever the order, go by T-zero, latest first, then
 * by name and identity, so the order does not change from visit to visit.
 * A mission with no T-zero yet is later than every T-zero.
 */
function comparer(
  view: MissionsView,
  compareText: CompareText,
): (a: MissionListEntry, b: MissionListEntry) => number {
  const direction = view.order === "ascending" ? 1 : -1;
  const tZero = (mission: MissionListEntry) => mission.tZeroMs ?? Infinity;
  const byTZero = (a: MissionListEntry, b: MissionListEntry) =>
    tZero(a) === tZero(b) ? 0 : tZero(a) < tZero(b) ? -1 : 1;
  const byName = (a: MissionListEntry, b: MissionListEntry) =>
    compareText(a.name, b.name) ||
    (a.missionId === b.missionId ? 0 : a.missionId < b.missionId ? -1 : 1);
  const byListed =
    (valueOf: (mission: MissionListEntry) => string) =>
    (a: MissionListEntry, b: MissionListEntry) => {
      const [valueA, valueB] = [valueOf(a), valueOf(b)];
      const unlisted =
        Number(valueA === NOT_LISTED) - Number(valueB === NOT_LISTED);
      if (unlisted !== 0 || valueA === NOT_LISTED) return unlisted;
      return direction * compareText(valueA, valueB);
    };
  const first = {
    mission: (a: MissionListEntry, b: MissionListEntry) =>
      direction * byName(a, b),
    "t-zero": (a: MissionListEntry, b: MissionListEntry) =>
      direction * byTZero(a, b),
    rocket: byListed(rocketOf),
    "launch-site": byListed(launchSiteOf),
  }[view.sort];
  return (a, b) => first(a, b) || -byTZero(a, b) || byName(a, b);
}
