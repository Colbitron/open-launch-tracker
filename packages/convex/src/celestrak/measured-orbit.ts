/**
 * One launch's measured orbit, as the CelesTrak job keeps it for rule 1 of
 * "Launch direction and target orbit" (docs/spec/flight-model.md): the
 * flight model's `measuredOrbitFromElementSets` over the launch's first
 * element sets, with what names the launch for `similarLaunchFor`: its
 * T-zero, its SpaceX link, its name by the naming rule and its pad. Pure;
 * convex/celestrakRecords.ts reads the rows and keeps what this returns.
 */
import {
  measuredOrbitFromElementSets,
  missionName,
  starlinkGroupOfLink,
  type LaunchWithMeasuredOrbit,
  type SpaceXSiteNames,
} from "@open-launch-tracker/flight-model";
import type { LaunchLibrary2Launch } from "../launch-library-2";
import { missionLinkOf } from "../launch-matching";
import type { MissionListEntry } from "../spacex";
import type { OfficialElementSet } from "./orbit-data";

/** The orbit `measuredOrbitFromElementSets` gives, in plain numbers, as stored. */
export interface StoredOrbitMeasurement {
  launchDesignator: string;
  perigeeAltitudeM: number;
  apogeeAltitudeM: number;
  inclinationRad: number;
  ascendingNodeRightAscensionRad: number;
  epochMs: number;
  elementSetCount: number;
}

/** One launch's measured orbit document (`celestrakMeasuredOrbits`). */
export interface StoredMeasuredOrbit {
  /** The launch designator asked by, `yyyy-nnn`. */
  designator: string;
  /** The Launch Library 2 launch the designator came from. */
  launchId: string;
  /** The GP query of the sets it is over: only each payload's first. */
  query: "first";
  /**
   * The launch's T-zero, Launch Library 2's `net` as stored when the
   * document was made, or, where the launch is no longer stored, the one
   * the launch's query recorded when it was asked.
   */
  tZeroMs: number;
  /** SpaceX's link for the launch's mission, `null` where none is found. */
  spacexLink: string | null;
  /** The mission's name by the naming rule (`missionName`), `null` where no link is found. */
  name: string | null;
  /** Its pad, by its id in data/sites.json, `null` where none is found. */
  padSiteId: string | null;
  /** The orbit measured, `null` where the sets give none. */
  measured: StoredOrbitMeasurement | null;
  /** Why rule 1 cannot use it, in words; `null` where it can. */
  notUsable: string | null;
}

/**
 * A Starship flight's orbit from SpaceX's post-deployment figures, as the
 * in-flight upgrade keeps it (`celestrakStarshipOrbits`), with what rule 1
 * compares a Starship by. Kept apart from the job's documents, so that
 * the job's table is as it was.
 */
export interface StoredStarshipOrbit {
  /**
   * The flight's launch designator, `yyyy-nnn`, as Launch Library 2 gives
   * it, never the one the figures carry, which may be provisional.
   */
  designator: string;
  /** The flight's Launch Library 2 launch, which the document is kept by. */
  launchId: string;
  tZeroMs: number;
  spacexLink: string;
  name: string;
  padSiteId: string;
  /** The supplemental file the sets came from, such as `starlink-g31-3`. */
  supplementalFile: string;
  measured: NonNullable<StoredMeasuredOrbit["measured"]>;
  starship: StoredStarshipFacts;
}

/**
 * A measured orbit as the generation job and the publisher take it: the
 * job's document (`first`), or a Starship's from SpaceX's figures
 * (`supplemental`, with its file); a Starship's carries its facts, and
 * takes the official first sets' orbit once the job has measured one.
 */
export type MeasuredOrbitForRule1 = Omit<StoredMeasuredOrbit, "query"> & {
  query: "first" | "supplemental";
  supplementalFile?: string;
  starship?: StoredStarshipFacts;
};

/**
 * A Starship flight's orbit for rule 1 and the publisher: SpaceX's figures,
 * or, where the job has the launch's official first sets' orbit, that
 * orbit, with the flight's facts either way.
 */
export function starshipMeasuredOrbit(
  kept: StoredStarshipOrbit,
  official: StoredMeasuredOrbit | null,
): MeasuredOrbitForRule1 {
  const base = {
    designator: kept.designator,
    launchId: kept.launchId,
    tZeroMs: kept.tZeroMs,
    spacexLink: kept.spacexLink,
    name: kept.name,
    padSiteId: kept.padSiteId,
    notUsable: null,
    starship: kept.starship,
  };
  return official?.measured == null
    ? {
        ...base,
        query: "supplemental",
        supplementalFile: kept.supplementalFile,
        measured: kept.measured,
      }
    : { ...base, query: "first", measured: official.measured };
}

