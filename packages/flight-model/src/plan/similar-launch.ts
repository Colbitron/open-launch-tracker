// Rule 1 of "Launch direction and target orbit" (docs/spec/flight-model.md),
// "Use the most recent similar mission that has measured orbit data: same
// pad and same mission family, such as the same Starlink group.": which
// earlier launch an Upcoming mission takes its launch direction and target
// orbit from. Pure.

import { starlinkGroupOfLink } from "../generating/mission-name";
import type { MeasuredOrbit } from "./measured-orbit";

/**
 * How long before an Upcoming mission's T-zero a similar launch may have
 * flown, 90 days, inclusive.
 */
export const SIMILAR_LAUNCH_MAX_AGE_MS = 90 * 86_400_000;

/** An earlier launch with measured orbit data, and the facts that name it. */
export interface LaunchWithMeasuredOrbit {
  /** The mission's name, as the naming rule gives it, such as `Starlink Group 15-18`. */
  readonly name: string;
  /** SpaceX's link for the mission, such as `sl-15-18`. */
  readonly spacexLink: string;
  /** The launch's T-zero, as a UTC instant in milliseconds since the Unix epoch. */
  readonly tZeroMs: number;
  /** Its pad, by its id in data/sites.json, such as `slc-4e`. */
  readonly padSiteId: string;
  /** The orbit measured for it (`measuredOrbitFromElementSets`). */
  readonly measured: MeasuredOrbit;
  /**
   * Which of CelesTrak's GP queries gave the sets it was measured from: each
   * payload's first (`gp-first.php`) or latest (`gp.php`). Rule 1 takes only
   * first sets, which are near insertion.
   */
  readonly query: "first" | "latest";
}

/** What rule 1 needs to know of the Upcoming mission. */
export interface MissionForSimilarLaunch {
  readonly spacexLink: string;
  readonly padSiteId: string;
  readonly tZeroMs: number;
}

/**
 * The similar launch an Upcoming mission takes its orbit from, or none:
 * same pad and same Starlink group number (for example Group 15 from
 * SLC-4E), the newest such launch with orbit data, no older than 90 days,
 * and Starlink groups only at first. Of the launches
 * whose SpaceX link names the same Starlink group as the mission's
 * (`starlinkGroupOfLink`, so `sl-15-18` is Group 15), from the same pad,
 * whose T-zero is before the mission's by at most
 * `SIMILAR_LAUNCH_MAX_AGE_MS`, the one with the latest T-zero; the first
 * given of those with the same T-zero. None for a mission whose link names
 * no Starlink group. The mission itself, by its link, is never its own
 * similar launch.
 *
 * No table row is needed: the group is read from the link.
 */
export function similarLaunchFor(
  mission: MissionForSimilarLaunch,
  launches: readonly LaunchWithMeasuredOrbit[],
): LaunchWithMeasuredOrbit | undefined {
  const group = starlinkGroupOfLink(mission.spacexLink);
  if (group === undefined) return undefined;
  let newest: { launch: LaunchWithMeasuredOrbit; tZeroMs: number } | undefined;
  for (const launch of launches) {
    const { tZeroMs } = launch;
    const ageMs = mission.tZeroMs - tZeroMs;
    if (
      launch.spacexLink !== mission.spacexLink &&
      starlinkGroupOfLink(launch.spacexLink) === group &&
      launch.padSiteId === mission.padSiteId &&
      ageMs > 0 &&
      ageMs <= SIMILAR_LAUNCH_MAX_AGE_MS &&
      (newest === undefined || tZeroMs > newest.tZeroMs)
    ) {
      newest = { launch, tZeroMs };
    }
  }
  return newest?.launch;
}
