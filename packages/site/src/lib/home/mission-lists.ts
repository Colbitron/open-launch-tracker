// The home page's three lists, Upcoming, Active and Ended
// (docs/spec/site.md, "Pages"), from the published mission list: which
// missions each holds and in what order, the Ended missions in months of
// the viewer's own calendar, and which of them a name typed to find one
// matches.
//
// Nothing here reads a file or formats a time: the month a mission is in
// is named by the caller, with the viewer's formatter (src/lib/format.ts),
// so that the months are the viewer's, in their time zone and calendar.
import type { MissionListEntry } from "@open-launch-tracker/flight-model";

/** The missions of each list, each list in its own order. */
export interface MissionLists {
  /** The earliest T-zero first, then those with no T-zero yet. */
  readonly upcoming: readonly MissionListEntry[];
  /** The latest T-zero first. */
  readonly active: readonly MissionListEntry[];
  /** The latest T-zero first. */
  readonly ended: readonly MissionListEntry[];
}

/** One month of Ended missions, named as the viewer reads it, such as "October 2026". */
export interface MonthOfMissions {
  readonly name: string;
  readonly missions: readonly MissionListEntry[];
}

/** What the Ended list shows. */
export type EndedShown =
  /** No mission has Ended. */
  | { readonly kind: "none" }
  /** Every Ended mission, in its month. */
  | {
      readonly kind: "months";
      readonly total: number;
      readonly months: readonly MonthOfMissions[];
    }
  /**
   * The Ended missions whose names match what was typed, in their months:
   * none at all when nothing matches.
   */
  | {
      readonly kind: "found";
      readonly total: number;
      readonly found: number;
      readonly months: readonly MonthOfMissions[];
    };

/**
 * Puts each mission in its list, in the list's order. The mission list is
 * published in no particular order, so the page gives each list one of its
 * own that does not change from visit to visit: by T-zero, then by name,
 * then by identity.
 */
export function missionLists(
  missions: readonly MissionListEntry[],
): MissionLists {
  const inState = (state: MissionListEntry["lifecycleState"]) =>
    missions.filter(({ lifecycleState }) => lifecycleState === state);
  return {
    upcoming: inState("Upcoming").sort(
      (a, b) =>
        (a.tZeroMs ?? Infinity) - (b.tZeroMs ?? Infinity) || byName(a, b),
    ),
    active: inState("Active").sort(latestFirst),
    ended: inState("Ended").sort(latestFirst),
  };
}

/**
 * The Ended missions to show, given what is typed in the find field: every
 * one, in months, while nothing is typed; otherwise those whose names hold
 * every word typed, in their months. `ended` is in its list's order, and
 * `monthName` names the month of an instant as the viewer reads it, such
 * as "October 2026".
 */
export function endedShown(
  ended: readonly MissionListEntry[],
  findText: string,
  monthName: (instantMs: number) => string,
): EndedShown {
  if (ended.length === 0) return { kind: "none" };
  const terms = findTerms(findText);
  if (terms.length === 0) {
    return {
      kind: "months",
      total: ended.length,
      months: inMonths(ended, monthName),
    };
  }
  const matching = ended.filter((mission) => {
    const name = foldedForFinding(mission.name);
    return terms.every((term) => name.includes(term));
  });
  return {
    kind: "found",
    total: ended.length,
    found: matching.length,
    months: inMonths(matching, monthName),
  };
}

/**
 * The words of what was typed, each folded as a name is: "Crew 12" gives
 * "crew" and "12", which "Crew-12 Mission" holds both of.
 */
export function findTerms(text: string): string[] {
  return foldedForFinding(text).split(/\s+/u).filter(Boolean);
}

/**
 * Text as it is compared when finding a mission by name: with accents
 * and other marks taken off, each curly apostrophe made straight (the
 * names have both "SDA’s" and "SDA's"), and in lower case. The Missions
 * page finds by name the same way (src/lib/missions-page/missions-table.ts).
 */
export function foldedForFinding(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[‘’ʼ]/gu, "'")
    .toLowerCase();
}

/**
 * Missions in the order given, cut into runs of the same month. Missions
 * of one month are next to each other, since the list is ordered by
 * T-zero.
 */
function inMonths(
  missions: readonly MissionListEntry[],
  monthName: (instantMs: number) => string,
): MonthOfMissions[] {
  const months: { name: string; missions: MissionListEntry[] }[] = [];
  for (const mission of missions) {
    // An Ended mission always has a T-zero (the mission list's reader
    // refuses one without); this keeps the type checker content.
    if (mission.tZeroMs === undefined) continue;
    const name = monthName(mission.tZeroMs);
    const last = months.at(-1);
    if (last?.name === name) last.missions.push(mission);
    else months.push({ name, missions: [mission] });
  }
  return months;
}

function latestFirst(a: MissionListEntry, b: MissionListEntry): number {
  return (b.tZeroMs ?? -Infinity) - (a.tZeroMs ?? -Infinity) || byName(a, b);
}

function byName(a: MissionListEntry, b: MissionListEntry): number {
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.missionId === b.missionId) return 0;
  return a.missionId < b.missionId ? -1 : 1;
}
