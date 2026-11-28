import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  BodyPositions,
  PublishedMission,
  TrackedPositions,
  VehicleProfile,
} from "@open-launch-tracker/flight-model";
import type { Plugin } from "vite";
import { loadEnv, runnerImport } from "vite";

// Until milestone 3's Convex jobs publish the missions' files, the build
// publishes them from the data folder: every mission record in
// data/missions/, through the flight-model library's own readers, builder
// and writers, into the published area the site reads by default. Nothing
// published is committed; every build makes it again. Where
// GENERATED_MISSIONS_FOLDER names the history runner's output folder, the
// build publishes the generated records there too (README, "Generating
// past missions"); unset, it publishes data/missions/ alone. A build that
// reads the published files from elsewhere, as the staging build reads
// them from the data host Convex publishes to, gets no copy of its own.

type FlightModel = typeof import("@open-launch-tracker/flight-model");

const siteFolder = fileURLToPath(new URL(".", import.meta.url));

/** The data folder, at the repository's root. */
const dataFolder = fileURLToPath(new URL("../../data/", import.meta.url));

/**
 * The flight-model library. It ships its TypeScript source, which Node
 * cannot load as it is, and Vite loads this file, with vite.config.ts,
 * through Node. So the library is loaded only when files are published, by
 * Vite's own module runner, which compiles it as it compiles the site.
 *
 * Vite marks `runnerImport` experimental (`@experimental` in its types, as
 * of Vite 8.3.8), so it may change in any release: recheck this on every
 * Vite upgrade, by building the site and finding the published area in it.
 */
export async function loadFlightModel(): Promise<FlightModel> {
  const { module } = await runnerImport<FlightModel>(
    "@open-launch-tracker/flight-model",
    { configFile: false, root: siteFolder, logLevel: "error" },
  );
  return module;
}

/**
 * Where the site reads the published area by default (src/lib/published/
 * area.ts): `/published/`, and in it the folder for the major version of
 * the files, which all four formats share.
 */
function servedFolder(library: FlightModel): string {
  const versions = new Set([
    library.TRAJECTORY_FILE_VERSION,
    library.MISSION_FILE_VERSION,
    library.STATUS_FILE_VERSION,
    library.MISSION_LIST_VERSION,
  ]);
  const [version] = versions;
  if (versions.size !== 1 || version === undefined) {
    throw new Error(
      "published-files: the four published formats have different versions, so they no longer share one folder of the published area.",
    );
  }
  return `published/v${String(version)}`;
}

/** A data file, as a path from the repository's root, for messages. */
const named = (...parts: string[]) => path.posix.join("data", ...parts);

function inFile(file: string, error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`published-files: ${file}: ${message}`, { cause: error });
}

