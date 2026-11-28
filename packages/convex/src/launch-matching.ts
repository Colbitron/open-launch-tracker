import type { LaunchLibrary2Launch } from "./launch-library-2";
import type { MissionListEntry } from "./spacex";

/**
 * The matching of Launch Library 2's launches to SpaceX's missions, on the
 * one key SpaceX itself wrote: SpaceX's page for the mission, which Launch
 * Library 2's editors put among a launch's links, ends in the mission's
 * `link`. Nothing is matched by name, by date or by guess.
 *
 * A launch matches a mission when, and only when:
 * - its SpaceX mission addresses name exactly one `link` that is on the
 *   missions given;
 * - that `link` is on exactly one of the missions given;
 * - and no other launch given names that `link`.
 *
 * Everything else is reported, launch by launch and mission by mission, with
 * the reason, and nothing is picked. See "Matching a launch to a SpaceX
 * mission" in the Convex package's README.
 */

/** A launch and the mission it matches. */
export interface LaunchMatch {
  launch: LaunchLibrary2Launch;
  mission: MissionListEntry;
  /** The launch's addresses that name the mission, verbatim and in order. */
  addresses: string[];
  /**
   * The launch's SpaceX mission addresses whose `link` is on no mission
   * given, verbatim. Almost always empty; in the answers of 2026-11-15 one
   * launch carried one beside the page of the mission it matches.
   */
  addressesNamingNoMission: string[];
}

/** Why a launch matches no mission. */
export type UnmatchedLaunchReason =
  /** None of its links is a SpaceX mission page. */
  | { kind: "noMissionAddress" }
  /** Its SpaceX mission pages name only `link`s that no mission given has. */
  | { kind: "noMissionWithLink"; links: string[] }
  /** Its SpaceX mission pages name two or more missions given. */
  | { kind: "severalMissions"; links: string[] }
  /** The one `link` it names is on two or more missions given. */
  | { kind: "linkOnSeveralMissions"; link: string; missions: number }
  /**
   * Other launches given name the same mission, or this launch is given more
   * than once; `launchIds` are the other entries' ids.
   */
  | { kind: "missionNamedByOtherLaunches"; link: string; launchIds: string[] };

/** Why a mission matches no launch. */
export type UnmatchedMissionReason =
  /** No launch given names its `link`. */
  | { kind: "noLaunch" }
  /** Its `link` is on other missions given too, and these launches name it. */
  | { kind: "linkOnSeveralMissions"; missions: number; launchIds: string[] }
  /** Two or more launches given name its `link`. */
  | { kind: "severalLaunches"; launchIds: string[] }
  /** The one launch that names it names other missions too. */
  | { kind: "launchNamesOtherMissions"; launchId: string; links: string[] };

export interface UnmatchedLaunch {
  launch: LaunchLibrary2Launch;
  reason: UnmatchedLaunchReason;
}

export interface UnmatchedMission {
  mission: MissionListEntry;
  reason: UnmatchedMissionReason;
}

export interface LaunchMatching {
  /** In the order the launches were given. */
  matches: LaunchMatch[];
  /** In the order the launches were given. */
  unmatchedLaunches: UnmatchedLaunch[];
  /** In the order the missions were given. */
  unmatchedMissions: UnmatchedMission[];
}

