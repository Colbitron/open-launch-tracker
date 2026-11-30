import type { LifecycleState } from "../lifecycle-state";

/**
 * One mission as the home page lists it. The home page shows "one mission on
 * the globe, with lists of Upcoming, Active and Ended missions. The globe
 * shows a mission that is in its live window if there is one (the one
 * nearest its T-zero if there are several), and otherwise the next Upcoming
 * mission" (site.md). Each field is what that needs without opening the
 * mission's own files, and the rocket, the launch site and whether the
 * mission is reviewed let a page filter and sort every mission the same
 * way.
 *
 * The list repeats a few facts from each mission's own files, and the
 * rocket from its record, because it is their index. A mission's page
 * reads its own files and not these copies.
 */
export interface MissionListEntry {
  /** The mission's identity, as in its mission file. */
  readonly missionId: string;
  /** The mission's name, to list it, as in its mission file. */
  readonly name: string;
  /** To place it in the Upcoming, Active or Ended list, as in its status file. */
  readonly lifecycleState: LifecycleState;
  /**
   * T-zero, in UTC milliseconds since the Unix epoch, as in its status file,
   * to order the lists, to find the next Upcoming mission, and to find
   * where its live window starts, an hour before. Absent while an Upcoming
   * mission has none.
   */
  readonly tZeroMs?: number;
  /**
   * The mission-clock time at which its live window ends: the last planned
   * event of its boosters, stages and ships (GLOSSARY.md, "Live window"),
   * which the page could otherwise find only in the mission's own files.
   * Present exactly when the mission has a T-zero and is not Ended.
   */
  readonly liveWindowEndMissionClockSeconds?: number;
  /**
   * Where the mission's mission file is, relative to the root of the
   * published area.
   */
  readonly missionFile: string;
  /**
   * The mission's rocket, by the name its mission record gives it, such as
   * "Falcon 9" or "SLS Block 1" (GLOSSARY.md, "Rocket").
   *
   * `rocket`, `launchSite` and `reviewed` come together or not at all. An
   * entry written before the list carried them has none of the three, and
   * says nothing about them: not that the mission is reviewed, nor that it
   * is not.
   */
  readonly rocket?: { readonly name: string };
  /**
   * The mission's launch site, by name, as in its mission file, such as
   * "Starbase Pad 2" (GLOSSARY.md, "Launch site"). With `rocket`.
   */
  readonly launchSite?: { readonly name: string };
  /**
   * Whether the mission has been reviewed, as in its mission file
   * (GLOSSARY.md, "Reviewed"): false for every mission generated
   * automatically. With `rocket`.
   */
  readonly reviewed?: boolean;
}

/** The mission list: every mission the site shows, in no particular order. */
export interface MissionList {
  readonly missions: readonly MissionListEntry[];
}