/** A Starship flight's facts for rule 1 (the flight model's `StarshipFlightFacts`), as stored. */
export interface StoredStarshipFacts {
  starlinkGroup: number;
  returnSite: string | null;
  eventsAfterLiftoff: string[];
  deorbitBurnStartSeconds?: number;
}

/**
 * The one SpaceX link a launch's SpaceX mission pages name
 * (`missionLinkOf`, as `matchLaunchesToMissions` reads them), or why there
 * is none.
 */
export function spacexLinkOfLaunch(
  launch: LaunchLibrary2Launch,
): { link: string } | { problem: string } {
  const links = [
    ...new Set(
      [...launch.spaceXInfoUrls, ...launch.spaceXUpdateUrls].flatMap(
        (address) => {
          const link = missionLinkOf(address);
          return link === undefined ? [] : [link];
        },
      ),
    ),
  ];
  const [link, ...others] = links;
  if (link === undefined) {
    return {
      problem: "Launch Library 2's launch names no SpaceX mission page",
    };
  }
  if (others.length > 0) {
    return {
      problem: `Launch Library 2's launch names several SpaceX missions (${links.join(", ")})`,
    };
  }
  return { link };
}

/**
 * The measured orbit document of a launch, from its stored Launch Library 2
 * launch, the entries of SpaceX's stored mission list with the link that
 * launch names (listed or not, as the matching takes them), and its stored
 * element sets marked `first`. The caller passes only first rows: latest
 * rows, from long after insertion, never enter it.
 *
 * - The link is the one SpaceX mission page the launch names
 *   (`spacexLinkOfLaunch`), on exactly one stored entry of the list.
 * - The pad is that entry's `launchSite`, by data/spacex-site-names.json,
 *   the step the generation job takes for an Upcoming mission's pad
 *   (`assembleMissionRecord`), so that a similar launch's pad and the
 *   mission's are found alike. Launch Library 2's pad name, such as "Space
 *   Launch Complex 4E", is no name data/sites.json gives, so it is not used.
 * - The name is the naming rule's (`missionName`) from the link and the
 *   entry's title, such as "Starlink Group 15-18" for `sl-15-18`.
 * - The T-zero is the launch's `net`, which Launch Library 2 gives as the
 *   liftoff once the launch has flown.
 * - The orbit is `measuredOrbitFromElementSets` over the first sets, the
 *   payloads by name as Starlink satellites where the link names a Starlink
 *   group.
 *
 * Whatever is not found is `null`, with `notUsable` saying why; rule 1 uses
 * only a document with all of them. The generation job also uses one only
 * where its own matching pairs the launch with the link, so a launch whose
 * link another launch names too is not used.
 */
export function measuredOrbitDocument({
  designator,
  launchId,
  queriedTZeroMs,
  launch,
  listEntries,
  firstSets,
  siteNames,
}: {
  designator: string;
  launchId: string;
  /** The T-zero the launch's query recorded (`celestrakLaunchQueries.scheduledTZeroMs`). */
  queriedTZeroMs: number;
  launch: LaunchLibrary2Launch | null;
  listEntries: readonly MissionListEntry[];
  firstSets: readonly OfficialElementSet[];
  siteNames: SpaceXSiteNames;
}): StoredMeasuredOrbit {
  const problems: string[] = [];
  let spacexLink: string | null = null;
  let name: string | null = null;
  let padSiteId: string | null = null;
  if (launch === null) {
    problems.push(`Launch Library 2's launch ${launchId} is not stored`);
  } else {
    const found = spacexLinkOfLaunch(launch);
    if ("problem" in found) {
      problems.push(found.problem);
    } else {
      const [entry, ...others] = listEntries;
      if (entry === undefined) {
        problems.push(
          `SpaceX's stored mission list has no entry with the link "${found.link}"`,
        );
      } else if (others.length > 0) {
        problems.push(
          `SpaceX's stored mission list has ${String(listEntries.length)} entries with the link "${found.link}"`,
        );
      } else {
        spacexLink = found.link;
        name = missionName(found.link, entry.title)?.name ?? null;
        if (name === null) {
          problems.push(
            `the naming rule gives no name for "${found.link}", whose title is empty`,
          );
        }
        const site = entry.launchSite ?? "";
        padSiteId = siteNames.siteIds.get(site) ?? null;
        if (padSiteId === null) {
          problems.push(
            `SpaceX's launch site for "${found.link}", ${JSON.stringify(site)}, names no site in data/spacex-site-names.json`,
          );
        }
      }
    }
  }
  return documentOf({
    designator,
    launchId,
    tZeroMs: launch?.scheduledTZeroMs ?? queriedTZeroMs,
    spacexLink,
    name,
    padSiteId,
    firstSets,
    problems,
  });
}

