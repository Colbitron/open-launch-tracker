/**
 * The data folder, as the publisher reads it for now: each file it needs
 * imported by name as JSON, which Convex's bundler follows out of this
 * package and inlines. So the data reaches a
 * deployment only with a push of the functions, and a new mission record
 * or vehicle profile needs its import line below.
 *
 * The missions the publisher can publish are the hand-written records in
 * data/missions/, read with the flight-model library's own readers, as the
 * site's build reads them (packages/site/published-files.ts). The
 * generation job (convex/generation.ts) reads the files it needs from here
 * too: the event names, the sites, SpaceX's site names, the overlays, the
 * tables of usual launch directions, known orbits and typical droneship
 * positions and the vehicle profiles, for rules 1 to 3 of "Launch
 * direction and target orbit", and, to know which missions to leave alone,
 * the hand-written records' ids. The CelesTrak job reads the sites and
 * SpaceX's site names, for the pad of a launch whose orbit it measures. A
 * new overlay needs its import line below, and so does a new file of
 * Tracked positions (data/tracked-positions/), which the publisher gives
 * the library with its mission's record.
 */
import {
  correctOrbitFromMeasurement,
  readBodyPositions,
  readLaunchDesignator,
  readDroneshipPositions,
  readEventCatalog,
  readEventWordings,
  readKnownOrbits,
  readMissionDisplay,
  readMissionOverlay,
  readMissionPlan,
  readSites,
  readSpaceXSiteNames,
  readTrackedPositions,
  readUsualLaunchDirections,
  readVehicleProfile,
  vehicleProfileFor,
  type BodyPositions,
  type EventCatalog,
  type DroneshipPositionTable,
  type EventWordings,
  type KnownOrbitTable,
  type MissionOverlay,
  type MissionToPublish,
  type SiteCatalog,
  type SpaceXSiteNames,
  type TrackedPositions,
  type UsualLaunchDirectionTable,
  type VehicleProfile,
  layOwnPostDeploymentOrbit,
} from "@open-launch-tracker/flight-model";
import droneshipPositions from "../../../../data/droneship-positions.json";
import eventNames from "../../../../data/event-names.json";
import knownOrbits from "../../../../data/known-orbits.json";
import artemisI from "../../../../data/missions/artemis-i.json";
import artemisIi from "../../../../data/missions/artemis-ii.json";
import nrol97 from "../../../../data/missions/nrol97.json";
import roman from "../../../../data/missions/roman.json";
import sl1042 from "../../../../data/missions/sl-10-42.json";
import starshipFlight15 from "../../../../data/missions/starship-flight-15.json";
import starshipFlight16 from "../../../../data/missions/starship-flight-16.json";
import bodyArtemisI from "../../../../data/body-positions/artemis-i.json";
import bodyArtemisIi from "../../../../data/body-positions/artemis-ii.json";
import bodyNrol97 from "../../../../data/body-positions/nrol97.json";
import bodyRoman from "../../../../data/body-positions/roman.json";
import bodySl1042 from "../../../../data/body-positions/sl-10-42.json";
import bodyStarshipFlight15 from "../../../../data/body-positions/starship-flight-15.json";
import trackedArtemisI from "../../../../data/tracked-positions/artemis-i.json";
import trackedArtemisIi from "../../../../data/tracked-positions/artemis-ii.json";
import trackedRoman from "../../../../data/tracked-positions/roman.json";
import overlaySl1017 from "../../../../data/overlays/sl-10-17.json";
import overlaySl1035 from "../../../../data/overlays/sl-10-35.json";
import overlaySl686 from "../../../../data/overlays/sl-6-86.json";
import settings from "../../../../data/settings.json";
import sites from "../../../../data/sites.json";
import spacexSiteNames from "../../../../data/spacex-site-names.json";
import usualLaunchDirections from "../../../../data/usual-launch-directions.json";
import falcon9Droneship from "../../../../data/vehicle-profiles/falcon-9-droneship.json";
import falconHeavyEarthDeparture from "../../../../data/vehicle-profiles/falcon-heavy-earth-departure.json";
import falconHeavy from "../../../../data/vehicle-profiles/falcon-heavy.json";
import slsBlock1HighEarthOrbit from "../../../../data/vehicle-profiles/sls-block-1-high-earth-orbit.json";
import slsBlock1TransLunarInjection from "../../../../data/vehicle-profiles/sls-block-1-trans-lunar-injection.json";
import starshipBothStagesCaught from "../../../../data/vehicle-profiles/starship-both-stages-caught.json";