// SpaceX's page for a mission, in the two forms Launch Library 2's editors
// were seen to write on 2026-11-15: https://www.spacex.com/launches/<link>,
// with or without "www.", and the older
// https://www.spacex.com/launches/mission/?missionId=<link>. The scheme and
// host are compared without regard to case, as they are in an address; the
// rest exactly. Nothing may follow the link: no slash, query or fragment.
const ORIGIN = /^https?:\/\/(?:www\.)?spacex\.com(?=[/?#]|$)/i;
const PAGE_PATH = /^\/launches\/([^/?#]+)$/;
const OLD_PAGE_PATH = /^\/launches\/mission\/\?missionId=([^&#]+)$/;

/**
 * The `link` that a SpaceX mission page names, decoded as it was encoded to
 * be put in the address (SpaceX's `"echostar105-ses11 "` would be
 * `echostar105-ses11%20`), or `undefined` when `address` is not a SpaceX
 * mission page.
 */
export function missionLinkOf(address: string): string | undefined {
  const origin = ORIGIN.exec(address);
  if (!origin) return undefined;
  const rest = address.slice(origin[0].length);
  const encoded = (PAGE_PATH.exec(rest) ?? OLD_PAGE_PATH.exec(rest))?.[1];
  if (encoded === undefined) return undefined;
  try {
    return decodeURIComponent(encoded);
  } catch {
    // A malformed escape, such as "%zz", names nothing.
    return undefined;
  }
}

/** A launch's SpaceX mission addresses, grouped by the `link` each names. */
function addressesByLink(launch: LaunchLibrary2Launch): Map<string, string[]> {
  const byLink = new Map<string, string[]>();
  for (const address of [
    ...launch.spaceXInfoUrls,
    ...launch.spaceXUpdateUrls,
  ]) {
    const link = missionLinkOf(address);
    if (link === undefined) continue;
    const addresses = byLink.get(link);
    if (addresses) addresses.push(address);
    else byLink.set(link, [address]);
  }
  return byLink;
}

/**
 * Matches each launch to the mission whose SpaceX page it names (see the top
 * of this module), and reports every launch and mission left unmatched.
 *
 * Give it every mission the stored list holds, unlisted ones included, so
 * that a launch naming two missions, or a mission named by two launches, is
 * seen; a mission left out cannot contest a match. Launches are told apart
 * by their place in `launches`, not by their contents or identity: a launch
 * given twice names its mission twice, so it is ambiguous and matches
 * nothing, and no mission is ever matched twice.
 */
export function matchLaunchesToMissions(
  launches: readonly LaunchLibrary2Launch[],
  missions: readonly MissionListEntry[],
): LaunchMatching {
  const missionsByLink = new Map<string, MissionListEntry[]>();
  for (const mission of missions) {
    const same = missionsByLink.get(mission.link);
    if (same) same.push(mission);
    else missionsByLink.set(mission.link, [mission]);
  }

  // Each launch's addresses, and, for each link on the missions given, the
  // place in `launches` of every launch that names it, whether or not it
  // names others too.
  const named = launches.map((launch) => {
    const byLink = addressesByLink(launch);
    const known = [...byLink.keys()].filter((link) => missionsByLink.has(link));
    return { launch, byLink, known };
  });
  const launchesByLink = new Map<string, number[]>();
  for (const [index, { known }] of named.entries()) {
    for (const link of known) {
      const naming = launchesByLink.get(link);
      if (naming) naming.push(index);
      else launchesByLink.set(link, [index]);
    }
  }
  const idsOf = (indexes: number[]) =>
    indexes.map((index) => named[index]?.launch.id ?? "");

  const matches: LaunchMatch[] = [];
  const unmatchedLaunches: UnmatchedLaunch[] = [];
  for (const [index, { launch, byLink, known }] of named.entries()) {
    const unmatched = (reason: UnmatchedLaunchReason) =>
      unmatchedLaunches.push({ launch, reason });
    const [link, ...otherLinks] = known;
    if (link === undefined) {
      unmatched(
        byLink.size === 0
          ? { kind: "noMissionAddress" }
          : { kind: "noMissionWithLink", links: [...byLink.keys()] },
      );
      continue;
    }
    if (otherLinks.length > 0) {
      unmatched({ kind: "severalMissions", links: known });
      continue;
    }
    const [mission, ...sameLink] = missionsByLink.get(link) ?? [];
    if (mission === undefined) continue; // `known` holds only links on missions.
    if (sameLink.length > 0) {
      unmatched({
        kind: "linkOnSeveralMissions",
        link,
        missions: sameLink.length + 1,
      });
      continue;
    }
    const others = (launchesByLink.get(link) ?? []).filter(
      (other) => other !== index,
    );
    if (others.length > 0) {
      unmatched({
        kind: "missionNamedByOtherLaunches",
        link,
        launchIds: idsOf(others),
      });
      continue;
    }
    matches.push({
      launch,
      mission,
      addresses: byLink.get(link) ?? [],
      addressesNamingNoMission: [...byLink]
        .filter(([other]) => !missionsByLink.has(other))
        .flatMap(([, addresses]) => addresses),
    });
  }

  const matched = new Set(matches.map(({ mission }) => mission));
  const unmatchedMissions: UnmatchedMission[] = [];
  for (const mission of missions) {
    if (matched.has(mission)) continue;
    const naming = launchesByLink.get(mission.link) ?? [];
    const sameLink = missionsByLink.get(mission.link)?.length ?? 1;
    const [onlyIndex] = naming;
    const only = onlyIndex === undefined ? undefined : named[onlyIndex];
    let reason: UnmatchedMissionReason;
    if (only === undefined) reason = { kind: "noLaunch" };
    else if (sameLink > 1)
      reason = {
        kind: "linkOnSeveralMissions",
        missions: sameLink,
        launchIds: idsOf(naming),
      };
    else if (naming.length > 1)
      reason = {
        kind: "severalLaunches",
        launchIds: idsOf(naming),
      };
    else
      reason = {
        kind: "launchNamesOtherMissions",
        launchId: only.launch.id,
        links: only.known.filter((link) => link !== mission.link),
      };
    unmatchedMissions.push({ mission, reason });
  }

  return { matches, unmatchedLaunches, unmatchedMissions };
}