/**
 * The measured orbit document of a launch asked about for a mission's own
 * record (`celestrakRecords:beforeFetchForMission`), such as sl-10-42's,
 * whose launch is not stored from Launch Library 2: its link is the
 * mission's id, its name the record's title, its pad the record's launch
 * site and its T-zero the record's, as the record gives them, with the
 * orbit `measuredOrbitDocument` takes from the first sets alike.
 */
export function measuredOrbitDocumentOfRecord({
  designator,
  launchId,
  mission,
  firstSets,
}: {
  designator: string;
  /** The Launch Library 2 launch the record names its designator for. */
  launchId: string;
  mission: {
    missionId: string;
    title: string;
    padSiteId: string;
    tZeroMs: number;
  };
  firstSets: readonly OfficialElementSet[];
}): StoredMeasuredOrbit {
  return documentOf({
    designator,
    launchId,
    tZeroMs: mission.tZeroMs,
    spacexLink: mission.missionId,
    name: mission.title,
    padSiteId: mission.padSiteId,
    firstSets,
    problems: [],
  });
}

/** The document, with the orbit measured over the first sets and every problem found said in `notUsable`. */
function documentOf({
  designator,
  launchId,
  tZeroMs,
  spacexLink,
  name,
  padSiteId,
  firstSets,
  problems,
}: {
  designator: string;
  launchId: string;
  tZeroMs: number;
  spacexLink: string | null;
  name: string | null;
  padSiteId: string | null;
  firstSets: readonly OfficialElementSet[];
  problems: string[];
}): StoredMeasuredOrbit {
  const summary = measuredOrbitFromElementSets(firstSets, {
    starlink:
      spacexLink !== null && starlinkGroupOfLink(spacexLink) !== undefined,
  });
  let measured: StoredOrbitMeasurement | null = null;
  if (summary.kind === "measured") {
    const { orbit, ...rest } = summary.measured;
    measured = {
      launchDesignator: rest.launchDesignator,
      perigeeAltitudeM: orbit.perigeeAltitudeM,
      apogeeAltitudeM: orbit.apogeeAltitudeM,
      inclinationRad: orbit.inclinationRad,
      ascendingNodeRightAscensionRad: rest.ascendingNodeRightAscensionRad,
      epochMs: rest.epochMs,
      elementSetCount: rest.elementSetCount,
    };
  } else {
    problems.push(
      firstSets.length === 0
        ? "no first element set of the launch is stored"
        : summary.reason === "no-payload-sets"
          ? "none of its first element sets is a payload's that can be used"
          : "its payloads' first element sets are not all of one launch",
    );
  }
  return {
    designator,
    launchId,
    query: "first",
    tZeroMs,
    spacexLink,
    name,
    padSiteId,
    measured,
    notUsable: problems.length === 0 ? null : `${problems.join("; ")}.`,
  };
}

/** The document as rule 1 takes it (`LaunchWithMeasuredOrbit`), or `undefined` where it cannot. */
export function launchWithMeasuredOrbitOf(
  document: MeasuredOrbitForRule1,
): LaunchWithMeasuredOrbit | undefined {
  const { spacexLink, name, padSiteId, measured, tZeroMs } = document;
  if (
    spacexLink === null ||
    name === null ||
    padSiteId === null ||
    measured === null
  ) {
    return undefined;
  }
  return {
    name,
    spacexLink,
    padSiteId,
    tZeroMs,
    query: document.query,
    ...(document.starship === undefined
      ? {}
      : {
          starship: {
            ...document.starship,
            eventsAfterLiftoff: [...document.starship.eventsAfterLiftoff],
          },
        }),
    measured: {
      launchDesignator: measured.launchDesignator,
      orbit: {
        perigeeAltitudeM: measured.perigeeAltitudeM,
        apogeeAltitudeM: measured.apogeeAltitudeM,
        inclinationRad: measured.inclinationRad,
      },
      ascendingNodeRightAscensionRad: measured.ascendingNodeRightAscensionRad,
      epochMs: measured.epochMs,
      elementSetCount: measured.elementSetCount,
    },
  };
}