/** Each mission record of data/missions/, by the name of its file, which is its mission id. */
const MISSION_RECORDS: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ["artemis-i", artemisI],
  ["artemis-ii", artemisIi],
  ["nrol97", nrol97],
  ["roman", roman],
  ["sl-10-42", sl1042],
  ["starship-flight-15", starshipFlight15],
  ["starship-flight-16", starshipFlight16],
]);

/** Each vehicle profile of data/vehicle-profiles/, by the name of its file. */
const PROFILE_FILES: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ["falcon-9-droneship", falcon9Droneship],
  ["falcon-heavy", falconHeavy],
  ["falcon-heavy-earth-departure", falconHeavyEarthDeparture],
  ["sls-block-1-high-earth-orbit", slsBlock1HighEarthOrbit],
  ["sls-block-1-trans-lunar-injection", slsBlock1TransLunarInjection],
  ["starship-both-stages-caught", starshipBothStagesCaught],
]);
const PROFILES: readonly unknown[] = [...PROFILE_FILES.values()];

/**
 * Each overlay of data/overlays/, by the name of its file, which is its
 * mission id: the hand facts a person lays over a generated record.
 */
const OVERLAYS: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ["sl-10-17", overlaySl1017],
  ["sl-10-35", overlaySl1035],
  ["sl-6-86", overlaySl686],
]);

/**
 * Each file of data/tracked-positions/, by the name of its file, which is
 * its mission id: the Tracked positions of the mission's followed payload,
 * written by a command from NASA/JPL Horizons' tables or NASA's as-flown
 * file.
 */
const TRACKED_POSITIONS: ReadonlyMap<string, unknown> = new Map<
  string,
  unknown
>([
  ["artemis-i", trackedArtemisI],
  ["artemis-ii", trackedArtemisIi],
  ["roman", trackedRoman],
]);

/**
 * Each file of data/body-positions/, by the name of its file, which is its
 * mission id: the Moon's positions over the mission, written by a command
 * from NASA/JPL Horizons' table of the Moon, one for every mission record.
 */
const BODY_POSITIONS: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ["artemis-i", bodyArtemisI],
  ["artemis-ii", bodyArtemisIi],
  ["nrol97", bodyNrol97],
  ["roman", bodyRoman],
  ["sl-10-42", bodySl1042],
  ["starship-flight-15", bodyStarshipFlight15],
]);

/**
 * data/settings.json, parsed and not yet read. Convex publishes with the
 * table of mission settings, not with this (convex/missionSettings.ts):
 * the file is what the site's own build applies, until that build stops
 * publishing, and it is read here only to seed the table, to check the
 * two agree, and for the dry run, which makes the files as that build
 * does.
 */
export const SETTINGS_FILE: unknown = settings;

/**
 * The files of each folder this module imports file by file, without
 * `.json`, so that a test can hold them to the folders' listings: a file
 * added without its import line here is otherwise silently left out.
 */
export function importedDataFiles(): {
  missions: string[];
  overlays: string[];
  trackedPositions: string[];
  bodyPositions: string[];
  vehicleProfiles: string[];
} {
  return {
    missions: [...MISSION_RECORDS.keys()].sort(),
    overlays: [...OVERLAYS.keys()].sort(),
    trackedPositions: [...TRACKED_POSITIONS.keys()].sort(),
    bodyPositions: [...BODY_POSITIONS.keys()].sort(),
    vehicleProfiles: [...PROFILE_FILES.keys()].sort(),
  };
}

/** The mission ids of data/missions/, in order. */
export function missionIdsOfDataFolder(): string[] {
  return [...MISSION_RECORDS.keys()].sort();
}

