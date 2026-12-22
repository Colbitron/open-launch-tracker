// Rule 1 of "Launch direction and target orbit" (docs/spec/flight-model.md),
// "Use the most recent similar mission that has measured orbit data: same
// pad and same mission family, such as the same Starlink group.": which
// earlier launch an Upcoming mission takes its launch direction and target
// orbit from. Pure.

import { starlinkGroupOfLink } from "../generating/mission-name";
import type { MeasuredOrbit } from "./measured-orbit";
import type { MissionPlan } from "./mission-plan";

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
  readonly query: "first" | "latest" | "supplemental";
  /**
   * What a Starship flight is compared by, besides its pad and T-zero
   * (`similarStarshipLaunchFor`); absent for every other launch, which
   * a Starship never takes its orbit from.
   */
  readonly starship?: StarshipFlightFacts;
}

/**
 * What rule 1 compares of two Starship flights besides their pad and
 * T-zero, all of which must agree for one to take the other's orbit.
 */
export interface StarshipFlightFacts {
  /** The Starlink group the flight deploys, such as `31` for Starlink Group 31-3 (`starlinkGroupOfLaunchName`). */
  readonly starlinkGroup: number;
  /** SpaceX's mission list's `returnSite`, as written, such as `Mechazilla`. */
  readonly returnSite: string | null;
  /** The events after liftoff, each as `name (vehicle ids)`, sorted, each once (`starshipFlightFacts`). */
  readonly eventsAfterLiftoff: readonly string[];
  /** The ship's `deorbit-burn-start`, in seconds after T-zero, where the timeline gives one. */
  readonly deorbitBurnStartSeconds?: number;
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

/** How far apart two Starship flights' deorbit burns may start, 10 minutes. */
export const STARSHIP_DEORBIT_BURN_TOLERANCE_S = 600;

/** A Starlink group and batch in a launch's name, such as Launch Library 2's `Starlink Group 31-3 (Starship Flight 16)`. */
const STARLINK_BATCH_NAME = /\bStarlink Groups? ([0-9]+)-([0-9]+)\b/u;
/** Any two numbers joined as a group and batch are, with or without the words before them. */
const NUMBER_PAIR = /\b[0-9]+-[0-9]+\b/gu;

/**
 * The Starlink group and batch a launch's name names, such as 31 and 3 for
 * `Starlink Group 31-3 (Starship Flight 16)`, or none, as for a name with a
 * second batch, such as `Starlink Group 31-3 and 15-21`: which batch a
 * flight's orbit is would then be a guess.
 */
export function starlinkBatchOfLaunchName(
  name: string,
): { readonly group: number; readonly batch: number } | undefined {
  const found = STARLINK_BATCH_NAME.exec(name);
  if (found === null || new Set(name.match(NUMBER_PAIR)).size !== 1) {
    return undefined;
  }
  return { group: Number(found[1]), batch: Number(found[2]) };
}

/** The Starlink group of `starlinkBatchOfLaunchName`. */
export function starlinkGroupOfLaunchName(name: string): number | undefined {
  return starlinkBatchOfLaunchName(name)?.group;
}

/** A Starship flight's facts for rule 1, from its plan, its Starlink group and its return site. */
export function starshipFlightFacts(
  plan: {
    readonly events: readonly Pick<
      MissionPlan["events"][number],
      "name" | "vehicleIds" | "missionClockSeconds"
    >[];
  },
  starlinkGroup: number,
  returnSite: string | null,
): StarshipFlightFacts {
  const after = plan.events.filter(
    ({ missionClockSeconds }) => missionClockSeconds > 0,
  );
  const deorbit = after.find(
    ({ name, vehicleIds }) =>
      name === "deorbit-burn-start" && vehicleIds.includes("ship"),
  );
  return {
    starlinkGroup,
    returnSite,
    eventsAfterLiftoff: [
      ...new Set(
        after.map(
          ({ name, vehicleIds }) => `${name} (${vehicleIds.join(", ")})`,
        ),
      ),
    ].sort(),
    ...(deorbit === undefined
      ? {}
      : { deorbitBurnStartSeconds: deorbit.missionClockSeconds }),
  };
}

/** The Starship flight rule 1 looked at, and whether it matched or why not. */
export type StarshipSimilarLaunch =
  | { readonly kind: "match"; readonly launch: LaunchWithMeasuredOrbit }
  | {
      readonly kind: "different";
      readonly launch: LaunchWithMeasuredOrbit;
      /** Each way it differs, in words. */
      readonly differences: readonly string[];
    };

/**
 * Rule 1 for a Starship: of the earlier Starship flights with a measured
 * orbit (`starship` given), from the same pad, whose T-zero is before the
 * mission's by at most `SIMILAR_LAUNCH_MAX_AGE_MS`, the newest; it is a
 * match only where it also deploys the same Starlink group, has the same
 * `returnSite`, the same events after liftoff, and a deorbit burn that
 * starts within `STARSHIP_DEORBIT_BURN_TOLERANCE_S` of the mission's (or
 * neither has one). Otherwise it is returned with every difference, and
 * the mission is left to rule 3; an older flight is never taken over a
 * newer one that differs, since the newest shows how SpaceX flies now.
 * None where no flight qualifies.
 */
export function similarStarshipLaunchFor(
  mission: MissionForSimilarLaunch & { readonly starship: StarshipFlightFacts },
  launches: readonly LaunchWithMeasuredOrbit[],
): StarshipSimilarLaunch | undefined {
  let newest: LaunchWithMeasuredOrbit | undefined;
  for (const launch of launches) {
    const ageMs = mission.tZeroMs - launch.tZeroMs;
    if (
      launch.starship !== undefined &&
      launch.spacexLink !== mission.spacexLink &&
      launch.padSiteId === mission.padSiteId &&
      ageMs > 0 &&
      ageMs <= SIMILAR_LAUNCH_MAX_AGE_MS &&
      (newest === undefined || launch.tZeroMs > newest.tZeroMs)
    ) {
      newest = launch;
    }
  }
  if (newest?.starship === undefined) return undefined;
  const ours = mission.starship;
  const theirs = newest.starship;
  const differences: string[] = [];
  if (ours.starlinkGroup !== theirs.starlinkGroup) {
    differences.push(
      `it deploys Starlink Group ${String(theirs.starlinkGroup)}, not ${String(ours.starlinkGroup)}`,
    );
  }
  if (ours.returnSite !== theirs.returnSite) {
    differences.push(
      `SpaceX's return site for it is ${JSON.stringify(theirs.returnSite)}, not ${JSON.stringify(ours.returnSite)}`,
    );
  }
  const only = (a: readonly string[], b: readonly string[]) =>
    a.filter((event) => !b.includes(event));
  const missing = only(ours.eventsAfterLiftoff, theirs.eventsAfterLiftoff);
  const extra = only(theirs.eventsAfterLiftoff, ours.eventsAfterLiftoff);
  if (missing.length > 0 || extra.length > 0) {
    differences.push(
      `its events after liftoff differ${missing.length === 0 ? "" : `: it has no ${missing.join(", ")}`}${extra.length === 0 ? "" : `${missing.length === 0 ? ":" : ";"} it has ${extra.join(", ")}, which this mission has not`}`,
    );
  }
  const a = ours.deorbitBurnStartSeconds;
  const b = theirs.deorbitBurnStartSeconds;
  if ((a === undefined) !== (b === undefined)) {
    differences.push(
      a === undefined
        ? "its timeline gives a deorbit burn, which this mission's does not"
        : "its timeline gives no deorbit burn, which this mission's does",
    );
  } else if (
    a !== undefined &&
    b !== undefined &&
    Math.abs(a - b) > STARSHIP_DEORBIT_BURN_TOLERANCE_S
  ) {
    differences.push(
      `its deorbit burn starts ${String(Math.abs(a - b))} s from this mission's, more than ${String(STARSHIP_DEORBIT_BURN_TOLERANCE_S / 60)} minutes`,
    );
  }
  return differences.length === 0
    ? { kind: "match", launch: newest }
    : { kind: "different", launch: newest, differences };
}