function readJsonFile(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function readJson(...parts: string[]): unknown {
  return readJsonFile(path.join(dataFolder, ...parts));
}

/** Reads a data file with one of the library's readers, naming it in any error. */
function readDataFile<T>(read: (json: unknown) => T, ...parts: string[]): T {
  try {
    return read(readJson(...parts));
  } catch (error) {
    throw inFile(named(...parts), error);
  }
}

/**
 * The `.json` files of a folder of the data folder, in a fixed order. A
 * folder that cannot be read stops the build, naming it.
 */
function jsonFiles(folder: string): string[] {
  return jsonFilesIn(path.join(dataFolder, folder), named(folder));
}

/** The `.json` files of a folder, named `label` in messages, in a fixed order. */
function jsonFilesIn(folder: string, label: string): string[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    throw inFile(
      `${label}/`,
      new Error(
        `cannot read the folder the missions are published from: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      ),
    );
  }
  return names.filter((name) => name.endsWith(".json")).sort();
}

/** The latest instant a JavaScript date can hold, in seconds since the epoch. */
const LATEST_DATE_SECONDS = 8.64e12;

/**
 * The instant of publishing, which decides each mission's lifecycle state:
 * the moment the build runs, or `SOURCE_DATE_EPOCH` (whole seconds since
 * the Unix epoch, the reproducible-builds convention) where it is set, so
 * that a build can be made again exactly. Checked before anything is
 * published: only a whole number of seconds that is a real date.
 */
function publishingInstantMs(): number {
  const epoch = process.env.SOURCE_DATE_EPOCH?.trim();
  if (epoch === undefined || epoch === "") return Date.now();
  const seconds = Number(epoch);
  if (!/^\d+$/.test(epoch) || !(seconds <= LATEST_DATE_SECONDS)) {
    throw new Error(
      `published-files: SOURCE_DATE_EPOCH must be whole seconds since 1970-01-01T00:00:00Z, no later than ${new Date(LATEST_DATE_SECONDS * 1000).toISOString()}, got "${epoch}".`,
    );
  }
  return seconds * 1000;
}

/**
 * The folder of generated mission records to publish beside the data
 * folder's: `missions/` in the history runner's output folder, which
 * `GENERATED_MISSIONS_FOLDER` names. Unset or empty, there is none, and the
 * build publishes data/missions/ alone.
 */
function generatedMissionsFolder(): string | undefined {
  const folder = process.env.GENERATED_MISSIONS_FOLDER;
  if (folder === undefined || folder === "") return undefined;
  if (!path.isAbsolute(folder)) {
    throw new Error(
      `published-files: GENERATED_MISSIONS_FOLDER must be the absolute path of the history runner's output folder, got "${folder}".`,
    );
  }
  return path.join(folder, "missions");
}

/** What every record is published with. */
interface Publishing {
  readonly library: FlightModel;
  readonly eventCatalog: ReturnType<FlightModel["readEventCatalog"]>;
  readonly sites: ReturnType<FlightModel["readSites"]>;
  readonly profileFiles: ReadonlyMap<VehicleProfile, string>;
  readonly settings: ReturnType<FlightModel["readSettings"]>;
  /** The data folder's Tracked positions, by mission id (data/tracked-positions/). */
  readonly trackedPositions: ReadonlyMap<string, TrackedPositions>;
  /** The data folder's positions of the Moon, by mission id (data/body-positions/). */
  readonly bodyPositions: ReadonlyMap<string, BodyPositions>;
  readonly publishedAtMs: number;
}

/**
 * Publishes one mission record, the file `name` in `folder`, named `label`
 * in messages. A record from the generated missions' folder must carry the
 * generator's marker, so that none is published as written by hand.
 * Throws an error naming the file that failed to read, build or publish,
 * with the library's own message and path.
 */
function publishRecord(
  {
    library,
    eventCatalog,
    sites,
    profileFiles,
    settings,
    trackedPositions,
    bodyPositions,
    publishedAtMs,
  }: Publishing,
  folder: string,
  label: string,
  name: string,
  generated: boolean,
): PublishedMission {
  const profiles = [...profileFiles.keys()];
  let profileFile: string | undefined;
  try {
    const record = readJsonFile(path.join(folder, name));
    const plan = library.readMissionPlan(record, { eventCatalog, sites });
    const display = library.readMissionDisplay(record, plan);
    // The mission's identity is the one the record carries; its file is
    // named after it (data/README.md). A record copied to another name
    // would otherwise publish the same mission twice, under two ids.
    const fileName = name.slice(0, -".json".length);
    if (fileName !== display.missionId) {
      throw new Error(
        `the file is named "${fileName}", but the record is of mission "${display.missionId}" (mission.spacexLink, or mission.id where SpaceX has no link for it); a mission record is named after its mission's identity, ${path.posix.join(label, `${display.missionId}.json`)}`,
      );
    }
    if (generated && !display.generatedFromHistory) {
      throw new Error(
        `the record carries no generator's marker ("generated": { "fromHistory": true, … }), so it would be published as written by hand; a record written by hand belongs in ${named("missions")}/`,
      );
    }
    // A record whose vehicles have no planned end point has no trajectory
    // to build, and is published with its events alone and no profile,
    // as a generated record is for a rocket with no profile yet
    // (packages/flight-model/README.md, "What the caller passes").
    const needsProfile = plan.vehicles.some(
      ({ plannedEnd }) => plannedEnd !== undefined,
    );
    const profile = needsProfile
      ? library.vehicleProfileFor(plan, profiles)
      : undefined;
    profileFile = profile === undefined ? undefined : profileFiles.get(profile);
    // A lifecycle set by hand in the settings file applies to the mission whichever folder its record is in.
    const lifecycleOverride = settings.get(display.missionId)?.lifecycle;
    // The followed payload's Tracked positions, where the data folder has
    // them (data/README.md, "Tracked positions").
    const tracked = trackedPositions.get(display.missionId);
    // The Moon's positions, where the data folder has them (data/README.md,
    // "The Moon's positions").
    const body = bodyPositions.get(display.missionId);
    return library.publishMission(
      {
        missionId: display.missionId,
        plan,
        display,
        ...(profile === undefined ? {} : { profile }),
        ...(lifecycleOverride === undefined ? {} : { lifecycleOverride }),
        ...(tracked === undefined ? {} : { trackedPositions: tracked }),
        ...(body === undefined ? {} : { bodyPositions: body }),
      },
      {
        publishedAtMs,
        // A revision rises each time its file changes, which only a
        // publisher that keeps what it published before can know. A build
        // keeps nothing between builds, so it can only publish every time
        // as for the first. What that costs a page left open across a
        // deploy is in the README ("Revisions").
        revisions: library.FIRST_REVISIONS,
      },
    );
  } catch (error) {
    const withProfile =
      profileFile === undefined ? "" : ` (with ${profileFile})`;
    throw inFile(`${path.posix.join(label, name)}${withProfile}`, error);
  }
}

export interface GeneratedMissions {
  /** The folder they were read from. */
  readonly folder: string;
  readonly missions: readonly PublishedMission[];
  /** The ids of those not published because a record written by hand has the id. */
  readonly replaced: readonly string[];
}

export interface PublishedArea {
  /** The folder of the site it is served from, such as `published/v1`. */
  readonly folder: string;
  readonly publishedAtMs: number;
  /** The missions of data/missions/. */
  readonly missions: readonly PublishedMission[];
  /** The generated missions, where GENERATED_MISSIONS_FOLDER names a folder. */
  readonly generated?: GeneratedMissions;
  /** The missions of the settings file that this build does not publish. */
  readonly settingsNotApplied: readonly string[];
  /** Every file, by its path within the published area, in writing order. */
  readonly files: ReadonlyMap<string, string>;
}

/**
 * Publishes every mission in the data folder at the instant of publishing.
 * Throws an error naming the data file that failed to read, build or
 * publish, with the library's own message and path. Exported for its test.
 */
export async function publishDataFolder(): Promise<PublishedArea> {
  const publishedAtMs = publishingInstantMs();
  const library = await loadFlightModel();
  const eventCatalog = readDataFile(
    library.readEventCatalog,
    "event-names.json",
  );
  const sites = readDataFile(library.readSites, "sites.json");
  const settings = readDataFile(library.readSettings, "settings.json");
  // Each file is named after its mission, as a mission record is.
  const trackedPositions = new Map<string, TrackedPositions>();
  for (const name of jsonFiles("tracked-positions")) {
    const tracked = readDataFile(
      library.readTrackedPositions,
      "tracked-positions",
      name,
    );
    if (`${tracked.missionId}.json` !== name) {
      throw inFile(
        named("tracked-positions", name),
        new Error(
          `the file holds the Tracked positions of mission "${tracked.missionId}"; it is named after its mission, ${named("tracked-positions", `${tracked.missionId}.json`)}`,
        ),
      );
    }
    trackedPositions.set(tracked.missionId, tracked);
  }
  const bodyPositions = new Map<string, BodyPositions>();
  for (const name of jsonFiles("body-positions")) {
    const body = readDataFile(
      library.readBodyPositions,
      "body-positions",
      name,
    );
    if (`${body.missionId}.json` !== name) {
      throw inFile(
        named("body-positions", name),
        new Error(
          `the file holds the positions of the ${body.bodyId} over mission "${body.missionId}"; it is named after its mission, ${named("body-positions", `${body.missionId}.json`)}`,
        ),
      );
    }
    bodyPositions.set(body.missionId, body);
  }
  const profileFiles = new Map<VehicleProfile, string>();
  for (const name of jsonFiles("vehicle-profiles")) {
    const profile = readDataFile(
      (json) => library.readVehicleProfile(json, eventCatalog),
      "vehicle-profiles",
      name,
    );
    profileFiles.set(profile, named("vehicle-profiles", name));
  }

  const recordFiles = jsonFiles("missions");
  if (recordFiles.length === 0) {
    // A wiped folder would otherwise deploy a site with no missions.
    throw new Error(
      `published-files: ${named("missions")}/ holds no mission record, so the build would publish an empty mission list; it stops rather than deploy a site with no missions.`,
    );
  }
  const publishing: Publishing = {
    library,
    eventCatalog,
    sites,
    profileFiles,
    settings,
    trackedPositions,
    bodyPositions,
    publishedAtMs,
  };
  const missions = recordFiles.map((name) =>
    publishRecord(
      publishing,
      path.join(dataFolder, "missions"),
      named("missions"),
      name,
      false,
    ),
  );

  // A record written by hand wins over a generated one of the same id: it
  // has been checked, and a generated record never has.
  const generatedFolder = generatedMissionsFolder();
  let generated: GeneratedMissions | undefined;
  if (generatedFolder !== undefined) {
    const handWritten = new Set(missions.map(({ missionId }) => missionId));
    const replaced: string[] = [];
    const published: PublishedMission[] = [];
    for (const name of jsonFilesIn(generatedFolder, generatedFolder)) {
      const id = name.slice(0, -".json".length);
      if (handWritten.has(id)) {
        replaced.push(id);
        continue;
      }
      published.push(
        publishRecord(publishing, generatedFolder, generatedFolder, name, true),
      );
    }
    generated = { folder: generatedFolder, missions: published, replaced };
  }

  const files = new Map<string, string>();
  const all = [...missions, ...(generated?.missions ?? [])];
  for (const file of [
    ...all.flatMap(({ files: written }) => written),
    library.publishMissionList(all),
  ]) {
    files.set(file.path, file.text);
  }
  // An entry for a mission this build does not publish is a misspelled id,
  // or one of the history's missions in a build without them. With the
  // generated missions every publishable id is known, so it stops the
  // build; without them it cannot be told from a misspelling, and the log
  // warns of it.
  const publishedIds = new Set(all.map(({ missionId }) => missionId));
  // Tracked positions for a mission this build does not publish would
  // never be shown: a misspelled file name, or a record removed.
  const notTracked = [...trackedPositions.keys()].filter(
    (id) => !missions.some(({ missionId }) => missionId === id),
  );
  if (notTracked.length > 0) {
    throw inFile(
      named("tracked-positions"),
      new Error(
        `${notTracked.map((id) => `${id}.json`).join(", ")} ${notTracked.length === 1 ? "is" : "are"} of no mission of ${named("missions")}/; Tracked positions are published only with a record written by hand`,
      ),
    );
  }
  const notPlaced = [...bodyPositions.keys()].filter(
    (id) => !missions.some(({ missionId }) => missionId === id),
  );
  if (notPlaced.length > 0) {
    throw inFile(
      named("body-positions"),
      new Error(
        `${notPlaced.map((id) => `${id}.json`).join(", ")} ${notPlaced.length === 1 ? "is" : "are"} of no mission of ${named("missions")}/; a body's positions are published only with a record written by hand`,
      ),
    );
  }
  const unmatched = [...settings.keys()].filter((id) => !publishedIds.has(id));
  if (generated !== undefined && unmatched.length > 0) {
    throw inFile(
      named("settings.json"),
      new Error(
        `an entry names ${unmatched.map((id) => `"${id}"`).join(", ")}, which neither ${named("missions")}/ nor ${generated.folder}/ holds; its missionId must be a mission's identity, as its record's mission.spacexLink gives it`,
      ),
    );
  }
  return {
    folder: servedFolder(library),
    publishedAtMs,
    missions,
    ...(generated === undefined ? {} : { generated }),
    settingsNotApplied: unmatched,
    files,
  };
}

/** One line for the log about what was published. */
function summary({ publishedAtMs, missions }: PublishedArea): string {
  const each = missions.map(({ missionId, status, unfinished }) => {
    const partly = unfinished.map(
      ({ vehicleId, endsAtEvent }) => `${vehicleId} to ${endsAtEvent} only`,
    );
    return `${missionId}, ${status.lifecycleState}${partly.length > 0 ? `, ${partly.join(", ")}` : ""}`;
  });
  return `published-files: at ${new Date(publishedAtMs).toISOString()}: ${each.join("; ")}.`;
}

/**
 * The lines for the log about the generated missions: how many, in each
 * lifecycle state, and each one a record written by hand replaced. None
 * where GENERATED_MISSIONS_FOLDER is unset.
 */
function generatedSummary({ generated }: PublishedArea): string[] {
  if (generated === undefined) return [];
  const states = new Map<string, number>();
  for (const { status } of generated.missions) {
    states.set(
      status.lifecycleState,
      (states.get(status.lifecycleState) ?? 0) + 1,
    );
  }
  const counted = [...states].map(
    ([state, count]) => `${String(count)} ${state}`,
  );
  return [
    `published-files: also ${String(generated.missions.length)} generated ${generated.missions.length === 1 ? "mission" : "missions"}, from ${generated.folder}/${counted.length > 0 ? `: ${counted.join(", ")}` : ""}.`,
    ...generated.replaced.map(
      (id) =>
        `published-files: ${id}: published from ${named("missions", `${id}.json`)}, written by hand, and not from the generated record in ${generated.folder}/.`,
    ),
  ];
}

interface Log {
  readonly info: (line: string) => void;
  readonly warn: (line: string) => void;
}

function logSummary(area: PublishedArea, { info, warn }: Log): void {
  info(summary(area));
  for (const line of generatedSummary(area)) info(line);
  for (const id of area.settingsNotApplied) {
    warn(
      `published-files: ${named("settings.json")} has an entry for "${id}", which this build does not publish, so it is not applied. Check the id: without GENERATED_MISSIONS_FOLDER this build cannot tell a misspelling from one of the history's missions.`,
    );
  }
}

/** The site's setting that says where the published files are (src/env.ts). */
const ADDRESS_SETTING = "PUBLISHED_FILES_ADDRESS";

/**
 * Whether a build with this value of `PUBLISHED_FILES_ADDRESS` reads the
 * published files from `/published/` on its own origin, where this plugin
 * writes them: unset or empty, the default, or `/published` with or
 * without its slash. Any other value names another place, such as the
 * staging site's data host, and a copy in the build would be one that
 * nothing reads and that falls out of date. The rules of the setting are
 * `readPublishedFilesAddress` in src/lib/published/area.ts, which checks
 * the value as the build starts; this file cannot import it, since Node
 * loads it with vite.config.ts, and a test holds the two to agree.
 */
export function readsOwnPublishedArea(value: string | undefined): boolean {
  const text = value?.trim() ?? "";
  return text === "" || text === "/published" || text === "/published/";
}

/**
 * Publishes the data folder's missions into the published area: written
 * into the static files of every build that reads them there, and served
 * from memory at `/published/v1/` while developing, published again after
 * any data file changes.
 */
export function publishedFiles(): Plugin {
  let published: Promise<PublishedArea> | undefined;
  return {
    name: "published-files",

    // Before anything is built, so that a bad instant of publishing stops
    // the build at once, by name.
    buildStart() {
      publishingInstantMs();
      generatedMissionsFolder();
    },

    configureServer(server) {
      const watched = [dataFolder, generatedMissionsFolder()].filter(
        (folder) => folder !== undefined,
      );
      server.watcher.add(watched);
      server.watcher.on("all", (_event, file) => {
        const changed = path.resolve(file);
        if (watched.some((folder) => changed.startsWith(folder))) {
          published = undefined;
        }
      });
      server.middlewares.use("/published/", (request, response, next) => {
        // Files are only read: anything but GET and HEAD is refused.
        const method = request.method ?? "GET";
        if (method !== "GET" && method !== "HEAD") {
          response.statusCode = 405;
          response.setHeader("Allow", "GET, HEAD");
          response.end();
          return;
        }
        published ??= publishDataFolder().then((area) => {
          logSummary(area, {
            info: (line) => {
              server.config.logger.info(line);
            },
            warn: (line) => {
              server.config.logger.warn(line);
            },
          });
          return area;
        });
        published.then(
          (area) => {
            const { pathname } = new URL(
              request.url ?? "/",
              "http://localhost",
            );
            const prefix = `/${area.folder.slice("published/".length)}/`;
            const text = pathname.startsWith(prefix)
              ? area.files.get(pathname.slice(prefix.length))
              : undefined;
            if (text === undefined) {
              response.statusCode = 404;
              response.end();
              return;
            }
            response.setHeader("Content-Type", "application/json");
            response.setHeader("Content-Length", Buffer.byteLength(text));
            response.end(method === "HEAD" ? undefined : text);
          },
          (error: unknown) => {
            published = undefined;
            next(error);
          },
        );
      });
    },

    // The build has a server part and a browser part. Only the browser part's
    // output becomes the site's static files.
    async writeBundle() {
      if (this.environment.name !== "client") return;
      const { root, mode, build, logger } = this.environment.config;
      // Read as SvelteKit reads the site's settings: from the environment
      // of the build, or from a .env file in the site's folder.
      const address = loadEnv(mode, root, "")[ADDRESS_SETTING];
      if (!readsOwnPublishedArea(address)) {
        logger.info(
          `published-files: nothing written into the build, which reads the published files from ${String(address).trim()} (${ADDRESS_SETTING}).`,
        );
        return;
      }
      const area = await publishDataFolder();
      for (const [filePath, text] of area.files) {
        const file = path.resolve(root, build.outDir, area.folder, filePath);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
      logSummary(area, {
        info: (line) => {
          logger.info(line);
        },
        warn: (line) => {
          logger.warn(line);
        },
      });
    },
  };
}