/** What the data folder holds for one mission. */
export interface FromDataFolder {
  /** What the library is given, without the maintainer's settings entry, which the caller adds. */
  input: MissionToPublish;
  /**
   * The data its trajectories are built from, as text: the mission record,
   * the vehicle profile chosen for it, if any, the event names and the
   * sites, and its Tracked positions where it has a file of them, as the
   * data folder holds them, before any reader of the library has read
   * them. Two publishes with the same text had the same
   * data, so a trajectory that differs between them was changed by the
   * library, not by data that arrived (`decideRevisions`). Any new input
   * to the build must be added to it, or a change to that input would
   * read as no new data. The event names and the sites are in it whole.
   */
  data: string;
}

/**
 * What the data folder holds for the mission, read by the library's
 * readers; or `null` when data/missions/ has no record for it. Throws what
 * the readers throw for data they refuse: a `MalformedTrajectoriesError`
 * with its path, or a `PublishingError` for a profile that cannot be
 * chosen.
 */
export function fromDataFolder(
  missionId: string,
  trackedInstead?: TrackedInstead,
  bodyInstead?: BodyInstead,
): FromDataFolder | null {
  const record = MISSION_RECORDS.get(missionId);
  if (record === undefined) return null;
  // The file of Tracked positions joins the data hashed last, and only
  // where there is one, so that the data of a mission without one is as it
  // was; the file of the Moon's positions after it, in the same way. Where
  // the Horizons job's positions are used instead, their text takes the
  // file's place, for the payload's and the Moon's alike.
  const fileJson = TRACKED_POSITIONS.get(missionId);
  const trackedJson =
    trackedInstead === undefined || fileJson === undefined
      ? fileJson
      : trackedInstead.text;
  const bodyFileJson = BODY_POSITIONS.get(missionId);
  const bodyJson =
    bodyInstead === undefined || bodyFileJson === undefined
      ? bodyFileJson
      : bodyInstead.text;
  const read = fromRecord(
    missionId,
    record,
    `data/missions/${missionId}.json`,
    [
      ...(trackedJson === undefined ? [] : [trackedJson]),
      ...(bodyJson === undefined ? [] : [bodyJson]),
    ],
  );
  // Each named after its mission, as the site's build checks too.
  const fromFile =
    fileJson === undefined ? undefined : readTrackedPositions(fileJson);
  const trackedPositions =
    trackedInstead === undefined || fromFile === undefined
      ? fromFile
      : trackedInstead.positions(fromFile);
  if (
    trackedPositions !== undefined &&
    trackedPositions.missionId !== missionId
  ) {
    throw new Error(
      `data/tracked-positions/${missionId}.json holds the Tracked positions of mission "${trackedPositions.missionId}"; it is named after its mission`,
    );
  }
  const bodyFromFile =
    bodyFileJson === undefined ? undefined : readBodyPositions(bodyFileJson);
  const bodyPositions =
    bodyInstead === undefined || bodyFromFile === undefined
      ? bodyFromFile
      : bodyInstead.positions(bodyFromFile);
  if (bodyPositions !== undefined && bodyPositions.missionId !== missionId) {
    throw new Error(
      `data/body-positions/${missionId}.json holds the positions of the ${bodyPositions.bodyId} over mission "${bodyPositions.missionId}"; it is named after its mission`,
    );
  }
  return {
    ...read,
    input: {
      ...read.input,
      ...(trackedPositions === undefined ? {} : { trackedPositions }),
      ...(bodyPositions === undefined ? {} : { bodyPositions }),
    },
  };
}

/**
 * The Horizons job's Tracked positions of a mission, used in place of its
 * file in data/tracked-positions/ (convex/publisher.ts): its text, which
 * the data hashed holds in the file's place, and the positions, made from
 * the file's, whose mission, payload and Earth orientation they keep.
 */
export interface TrackedInstead {
  text: string;
  positions: (fromFile: TrackedPositions) => TrackedPositions;
}

/**
 * The Horizons job's positions of the Moon over a mission, used in place of
 * its file in data/body-positions/ (convex/publisher.ts): their text, which
 * the data hashed holds in the file's place, and the positions, made from
 * the file's, whose mission, body and Earth orientation they keep.
 */
