// What the home page shows of the published mission list (docs/spec/
// site.md, "Pages", Home): the mission it leads with, and below it what is
// flying and the latest replays, with one reviewed replay drawn as a chart.
//
// Nothing here reads a file or a clock: the caller gives the list and the
// present.
import type { MissionListEntry } from "@open-launch-tracker/flight-model";

/**
 * The mission the home page leads with, and why it is that one, in the
 * maintainer's order (docs/spec/site.md, "Pages", Home): "Skip to Active
 * and then if there's no Active, show the Next Launch with T-zero not yet
 * announced."
 */
export type Lead =
  /**
   * A mission in its live window, from an hour before T-zero to the last
   * planned event of its boosters, stages and ships: the one whose T-zero
   * is nearest the present, if several are.
   */
  | { readonly kind: "live"; readonly mission: MissionListEntry }
  /** None is: the next Upcoming mission whose T-zero is still ahead. */
  | { readonly kind: "next"; readonly mission: MissionListEntry }
  /** No Upcoming mission has a T-zero ahead: the latest Active one. */
  | { readonly kind: "active"; readonly mission: MissionListEntry }
  /**
   * None is Active either: the next Upcoming mission with no T-zero ahead,
   * its T-zero not yet announced. One whose T-zero has passed outside its
   * live window, a list behind a scrub or a slip, comes first, the latest
   * T-zero first, then those with none, by name.
   */
  | { readonly kind: "untimed"; readonly mission: MissionListEntry }
  /** No mission is Upcoming or Active: the latest Ended one. */
  | { readonly kind: "ended"; readonly mission: MissionListEntry }
  /** No mission at all. */
  | { readonly kind: "none" };

/** How long before T-zero a live window opens, in milliseconds. */
const LIVE_WINDOW_OPENS_MS = 3_600_000;

/** How many of the latest Ended missions are listed below the lead. */
export const LATEST_REPLAYS = 5;

export interface HomeMissions {
  readonly lead: Lead;
  /** Every Active mission but the lead, the latest T-zero first. */
  readonly active: readonly MissionListEntry[];
  /**
   * The reviewed replay drawn as a chart: the latest Ended mission that is
   * reviewed. Undefined when none is.
   */
  readonly showcase: MissionListEntry | undefined;
  /**
   * The latest Ended missions but the showcase and the lead, the latest
   * first, at most LATEST_REPLAYS.
   */
  readonly latestReplays: readonly MissionListEntry[];
  /** How many missions the list holds. */
  readonly total: number;
  /** Whether a mission is Upcoming that has no T-zero ahead. */
  readonly upcomingWithoutTZero: boolean;
  /**
   * The Upcoming missions the list gives no T-zero at all: not one whose
   * T-zero has passed, which may still be in its live window.
   */
  readonly withoutTZero: readonly MissionListEntry[];
}

/**
 * Sorts the published list, which is in no order, into what the home page
 * shows at the present, in milliseconds since the Unix epoch, by the list
 * alone: no status file changes which mission leads.
 */
export function homeMissions(
  missions: readonly MissionListEntry[],
  presentMs: number,
): HomeMissions {
  const inState = (state: MissionListEntry["lifecycleState"]) =>
    missions
      .filter(({ lifecycleState }) => lifecycleState === state)
      .sort(latestFirst);
  // An Upcoming mission's T-zero counts only while it is still ahead: one
  // that has passed, outside the live window, belongs to an attempt that
  // did not happen then, and the mission waits for a new one.
  const ahead = ({ lifecycleState, tZeroMs }: MissionListEntry) =>
    lifecycleState === "Upcoming" &&
    tZeroMs !== undefined &&
    tZeroMs >= presentMs;
  const upcoming = missions
    .filter(ahead)
    .sort((a, b) => (a.tZeroMs ?? 0) - (b.tZeroMs ?? 0) || byName(a, b));
  const untimed = missions
    .filter(
      (mission) => mission.lifecycleState === "Upcoming" && !ahead(mission),
    )
    .sort(latestFirst);
  const active = inState("Active");
  const ended = inState("Ended");
  // The live window as the list gives it.
  const inLiveWindow = missions
    .filter(
      ({ lifecycleState, tZeroMs, liveWindowEndMissionClockSeconds }) =>
        lifecycleState !== "Ended" &&
        tZeroMs !== undefined &&
        liveWindowEndMissionClockSeconds !== undefined &&
        presentMs >= tZeroMs - LIVE_WINDOW_OPENS_MS &&
        presentMs <= tZeroMs + liveWindowEndMissionClockSeconds * 1000,
    )
    .sort(
      (a, b) =>
        Math.abs((a.tZeroMs ?? 0) - presentMs) -
          Math.abs((b.tZeroMs ?? 0) - presentMs) || byName(a, b),
    );
  const live = inLiveWindow[0];
  const next = upcoming[0];
  const latestActive = active[0];
  const latestEnded = ended[0];
  const nextUntimed = untimed[0];
  const lead: Lead =
    live !== undefined
      ? { kind: "live", mission: live }
      : next !== undefined
        ? { kind: "next", mission: next }
        : latestActive !== undefined
          ? { kind: "active", mission: latestActive }
          : nextUntimed !== undefined
            ? { kind: "untimed", mission: nextUntimed }
            : latestEnded !== undefined
              ? { kind: "ended", mission: latestEnded }
              : { kind: "none" };
  const showcase = ended.find(({ reviewed }) => reviewed === true);
  // The lead is not listed again below it.
  const notLead = (mission: MissionListEntry) =>
    lead.kind === "none" || mission !== lead.mission;
  return {
    lead,
    active: active.filter(notLead),
    showcase,
    latestReplays: ended
      .filter((mission) => mission !== showcase && notLead(mission))
      .slice(0, LATEST_REPLAYS),
    total: missions.length,
    upcomingWithoutTZero: untimed.length > 0,
    withoutTZero: untimed.filter(({ tZeroMs }) => tZeroMs === undefined),
  };
}

/**
 * The next moment after `presentMs` at which the present alone moves a
 * mission into or out of the lead's places: a live window opening or
 * closing, or a T-zero passing. Undefined where none is to come. Between
 * two missions in their live windows the nearer T-zero leads, which can
 * change between them too; that is left to the caller's next look.
 */
export function nextEdgeMs(
  missions: readonly MissionListEntry[],
  presentMs: number,
): number | undefined {
  let next: number | undefined;
  const consider = (edgeMs: number) => {
    if (edgeMs > presentMs && (next === undefined || edgeMs < next)) {
      next = edgeMs;
    }
  };
  for (const {
    lifecycleState,
    tZeroMs,
    liveWindowEndMissionClockSeconds,
  } of missions) {
    if (lifecycleState === "Ended" || tZeroMs === undefined) continue;
    // A window is open from its first millisecond to its last, and a
    // T-zero ahead until the millisecond after it.
    consider(tZeroMs - LIVE_WINDOW_OPENS_MS);
    consider(tZeroMs + 1);
    if (liveWindowEndMissionClockSeconds !== undefined) {
      consider(tZeroMs + liveWindowEndMissionClockSeconds * 1000 + 1);
    }
  }
  return next;
}

function latestFirst(a: MissionListEntry, b: MissionListEntry): number {
  return (b.tZeroMs ?? -Infinity) - (a.tZeroMs ?? -Infinity) || byName(a, b);
}

function byName(a: MissionListEntry, b: MissionListEntry): number {
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.missionId === b.missionId) return 0;
  return a.missionId < b.missionId ? -1 : 1;
}
