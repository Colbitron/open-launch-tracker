// A generated mission's name. The rule is made here and nowhere else:
// another rule would change this file alone.
//
// Why a rule is needed: SpaceX's mission list titles 144 of the 208 missions
// swept on 2026-11-14 "Starlink Mission", so its title does not tell them
// apart. Launch Library 2 names each "Starlink Group G-N", which matches
// SpaceX's own link for it, `sl-G-N`. So the name is the Starlink group from
// the link, and SpaceX's title otherwise.
//
// SpaceX also gives two other missions one title, "O3b mPOWER Mission". A
// repeated title keeps SpaceX's title and adds the launch date, such as
// "O3b mPOWER Mission (2025-07-22)".

/**
 * Which rule gave a mission its name: the Starlink group and number in
 * SpaceX's link (`starlink-group-from-link`); SpaceX's title, without
 * white space at its ends (`spacex-title`); or that title with the launch
 * date in UTC, where the title is repeated (`spacex-title-and-launch-date`).
 */
export type MissionNameRule =
  "starlink-group-from-link" | "spacex-title" | "spacex-title-and-launch-date";

export interface MissionName {
  readonly name: string;
  readonly rule: MissionNameRule;
}

const STARLINK_LINK = /^sl-([0-9]+)-([0-9]+)$/;

/**
 * The Starlink group a SpaceX link names, by the naming rule's form
 * `sl-G-N` (`STARLINK_LINK`): 15 for `sl-15-18`. None for any other link,
 * such as `sl-15`, a Starlink launch of 2020 that names no group.
 */
export function starlinkGroupOfLink(link: string): number | undefined {
  const starlink = STARLINK_LINK.exec(link);
  return starlink === null ? undefined : Number(starlink[1]);
}

/**
 * SpaceX's titles that would name two or more of the missions given, each
 * with the links of the missions it would name, each link once, in the
 * order given, so a mission listed twice is not counted against itself. A
 * link `sl-G-N` is named by its group, not its title; any other link counts,
 * one titled "Starlink Mission" among them. A title is taken without white
 * space at its ends, and titles are otherwise compared exactly, so
 * "STARLINK MISSION" is not "Starlink Mission". Give it every mission the
 * generator has: the history runner gives SpaceX's whole mission list.
 */
export function repeatedSpaceXTitles(
  missions: readonly { readonly link: string; readonly title: string }[],
): ReadonlyMap<string, readonly string[]> {
  const byTitle = new Map<string, string[]>();
  for (const { link, title } of missions) {
    const name = missionName(link, title);
    if (name?.rule !== "spacex-title") continue;
    const links = byTitle.get(name.name) ?? [];
    if (!links.includes(link)) byTitle.set(name.name, [...links, link]);
  }
  return new Map([...byTitle].filter(([, links]) => links.length > 1));
}

/**
 * A mission's name, from SpaceX's link for it and the title its mission
 * list gives: "Starlink Group G-N" for a link `sl-G-N`, its numbers as
 * written; otherwise the title, without white space at its ends, and,
 * where `repeated` (from `repeatedSpaceXTitles`) holds that title, its
 * launch date in UTC after it, from T-zero, as in "O3b mPOWER Mission
 * (2025-07-22)". `undefined` where that leaves nothing, since no name is
 * invented.
 */
export function missionName(
  link: string,
  spacexTitle: string,
  repeated?: {
    readonly titles: ReadonlyMap<string, readonly string[]>;
    /** T-zero, written as a record's `tZero.utc` is, such as "2025-07-22T21:12:00Z". */
    readonly tZeroUtc: string;
  },
): MissionName | undefined {
  const starlink = STARLINK_LINK.exec(link);
  if (starlink !== null) {
    const [, group = "", number = ""] = starlink;
    return {
      name: `Starlink Group ${group}-${number}`,
      rule: "starlink-group-from-link",
    };
  }
  const title = spacexTitle.trim();
  if (title === "") return undefined;
  if (repeated?.titles.has(title) !== true) {
    return { name: title, rule: "spacex-title" };
  }
  // A record's tZero.utc begins with its date in UTC; one that does not is
  // refused by the readers, whatever its name.
  return {
    name: `${title} (${repeated.tZeroUtc.slice(0, 10)})`,
    rule: "spacex-title-and-launch-date",
  };
}

/**
 * The names that more than one mission has, each with the links of the
 * missions that have it, in the order given; names are compared exactly.
 * A repeated title has its launch date added, so a name here is one that a
 * title and a date still share, or one a hand gave. Nothing is done to tell
 * them apart: which name each should have is the maintainer's to say.
 */
export function missionsSharingAName(
  missions: readonly { readonly link: string; readonly name: string }[],
): readonly { readonly name: string; readonly links: readonly string[] }[] {
  const byName = new Map<string, string[]>();
  for (const { link, name } of missions) {
    byName.set(name, [...(byName.get(name) ?? []), link]);
  }
  return [...byName]
    .filter(([, links]) => links.length > 1)
    .map(([name, links]) => ({ name, links }));
}