export interface BodyInstead {
  text: string;
  positions: (fromFile: BodyPositions) => BodyPositions;
}

/**
 * What the data folder's file of the Moon's positions over a mission says
 * of its table, as the Horizons job compares it (src/horizons/refresh.ts,
 * `moonWanted`): its last state, and when its tables were fetched, the
 * latest of them; with the positions, read. `null` for a mission with no
 * such file.
 */
export function moonOfDataFolder(missionId: string): {
  endMs: number;
  fetchedAtMs: number;
  positions: BodyPositions;
} | null {
  const json = BODY_POSITIONS.get(missionId);
  if (json === undefined) return null;
  const positions = readBodyPositions(json);
  // The table and any that carried it on (ephemeris.extendedBy): the
  // latest of their fetches.
  const ephemeris = (
    json as {
      ephemeris?: { fetched?: unknown; extendedBy?: { fetched?: unknown }[] };
    }
  ).ephemeris;
  const last = positions.states.at(-1);
  const fetchedAtMs = Math.max(
    ...[
      ephemeris?.fetched,
      ...(ephemeris?.extendedBy ?? []).map((one) => one.fetched),
    ].map((fetched) =>
      typeof fetched === "string" ? Date.parse(fetched) : Number.NaN,
    ),
  );
  if (Number.isNaN(fetchedAtMs) || last === undefined) {
    throw new Error(
      `data/body-positions/${missionId}.json does not say when its table was fetched (ephemeris.fetched)`,
    );
  }
  return { endMs: last.instantMs, fetchedAtMs, positions };
}

/**
 * What the data folder's file of a mission's Tracked positions says of the
 * solution it was written from, as the Horizons job compares it
 * (src/horizons/refresh.ts): its target's header, its last state, and when
 * its tables were fetched, the latest of them; with the positions, read.
 * `null` for a mission with no such file, or one of as-flown data.
 */
export function trackedSolutionOfDataFolder(missionId: string): {
  header: {
    revised: string;
    trajectoryStatement: string;
    trajectoryFiles: { name: string; startTdb: string; endTdb: string }[];
  };
  endMs: number;
  fetchedAtMs: number;
  positions: TrackedPositions;
} | null {
  const json = TRACKED_POSITIONS.get(missionId);
  if (json === undefined) return null;
  const positions = readTrackedPositions(json);
  if (positions.lastMeasurementMs === undefined) return null;
  const file = json as {
    target?: {
      revised?: unknown;
      trajectoryStatement?: unknown;
      trajectoryFiles?: unknown;
    };
    ephemeris?: { requests?: { fetched?: unknown }[] };
  };
  const { revised, trajectoryStatement, trajectoryFiles } = file.target ?? {};
  const fetched = (file.ephemeris?.requests ?? []).map(({ fetched: at }) =>
    typeof at === "string" ? Date.parse(at) : Number.NaN,
  );
  const last = positions.states.at(-1);
  if (
    typeof revised !== "string" ||
    typeof trajectoryStatement !== "string" ||
    !Array.isArray(trajectoryFiles) ||
    fetched.length === 0 ||
    fetched.some((at) => Number.isNaN(at)) ||
    last === undefined
  ) {
    throw new Error(
      `data/tracked-positions/${missionId}.json does not give its target's header (target.revised, trajectoryStatement and trajectoryFiles) and when each table was fetched (ephemeris.requests[].fetched)`,
    );
  }
  return {
    header: {
      revised,
      trajectoryStatement,
      trajectoryFiles: (
        trajectoryFiles as { name: string; startTdb: string; endTdb: string }[]
      ).map(({ name, startTdb, endTdb }) => ({ name, startTdb, endTdb })),
    },
    endMs: last.instantMs,
    fetchedAtMs: Math.max(...fetched),
    positions,
  };
}

/**
 * What the library is given for a record the generation job made, with
 * the data its trajectories are built from, as `fromDataFolder` gives them
 * for a hand-written one. Nothing calls it to publish yet: the publisher
 * publishes hand-written records only, and `generation:dryRun` builds a
 * generated record's files with it and writes nothing.
 *
 * `data` is the same as a hand-written record's, the record, its profile,
 * the event names and the sites, with the mission's overlay last, as the
 * data folder holds it (`null` for none): the overlay's hand facts are in
 * the record already, each with its source, and it joins the hash too so
 * that no change to it can read as no new data. The record is the job's
 * text parsed, with nothing of when it was made, so the same inputs give
 * the same data at every run.
 */
export function fromGeneratedRecord(
  missionId: string,
  record: unknown,
): FromDataFolder {
  return fromRecord(missionId, record, `the generated record of ${missionId}`, [
    OVERLAYS.get(missionId) ?? null,
  ]);
}

function fromRecord(
  missionId: string,
  record: unknown,
  where: string,
  moreData: readonly unknown[],
): FromDataFolder {
  const eventCatalog = readEventCatalog(eventNames);
  const plan = readMissionPlan(record, {
    eventCatalog,
    sites: readSites(sites),
  });
  const display = readMissionDisplay(record, plan);
  // The mission's identity is the one the record carries, and its file is
  // named after it, as the site's build checks too.
  if (display.missionId !== missionId) {
    throw new Error(
      `${where} is the record of mission "${display.missionId}" (mission.spacexLink, or mission.id where SpaceX has no link for it); a mission record is named after its mission's identity`,
    );
  }
  // A record whose vehicles have no planned end point is published with
  // its events alone, and needs no profile.
  const needsProfile = plan.vehicles.some(
    ({ plannedEnd }) => plannedEnd !== undefined,
  );
  const profiles = needsProfile
    ? PROFILES.map((json) => readVehicleProfile(json, eventCatalog))
    : [];
  const profile = needsProfile ? vehicleProfileFor(plan, profiles) : undefined;
  let profileJson: unknown = null;
  if (profile !== undefined) {
    // The profile chosen is one of those read above, so its file is
    // found; were it not, the data hashed would leave the profile out and
    // a changed profile would read as no new data (`decideRevisions`).
    const index = profiles.indexOf(profile);
    if (index < 0) {
      throw new Error(
        `the vehicle profile chosen for ${missionId} is none of data/vehicle-profiles/, so the data its trajectories are built from cannot be hashed`,
      );
    }
    profileJson = PROFILES[index];
  }
  return {
    input: {
      missionId,
      plan,
      display,
      ...(profile === undefined ? {} : { profile }),
    },
    data: JSON.stringify([record, profileJson, eventNames, sites, ...moreData]),
  };
}

/** What the generation job reads from the data folder, read by the library's readers. */
export interface GenerationReferences {
  eventCatalog: EventCatalog;
  wordings: EventWordings;
  sites: SiteCatalog;
  siteNames: SpaceXSiteNames;
  /** Each overlay, by mission id, read, with the file it is in. */
  overlays: ReadonlyMap<string, { file: string; overlay: MissionOverlay }>;
  /** The ids of data/missions/, whose hand-written records are the truth for their missions. */
  handWritten: ReadonlySet<string>;
  /** data/usual-launch-directions.json, read: the heading of an ascent drawn only as far as staging. */
  usualLaunchDirections: UsualLaunchDirectionTable;
  /** data/known-orbits.json, read: rule 2's table, which rule 3 names a row of where rule 2 passed it over. */
  knownOrbits: KnownOrbitTable;
  /** data/droneship-positions.json, read: rule 1's droneship, from the row for the similar launch's group, pad and direction. */
  droneshipPositions: DroneshipPositionTable;
  /** Every vehicle profile of data/vehicle-profiles/, read, to build a mission laid in by rules 1 to 3 with. */
  profiles: readonly VehicleProfile[];
  /**
   * The text of each data file the generator reads, by its path in the
   * repository, for the digests a generated record keeps of what it was
   * made from. An overlay is listed apart, with its mission.
   */
  texts: Readonly<Record<string, string>>;
  /** The text of each overlay, by mission id. */
  overlayTexts: ReadonlyMap<string, string>;
}

/**
 * The generation job's data, read. Throws what the readers throw for a
 * data file they refuse, which is a fault of the push, not of a mission.
 */
export function generationReferences(): GenerationReferences {
  const eventCatalog = readEventCatalog(eventNames);
  const siteCatalog = readSites(sites);
  const droneshipTable = readDroneshipPositions(
    droneshipPositions,
    siteCatalog,
  );
  return {
    usualLaunchDirections: readUsualLaunchDirections(
      usualLaunchDirections,
      siteCatalog,
    ),
    knownOrbits: readKnownOrbits(knownOrbits, siteCatalog, droneshipTable),
    droneshipPositions: droneshipTable,
    profiles: PROFILES.map((json) => readVehicleProfile(json, eventCatalog)),
    eventCatalog,
    wordings: readEventWordings(eventNames, eventCatalog),
    sites: siteCatalog,
    siteNames: readSpaceXSiteNames(spacexSiteNames, siteCatalog),
    overlays: new Map(
      [...OVERLAYS].map(([missionId, json]) => [
        missionId,
        {
          file: `data/overlays/${missionId}.json`,
          overlay: readMissionOverlay(json),
        },
      ]),
    ),
    handWritten: new Set(MISSION_RECORDS.keys()),
    texts: {
      "data/event-names.json": JSON.stringify(eventNames),
      "data/sites.json": JSON.stringify(sites),
      "data/spacex-site-names.json": JSON.stringify(spacexSiteNames),
      "data/usual-launch-directions.json": JSON.stringify(
        usualLaunchDirections,
      ),
      "data/known-orbits.json": JSON.stringify(knownOrbits),
      "data/droneship-positions.json": JSON.stringify(droneshipPositions),
      ...Object.fromEntries(
        [...PROFILE_FILES].map(([name, json]) => [
          `data/vehicle-profiles/${name}.json`,
          JSON.stringify(json),
        ]),
      ),
    },
    overlayTexts: new Map(
      [...OVERLAYS].map(([missionId, json]) => [
        missionId,
        JSON.stringify(json),
      ]),
    ),
  };
}

/**
 * The sites and SpaceX's site names, read: the CelesTrak job's step from a
 * SpaceX mission list entry's `launchSite` to a pad's id in data/sites.json,
 * the step `assembleMissionRecord` takes for an Upcoming mission's pad, so
 * that a similar launch's pad and the mission's are found alike. Throws what
 * the readers throw for a file they refuse.
 */
export function sitesOfDataFolder(): {
  sites: SiteCatalog;
  siteNames: SpaceXSiteNames;
} {
  const siteCatalog = readSites(sites);
  return {
    sites: siteCatalog,
    siteNames: readSpaceXSiteNames(spacexSiteNames, siteCatalog),
  };
}

/**
 * The mission's T-zero, as its record in the data folder gives it, read
 * with the library's reader; or `null` when data/missions/ has no record
 * for it. Throws what the reader throws for a record it refuses.
 */
export function tZeroMsOf(missionId: string): number | null {
  const record = MISSION_RECORDS.get(missionId);
  if (record === undefined) return null;
  return readMissionPlan(record, {
    eventCatalog: readEventCatalog(eventNames),
    sites: readSites(sites),
  }).tZeroMs;
}

/**
 * The launch a hand-written record names as its own, with what its
 * measured orbit document takes from the record: the record's
 * `flown.launchDesignator`, read by the library (`readLaunchDesignator`),
 * its title, pad and T-zero; or `null` for a mission data/missions/ has no
 * record of, or whose record gives no designator, as Starship Flight 15's
 * does not. A record opts in to its own measured orbit by giving one.
 * Throws what the readers throw for a record they refuse.
 */
export function recordLaunchOf(missionId: string): {
  designator: string;
  launchId: string;
  title: string;
  padSiteId: string;
  tZeroMs: number;
} | null {
  const record = MISSION_RECORDS.get(missionId);
  if (record === undefined) return null;
  const given = readLaunchDesignator(record);
  if (given === undefined) return null;
  const plan = readMissionPlan(record, {
    eventCatalog: readEventCatalog(eventNames),
    sites: readSites(sites),
  });
  return {
    designator: given.designator,
    launchId: given.launchLibrary2Id,
    title: plan.title,
    padSiteId: plan.launchSite.id,
    tZeroMs: plan.tZeroMs,
  };
}

/**
 * What the in-flight upgrade needs of a Starship's record, read with the
 * library's reader (`readMissionPlan`) and the data folder's events and
 * sites: its rocket, title, pad, T-zero and events; or why it cannot be
 * read.
 */
export function starshipRecordFacts(record: unknown):
  | {
      rocket: string;
      title: string;
      padSiteId: string;
      tZeroMs: number;
      events: {
        name: string;
        vehicleIds: string[];
        missionClockSeconds: number;
      }[];
    }
  | { refused: string } {
  try {
    const plan = readMissionPlan(record, {
      eventCatalog: readEventCatalog(eventNames),
      sites: readSites(sites),
    });
    return {
      rocket: plan.rocket,
      title: plan.title,
      padSiteId: plan.launchSite.id,
      tZeroMs: plan.tZeroMs,
      events: plan.events.map(({ name, vehicleIds, missionClockSeconds }) => ({
        name,
        vehicleIds: [...vehicleIds],
        missionClockSeconds,
      })),
    };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
}

/** The hand-written record of a mission, as the data folder holds it, or `undefined`. */
export function handWrittenRecord(missionId: string): unknown {
  return MISSION_RECORDS.get(missionId);
}

/** A mission's own payloads' measured orbit, as the publisher reads it from the CelesTrak job's document. */
export interface OwnMeasuredOrbit {
  designator: string;
  /** The document's link and pad, which must be the mission's. */
  spacexLink: string | null;
  padSiteId: string | null;
  measured: {
    launchDesignator: string;
    perigeeAltitudeM: number;
    apogeeAltitudeM: number;
    inclinationRad: number;
    ascendingNodeRightAscensionRad: number;
    epochMs: number;
    elementSetCount: number;
  } | null;
}

/** What became of a mission's own measured orbit at a build, for the publisher's report. */
export interface OrbitCorrectionOutcome {
  designator: string;
  corrected: boolean;
  message: string;
}

/**
 * The data folder's or the generation job's read of a mission with its
 * second stage's target orbit corrected from its own payloads' measured
 * orbit, by the library's `correctOrbitFromMeasurement`, built before it
 * is kept, at the instant of publishing; or the read as it was where the
 * document is not the mission's (another link or pad), gives no orbit, or
 * the library refuses the correction, with why. The measured orbit joins
 * the data hashed, after everything else and only where it is used, so a
 * mission's data changes when, and only when, its correction arrives or
 * changes (`decideRevisions`): a mission not corrected hashes as before.
 */
export function withOwnMeasuredOrbit(
  missionId: string,
  read: FromDataFolder,
  record: unknown,
  own: OwnMeasuredOrbit,
  publishedAtMs: number,
): { read: FromDataFolder; outcome: OrbitCorrectionOutcome } {
  const { designator } = own;
  const kept = (message: string) => ({
    read,
    outcome: { designator, corrected: false, message },
  });
  const { plan } = read.input;
  if (own.spacexLink !== missionId || own.padSiteId !== plan.launchSite.id) {
    return kept(
      `The measured orbit of ${designator} is of ${String(own.spacexLink)} from ${String(own.padSiteId)}, not of ${missionId} from ${plan.launchSite.id}, so it is not used.`,
    );
  }
  if (own.measured === null) {
    return kept(`The measured orbit of ${designator} gives no orbit.`);
  }
  const { measured } = own;
  const eventCatalog = readEventCatalog(eventNames);
  // Built field by field, in this order, so the digest below does not
  // depend on the order Convex returns the stored row's fields in.
  const measuredOrbit = {
    launchDesignator: measured.launchDesignator,
    orbit: {
      perigeeAltitudeM: measured.perigeeAltitudeM,
      apogeeAltitudeM: measured.apogeeAltitudeM,
      inclinationRad: measured.inclinationRad,
    },
    ascendingNodeRightAscensionRad: measured.ascendingNodeRightAscensionRad,
    epochMs: measured.epochMs,
    elementSetCount: measured.elementSetCount,
  };
  const result = correctOrbitFromMeasurement(
    { record, plan },
    {
      measured: measuredOrbit,
      launchDesignator: designator,
      publishedAtMs,
    },
    {
      eventCatalog,
      sites: readSites(sites),
      profiles: PROFILES.map((json) => readVehicleProfile(json, eventCatalog)),
    },
  );
  if (!result.corrected) return kept(result.report.message);
  return {
    read: {
      input: { ...read.input, plan: result.plan, display: result.display },
      data: `${read.data}${JSON.stringify(["celestrakMeasuredOrbit", designator, measuredOrbit])}`,
    },
    outcome: { designator, corrected: true, message: result.report.message },
  };
}

/**
 * A generated Starship's read, while it flies, with its launch direction,
 * target orbit and planned end points laid in from its own payloads'
 * post-deployment orbit, SpaceX's figures via CelesTrak, as the in-flight
 * upgrade keeps them (`celestrakStarshipOrbits`), or the official first
 * sets' orbit that replaces them, by the library's `layOwnPostDeploymentOrbit`, built at
 * the instant of publishing; or the read as it was, with why, where the
 * document is not the mission's or the library does not lay it in, so
 * that what is published is kept. The stored record is not changed. The
 * figures join the data hashed, as `withOwnMeasuredOrbit`'s do, so the
 * mission's data changes when, and only when, they arrive or change.
 */
export function withOwnPostDeploymentOrbit(
  missionId: string,
  read: FromDataFolder,
  record: unknown,
  own: OwnMeasuredOrbit & {
    query: "first" | "supplemental";
    supplementalFile?: string;
    starship?: { returnSite: string | null };
  },
  publishedAtMs: number,
): { read: FromDataFolder; outcome: OrbitCorrectionOutcome } {
  const { designator } = own;
  const kept = (message: string) => ({
    read,
    outcome: { designator, corrected: false, message },
  });
  const { plan } = read.input;
  if (own.spacexLink !== missionId || own.padSiteId !== plan.launchSite.id) {
    return kept(
      `The post-deployment orbit of ${designator} is of ${String(own.spacexLink)} from ${String(own.padSiteId)}, not of ${missionId} from ${plan.launchSite.id}, so it is not used.`,
    );
  }
  const file = own.query === "first" ? null : own.supplementalFile;
  if (own.measured === null || file === undefined) {
    return kept(`The post-deployment orbit of ${designator} gives no orbit.`);
  }
  const { measured } = own;
  const measuredOrbit = {
    launchDesignator: measured.launchDesignator,
    orbit: {
      perigeeAltitudeM: measured.perigeeAltitudeM,
      apogeeAltitudeM: measured.apogeeAltitudeM,
      inclinationRad: measured.inclinationRad,
    },
    ascendingNodeRightAscensionRad: measured.ascendingNodeRightAscensionRad,
    epochMs: measured.epochMs,
    elementSetCount: measured.elementSetCount,
  };
  const eventCatalog = readEventCatalog(eventNames);
  const siteCatalog = readSites(sites);
  const droneships = readDroneshipPositions(droneshipPositions, siteCatalog);
  let result: ReturnType<typeof layOwnPostDeploymentOrbit>;
  try {
    result = layOwnPostDeploymentOrbit(
      { record: record as never, plan },
      {
        measured: measuredOrbit,
        file,
        returnSite: own.starship?.returnSite ?? null,
        publishedAtMs,
      },
      {
        eventCatalog,
        sites: siteCatalog,
        droneshipPositions: droneships,
        knownOrbits: readKnownOrbits(knownOrbits, siteCatalog, droneships),
        profiles: PROFILES.map((json) =>
          readVehicleProfile(json, eventCatalog),
        ),
      },
    );
  } catch (error) {
    // The course already published is better than none.
    return kept(
      `The post-deployment orbit of ${designator} could not be laid in: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const message = result.reports.map((r) => r.message).join(" ");
  if (result.refused || !result.laid || result.display === undefined) {
    return kept(message);
  }
  return {
    read: {
      input: { ...read.input, plan: result.plan, display: result.display },
      data: `${read.data}${JSON.stringify(["celestrakPostDeploymentOrbit", designator, file, measuredOrbit])}`,
    },
    outcome: { designator, corrected: true, message },
  };
}
