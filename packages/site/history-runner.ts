import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  GenerationReport,
  KnownOrbitTable,
  LandingLocations,
  LaunchLibrary2TimelineTypes,
  MissionDisplay,
  MissionOverlay,
  MissionPlan,
  MissionToDrawToStaging,
  NoTZero,
  OutcomeKind,
  SpaceXTimelineEntry,
  SpaceXTimelines,
  SuppliedTZero,
  UsualLaunchDirectionTable,
  VehicleProfile,
} from "@open-launch-tracker/flight-model";
import {
  addLaunchLibrary2Outcomes,
  applyOverlay,
  assembleMissionRecord,
  crossFileInconsistencies,
  drawAscentToStaging,
  FIRST_REVISIONS,
  generateEvents,
  launchLibrary2LaunchAddress,
  MalformedTrajectoriesError,
  missionsSharingAName,
  repeatedSpaceXTitles,
  parseMissionFile,
  parseStatusFile,
  parseTrajectoryFile,
  publishMission,
  PublishingError,
  readEventCatalog,
  readEventWordings,
  readLaunchLibrary2LandingLocations,
  readLaunchLibrary2TimelineTypes,
  readMissionOverlay,
  readSites,
  readSpaceXSiteNames,
  readUsualLaunchDirections,
  readVehicleProfile,
  vehicleProfileFor,
} from "@open-launch-tracker/flight-model";

// The history runner: past SpaceX missions, from their saved mission
// details, the mission list and their match to Launch Library 2, to
// generated mission records and a report (README, "Generating past
// missions"). Every input is read from outside the repository and every
// output written outside it: they are SpaceX's material and what is made
// from it, which the repository does not keep.

/** The repository's root, two folders above this file. */
const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

/** The data folder, at the repository's root. */
const dataFolder = path.join(repositoryRoot, "data");

/** The overlays: each mission's hand facts, laid over its generated record. */
export const OVERLAYS_FOLDER = path.join(dataFolder, "overlays");

/**
 * Where the runner writes when no output folder is given: a folder in the
 * system's temporary folder, outside the repository, which the system may
 * clear. Give `--output` to keep a run.
 */
export const DEFAULT_OUTPUT_FOLDER = path.join(
  tmpdir(),
  "open-launch-tracker-history",
);

/** The report's file, in the output folder; its `writtenBy` marks the folder as the runner's. */
const REPORT_FILE = "report.json";
const RECORDS_FOLDER = "missions";
const WRITTEN_BY = "packages/site/history-runner.ts";

export interface HistoryRunOptions {
  /** SpaceX's mission list, as fetched: a JSON array of entries. */
  readonly missionList: string;
  /** A folder of saved mission details, one `.json` file each, named anything. */
  readonly details: string;
  /** The match of each SpaceX link to its Launch Library 2 launch, as CSV. */
  readonly matches: string;
  /** The folder to write into, outside the repository. */
  readonly output: string;
  /**
   * A folder of Launch Library 2's launches as saved, each `.json` file one
   * response of its launches list (`results`, each launch with its `id`),
   * from which each mission's outcomes are given. Where it is not given,
   * no outcome is.
   */
  readonly launches?: string;
  /**
   * The instant the records are published at, to check that they publish.
   * Nothing written depends on it: every mission it publishes flew before
   * any instant a run is made at, and its outcomes are in the record
   * whatever the instant.
   */
  readonly publishedAtMs: number;
  /**
   * The repository's root, which the output folder must be outside. A test
   * passes a temporary folder in its place; the runner's own is the one
   * this file is in.
   */
  readonly repositoryRoot?: string;
  /**
   * The folder of overlays, one `<mission id>.json` each, which may not
   * exist. `data/overlays/` unless a test passes another.
   */
  readonly overlays?: string;
}

/** Where a mission was held back. */
export type Stage =
  | "runner"
  | "generateEvents"
  | "assembleMissionRecord"
  | "applyOverlay"
  | "addLaunchLibrary2Outcomes"
  | "publishMission"
  | "crossFileInconsistencies";

/** The runner's own reasons, in the same form as the library's reports. */
export const RUNNER_REPORT_SEVERITIES = {
  "list-entry-not-one": "refused",
  "list-entry-not-read": "refused",
  "timeline-not-read": "refused",
  "no-launch-library-2-match": "note",
  "launch-library-2-launch-not-saved": "note",
  "t-zero-not-to-the-second": "refused",
  "refused-by-the-publisher": "refused",
  "files-do-not-agree": "refused",
  "ascent-not-drawn-refused": "note",
  "ascent-not-drawn-not-published": "note",
} as const;

export type RunnerReportCode = keyof typeof RUNNER_REPORT_SEVERITIES;

/** A report in the run's report file: the library's or the runner's own. */
export interface RunReport {
  readonly code: string;
  readonly severity: string;
  readonly message: string;
  /** The timeline entries it concerns, by timeline and id; none for the whole mission. */
  readonly entries: readonly { timeline: string; entryId: number }[];
  readonly vehicleIds: readonly string[];
}

export interface MissionOutcome {
  readonly link: string;
  /** The list entry's title, as written, where there is one entry. */
  readonly title: string | null;
  /** The record's name, by the naming rule, where it was assembled. */
  readonly name: string | null;
  readonly detailFile: string;
  readonly launchLibrary2: {
    readonly launchId: string;
    readonly net: string;
  } | null;
  readonly outcome: "published" | "refused";
  /**
   * The mission's overlay, within its folder, where the mission reached
   * `generateEvents`, which lays its event items: null where the mission
   * has none, or was held back by the runner before it. One whose items
   * do not fit is named, with `refusedAt` "generateEvents" for an event
   * item and "applyOverlay" for another.
   */
  readonly overlay: string | null;
  /**
   * The outcomes given from Launch Library 2 and laid in the record, by
   * vehicle, in the order of its vehicles; none where none was.
   */
  readonly launchLibrary2Outcomes: readonly {
    readonly vehicleId: string;
    readonly kind: OutcomeKind;
  }[];
  /** The first step that held the mission back, where one did. */
  readonly refusedAt: Stage | null;
  /** The record written, within the output folder, where one was. */
  readonly record: string | null;
  readonly reports: readonly RunReport[];
}

export interface HistoryRunReport {
  readonly about: string;
  readonly writtenBy: string;
  readonly inputs: {
    readonly missionList: {
      readonly file: string;
      readonly sha256: string;
      readonly entries: number;
    };
    readonly details: { readonly files: number };
    readonly matches: {
      readonly file: string;
      readonly sha256: string;
      readonly rows: number;
    };
    /**
     * Each Launch Library 2 response read, by its file, with its SHA-256,
     * and how many launches they hold; `null` where none was given.
     */
    readonly launches: {
      readonly files: Readonly<Record<string, string>>;
      readonly launches: number;
    } | null;
    /** Each data file read, from the repository's root, with its SHA-256. */
    readonly data: Readonly<Record<string, string>>;
    /**
     * Each overlay read, by its file in the overlays' folder, with its
     * SHA-256, and the missions of those with no saved detail in this run,
     * which were laid over nothing.
     */
    readonly overlays: {
      readonly files: Readonly<Record<string, string>>;
      readonly withoutADetail: readonly string[];
    };
  };
  readonly counts: {
    readonly missions: number;
    readonly published: number;
    readonly refused: number;
    /** Refused missions, by the first step that held each back. */
    readonly refusedAt: Readonly<Record<string, number>>;
    /**
     * The published missions with an outcome from Launch Library 2, and the
     * outcomes of each kind among them.
     */
    readonly launchLibrary2Outcomes: {
      readonly missions: number;
      readonly asPlanned: number;
      readonly notAsPlanned: number;
      readonly lost: number;
    };
    /** For each code: its severity, how many missions have it and how many reports. */
    readonly byCode: Readonly<
      Record<
        string,
        {
          readonly severity: string;
          readonly missions: number;
          readonly reports: number;
        }
      >
    >;
  };
  /** Names more than one published mission has; nothing tells them apart. */
  readonly missionsSharingAName: readonly {
    readonly name: string;
    readonly links: readonly string[];
  }[];
  /** Every mission with a saved detail, ordered by link. */
  readonly missions: readonly MissionOutcome[];
}

/** An input the runner cannot read at all: the run stops, naming it. */
export class HistoryRunError extends Error {
  override readonly name = "HistoryRunError";
}

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

/** Orders strings by their code units, the same on every machine. */
const byCodeUnits = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

function readText(file: string, what: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    throw new HistoryRunError(
      `history-runner: cannot read ${what}, ${file}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new HistoryRunError(
      `history-runner: ${what} is not JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The path as the file system names it: its nearest folder that exists
 * resolved through every link, in the letter case stored on disk
 * (`realpathSync.native`), with the parts that do not exist yet after it
 * as given. So a link, a `..` or another letter case into the repository
 * is seen for what it is.
 */
function resolvedPath(target: string): string {
  let existing = path.resolve(target);
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  return path.join(realpathSync.native(existing), ...rest);
}

/** Whether `target` is `folder` or inside it; both already resolved. */
const isWithin = (folder: string, target: string): boolean => {
  const relative = path.relative(folder, target);
  return (
    !path.isAbsolute(relative) &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`)
  );
};

/**
 * Refuses an output folder inside the repository's working tree, ignored
 * by Git or not: what the runner writes is made from SpaceX's files, which
 * the repository does not keep. `root` is the repository's root; a test
 * passes a temporary folder in its place. Another working tree of the same
 * repository, such as the main checkout, is not recognized.
 */
export function checkOutputFolder(
  output: string,
  root: string = repositoryRoot,
): void {
  const resolvedRoot = realpathSync.native(root);
  const target = resolvedPath(output);
  if (isWithin(resolvedRoot, target)) {
    throw new HistoryRunError(
      `history-runner: the output folder ${target} is inside the repository (${resolvedRoot}). What the runner writes is made from SpaceX's files and must stay outside it; give a folder outside, such as the default, ${DEFAULT_OUTPUT_FOLDER}.`,
    );
  }
}

/** A record's place in the output folder, as the report gives it. */
const RECORD_PATH = /^missions\/([a-z0-9]+(?:-[a-z0-9]+)*\.json)$/;

/**
 * Makes the output folder ready: a new or empty folder, or one the runner
 * wrote before, from which it removes the earlier report and the records
 * that report lists, and nothing else. Everything is checked before
 * anything is removed, without following a link: a `report.json` or a
 * `missions/` that is a link, or any entry of `missions/` that is not a
 * plain file the earlier report lists, is refused and named, so that
 * nothing the runner did not write is deleted.
 */
function prepareOutputFolder(output: string): void {
  if (!existsSync(output)) {
    mkdirSync(output, { recursive: true });
    return;
  }
  if (!statSync(output).isDirectory()) {
    throw new HistoryRunError(
      `history-runner: the output ${output} is not a folder.`,
    );
  }
  const names = readdirSync(output);
  if (names.length === 0) return;
  const refuse = (why: string): never => {
    throw new HistoryRunError(
      `history-runner: the output folder ${output} ${why}; give an empty folder, or one the runner wrote.`,
    );
  };
  const others = names.filter(
    (name) => name !== REPORT_FILE && name !== RECORDS_FOLDER,
  );
  if (others.length > 0) refuse(`holds ${others.join(", ")}`);
  const reportFile = path.join(output, REPORT_FILE);
  if (!names.includes(REPORT_FILE)) refuse(`holds files and no ${REPORT_FILE}`);
  if (!lstatSync(reportFile).isFile()) {
    refuse(`holds a ${REPORT_FILE} that is not a plain file`);
  }
  const report = parseJson(
    readText(reportFile, "the earlier report"),
    reportFile,
  );
  if (!isRecord(report) || report.writtenBy !== WRITTEN_BY) {
    refuse(`holds a ${REPORT_FILE} the runner did not write`);
  }
  // The records the earlier report says the runner wrote.
  const listed = new Set<string>();
  const missions = isRecord(report) ? report.missions : undefined;
  for (const mission of Array.isArray(missions)
    ? (missions as unknown[])
    : []) {
    const record = isRecord(mission) ? mission.record : undefined;
    const name =
      typeof record === "string" ? RECORD_PATH.exec(record)?.[1] : undefined;
    if (name !== undefined) listed.add(name);
  }
  const records = path.join(output, RECORDS_FOLDER);
  let files: string[] = [];
  if (names.includes(RECORDS_FOLDER)) {
    if (!lstatSync(records).isDirectory()) {
      refuse(`holds a ${RECORDS_FOLDER} that is not a plain folder`);
    }
    files = readdirSync(records);
    const notRecords = files.filter(
      (name) =>
        !listed.has(name) || !lstatSync(path.join(records, name)).isFile(),
    );
    if (notRecords.length > 0) {
      refuse(
        `holds ${notRecords.join(", ")} in ${RECORDS_FOLDER}/, which its ${REPORT_FILE} does not list as records the runner wrote`,
      );
    }
  }
  for (const name of files) rmSync(path.join(records, name));
  if (names.includes(RECORDS_FOLDER)) rmdirSync(records);
  rmSync(reportFile);
}

/**
 * Splits CSV text into rows of fields: commas between fields, a field in
 * double quotes where it holds a comma, a quote or a line break, and a
 * quote within one doubled.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStarted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char !== '"') field += char;
      else if (text.charAt(index + 1) === '"') {
        field += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && field === "") {
      quoted = true;
      fieldStarted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
      fieldStarted = true;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text.charAt(index + 1) === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      fieldStarted = false;
    } else {
      field += char;
      fieldStarted = true;
    }
  }
  if (fieldStarted || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

interface Match {
  readonly launchId: string;
  readonly net: string;
}

const MATCH_COLUMNS = [
  "spacex_link",
  "ll2_launch_id",
  "net_utc_as_received",
] as const;

/**
 * The match of each SpaceX link to its Launch Library 2 launch: the
 * launch's id and its `net` exactly as the service gave it.
 */
function readMatches(text: string, file: string): Map<string, Match> {
  const [header, ...rows] = parseCsv(text);
  if (header === undefined) {
    throw new HistoryRunError(`history-runner: ${file} is empty.`);
  }
  const columns = MATCH_COLUMNS.map((name) => {
    const index = header.indexOf(name);
    if (index === -1) {
      throw new HistoryRunError(
        `history-runner: ${file} has no column "${name}"; it needs ${MATCH_COLUMNS.join(", ")}.`,
      );
    }
    return index;
  });
  const matches = new Map<string, Match>();
  rows.forEach((row, index) => {
    if (row.length === 1 && row[0] === "") return;
    if (row.length !== header.length) {
      throw new HistoryRunError(
        `history-runner: ${file}, line ${String(index + 2)}, has ${String(row.length)} fields, and its header ${String(header.length)}.`,
      );
    }
    const [link = "", launchId = "", net = ""] = columns.map(
      (column) => row[column] ?? "",
    );
    if (matches.has(link)) {
      throw new HistoryRunError(
        `history-runner: ${file} matches "${link}" twice; a mission has one launch.`,
      );
    }
    matches.set(link, { launchId, net });
  });
  return matches;
}

interface ListEntry {
  readonly title: string;
  readonly vehicle: string;
  readonly launchSite: string;
  readonly returnSite: string | null;
  readonly missionStatus: string | null;
}

/** The mission list's entries, by link exactly as written. */
function readMissionList(
  json: unknown,
  file: string,
): { entries: number; byLink: Map<string, readonly unknown[]> } {
  if (!Array.isArray(json)) {
    throw new HistoryRunError(
      `history-runner: ${file} is not a list of missions.`,
    );
  }
  const byLink = new Map<string, unknown[]>();
  for (const entry of json as readonly unknown[]) {
    if (!isRecord(entry) || typeof entry.link !== "string") continue;
    const entries = byLink.get(entry.link) ?? [];
    entries.push(entry);
    byLink.set(entry.link, entries);
  }
  return { entries: json.length, byLink };
}

const optionalString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

/** One list entry's fields the assembly takes, or why it cannot be read. */
function listEntryFields(entry: unknown): ListEntry | string {
  if (!isRecord(entry)) return "the entry is not an object";
  const { title, vehicle, launchSite } = entry;
  const returnSite = entry.returnSite ?? null;
  const missionStatus = entry.missionStatus ?? null;
  if (typeof title !== "string") return "its title is not text";
  if (typeof vehicle !== "string") return "its vehicle is not text";
  if (typeof launchSite !== "string") return "its launch site is not text";
  if (!optionalString(returnSite)) return "its return site is not text";
  if (!optionalString(missionStatus)) return "its status is not text";
  return { title, vehicle, launchSite, returnSite, missionStatus };
}

const TIMELINE_KEYS = ["preLaunchTimeline", "postLaunchTimeline"] as const;

/**
 * A detail's two timelines as `generateEvents` takes them, each entry's
 * `id`, `time` and `description` exactly as written; `null` for a timeline
 * the detail does not have. Or why they cannot be read.
 */
function timelinesOf(
  detail: Record<string, unknown>,
): SpaceXTimelines | string {
  const read: Partial<Record<(typeof TIMELINE_KEYS)[number], unknown>> = {};
  for (const key of TIMELINE_KEYS) {
    const timeline = detail[key];
    const entries = isRecord(timeline) ? timeline.timelineEntries : timeline;
    if (entries === null || entries === undefined) {
      read[key] = null;
      continue;
    }
    if (!isRecord(timeline) || !Array.isArray(entries)) {
      return `its ${key} is not a timeline with a list of entries`;
    }
    const kept: SpaceXTimelineEntry[] = [];
    for (const [index, entry] of (entries as readonly unknown[]).entries()) {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "number" ||
        !Number.isInteger(entry.id) ||
        typeof entry.time !== "string" ||
        typeof entry.description !== "string"
      ) {
        return `its ${key}'s entry ${String(index)} has no whole-number id, or a time or description that is not text`;
      }
      kept.push({
        id: entry.id,
        time: entry.time,
        description: entry.description,
      });
    }
    read[key] = kept;
  }
  return {
    preLaunchTimeline: read.preLaunchTimeline as
      readonly SpaceXTimelineEntry[] | null,
    postLaunchTimeline: read.postLaunchTimeline as
      readonly SpaceXTimelineEntry[] | null,
  };
}

function runnerReport(code: RunnerReportCode, message: string): RunReport {
  return {
    code,
    severity: RUNNER_REPORT_SEVERITIES[code],
    message,
    entries: [],
    vehicleIds: [],
  };
}

const fromLibrary = (report: GenerationReport): RunReport => ({
  code: report.code,
  severity: report.severity,
  message: report.message,
  entries: report.entries.map(({ timeline, entryId }) => ({
    timeline,
    entryId,
  })),
  vehicleIds: [...report.vehicleIds],
});

/** An instant written to the second, as `tZero.utc` must be. */
const TO_THE_SECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/**
 * T-zero from Launch Library 2's `net`, as given, with its seconds, stated
 * to the minute: the project's finding about those times.
 */
function tZeroFrom(match: Match): SuppliedTZero {
  return {
    utc: match.net,
    precision: "minute",
    source: launchLibrary2LaunchAddress(match.launchId),
    sourceField: "net",
    note: "Launch Library 2's net for the launch matched to this mission, as the service gave it, with its seconds. Stated to the minute, the project's finding about these times; the status file carries the precision, and the page gives the times of day that count from T-zero to the minute.",
  };
}

interface References {
  readonly eventCatalog: ReturnType<typeof readEventCatalog>;
  readonly wordings: ReturnType<typeof readEventWordings>;
  readonly sites: ReturnType<typeof readSites>;
  readonly siteNames: ReturnType<typeof readSpaceXSiteNames>;
  readonly landingLocations: LandingLocations;
  readonly timelineTypes: LaunchLibrary2TimelineTypes;
  readonly profiles: readonly VehicleProfile[];
  readonly usualLaunchDirections: UsualLaunchDirectionTable;
}

/**
 * The table of known orbits the runner gives `drawAscentToStaging`: none.
 * A past mission is drawn by rule 3 alone, as far as staging, the project's
 * choice (README, "Generating past missions"), so no row
 * of `data/known-orbits.json` (rule 2) holds one back, and the runner does
 * not read the table.
 */
const NO_KNOWN_ORBITS: KnownOrbitTable = new Map();

/** Launch Library 2's `mission.orbit.abbrev` for a saved launch, where it is text. */
function orbitTypeOf(launch: unknown): string | undefined {
  const mission = isRecord(launch) ? launch.mission : undefined;
  const orbit = isRecord(mission) ? mission.orbit : undefined;
  const abbrev = isRecord(orbit) ? orbit.abbrev : undefined;
  return typeof abbrev === "string" ? abbrev : undefined;
}

/** Reads the data files the runner needs, noting each one's SHA-256. */
function readReferences(): {
  references: References;
  digests: Record<string, string>;
} {
  const digests: Record<string, string> = {};
  const json = (...parts: string[]): unknown => {
    const name = path.posix.join("data", ...parts);
    const text = readText(path.join(dataFolder, ...parts), name);
    digests[name] = sha256(text);
    return parseJson(text, name);
  };
  const eventNames = json("event-names.json");
  const eventCatalog = readEventCatalog(eventNames);
  const wordings = readEventWordings(eventNames, eventCatalog);
  const sites = readSites(json("sites.json"));
  const siteNames = readSpaceXSiteNames(json("spacex-site-names.json"), sites);
  const landingLocations = readLaunchLibrary2LandingLocations(
    json("launch-library-2-landing-locations.json"),
    sites,
  );
  const timelineTypes = readLaunchLibrary2TimelineTypes(
    json("launch-library-2-timeline-types.json"),
    eventCatalog,
  );
  const profiles = readdirSync(path.join(dataFolder, "vehicle-profiles"))
    .filter((name) => name.endsWith(".json"))
    .sort(byCodeUnits)
    .map((name) =>
      readVehicleProfile(json("vehicle-profiles", name), eventCatalog),
    );
  const usualLaunchDirections = readUsualLaunchDirections(
    json("usual-launch-directions.json"),
    sites,
  );
  return {
    references: {
      eventCatalog,
      wordings,
      sites,
      siteNames,
      landingLocations,
      timelineTypes,
      profiles,
      usualLaunchDirections,
    },
    digests,
  };
}

interface Detail {
  readonly file: string;
  readonly json: Record<string, unknown>;
}

/** The saved details, by the link each names in its `missionId`. */
function readDetails(folder: string): Map<string, Detail> {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    throw new HistoryRunError(
      `history-runner: cannot read the details folder ${folder}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const details = new Map<string, Detail>();
  for (const file of names
    .filter((name) => name.endsWith(".json"))
    .sort(byCodeUnits)) {
    const json = parseJson(
      readText(path.join(folder, file), "a mission detail"),
      file,
    );
    if (!isRecord(json) || typeof json.missionId !== "string") {
      throw new HistoryRunError(
        `history-runner: ${file} is not a mission detail: it has no missionId.`,
      );
    }
    const earlier = details.get(json.missionId);
    if (earlier !== undefined) {
      throw new HistoryRunError(
        `history-runner: ${earlier.file} and ${file} are both details of "${json.missionId}".`,
      );
    }
    details.set(json.missionId, { file, json });
  }
  return details;
}

interface Overlay {
  readonly file: string;
  readonly overlay: MissionOverlay;
}

/**
 * The overlays, by the mission each is for, and each file's SHA-256. A
 * folder that does not exist holds none. An overlay that cannot be read,
 * or whose file is not named after its mission, stops the run.
 */
function readOverlays(folder: string): {
  overlays: Map<string, Overlay>;
  digests: Record<string, string>;
} {
  const overlays = new Map<string, Overlay>();
  const digests: Record<string, string> = {};
  if (!existsSync(folder)) return { overlays, digests };
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    throw new HistoryRunError(
      `history-runner: cannot read the overlays folder ${folder}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  for (const file of names
    .filter((name) => name.endsWith(".json"))
    .sort(byCodeUnits)) {
    const text = readText(path.join(folder, file), "an overlay");
    digests[file] = sha256(text);
    let overlay: MissionOverlay;
    try {
      overlay = readMissionOverlay(parseJson(text, file));
    } catch (error) {
      if (!(error instanceof MalformedTrajectoriesError)) throw error;
      throw new HistoryRunError(
        `history-runner: the overlay ${file} cannot be read: ${error.message}`,
        { cause: error },
      );
    }
    if (file !== `${overlay.missionId}.json`) {
      throw new HistoryRunError(
        `history-runner: the overlay ${file} is for "${overlay.missionId}", so its file must be named ${overlay.missionId}.json.`,
      );
    }
    overlays.set(overlay.missionId, { file, overlay });
  }
  return { overlays, digests };
}

/**
 * Launch Library 2's launches, by id, from every `.json` file in the
 * folder, each a response of its launches list, and each file's SHA-256.
 * A launch given twice must be given the same both times. A file that is
 * not such a response, or a launch given twice otherwise, stops the run.
 */
function readLaunches(folder: string): {
  launches: Map<string, unknown>;
  digests: Record<string, string>;
} {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch (error) {
    throw new HistoryRunError(
      `history-runner: cannot read the launches folder ${folder}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const launches = new Map<string, unknown>();
  const texts = new Map<string, string>();
  const digests: Record<string, string> = {};
  for (const file of names
    .filter((name) => name.endsWith(".json"))
    .sort(byCodeUnits)) {
    const text = readText(
      path.join(folder, file),
      "a Launch Library 2 response",
    );
    digests[file] = sha256(text);
    const json = parseJson(text, file);
    if (!isRecord(json) || !Array.isArray(json.results)) {
      throw new HistoryRunError(
        `history-runner: ${file} is not a Launch Library 2 launches response: it has no list of results.`,
      );
    }
    for (const launch of json.results as unknown[]) {
      if (!isRecord(launch) || typeof launch.id !== "string") {
        throw new HistoryRunError(
          `history-runner: ${file} holds a launch with no id.`,
        );
      }
      const same = JSON.stringify(launch);
      const earlier = texts.get(launch.id);
      if (earlier !== undefined && earlier !== same) {
        throw new HistoryRunError(
          `history-runner: the launches give "${launch.id}" twice, differently, the second time in ${file}.`,
        );
      }
      texts.set(launch.id, same);
      launches.set(launch.id, launch);
    }
  }
  return { launches, digests };
}

interface Generated {
  readonly outcome: MissionOutcome;
  /** The record's text, where the mission published. */
  readonly recordText?: string;
}

/** One mission, from its detail to its record, through every check. */
function generateOne(
  link: string,
  detail: Detail,
  listEntries: readonly unknown[],
  match: Match | undefined,
  overlay: Overlay | undefined,
  launches: ReadonlyMap<string, unknown> | undefined,
  references: References,
  repeatedTitles: ReadonlyMap<string, readonly string[]>,
  publishedAtMs: number,
): Generated {
  const reports: RunReport[] = [];
  const launchLibrary2 =
    match === undefined ? null : { launchId: match.launchId, net: match.net };
  const base = {
    link,
    title: null,
    name: null,
    detailFile: detail.file,
    launchLibrary2,
    launchLibrary2Outcomes: [],
    record: null,
  };
  // The overlay's file once generateEvents is reached, and not before.
  let laid: string | null = null;
  const refused = (
    refusedAt: Stage,
    title: string | null,
    name: string | null = null,
  ): Generated => ({
    outcome: {
      ...base,
      title,
      name,
      overlay: laid,
      outcome: "refused",
      refusedAt,
      reports,
    },
  });

  const [entry, ...more] = listEntries;
  if (entry === undefined || more.length > 0) {
    reports.push(
      runnerReport(
        "list-entry-not-one",
        `The mission list has ${String(listEntries.length)} entries with the link "${link}"; the runner takes the mission's title, rocket and sites from exactly one.`,
      ),
    );
    return refused("runner", null);
  }
  const fields = listEntryFields(entry);
  if (typeof fields === "string") {
    reports.push(
      runnerReport(
        "list-entry-not-read",
        `The mission list's entry for "${link}" cannot be read: ${fields}.`,
      ),
    );
    return refused("runner", null);
  }
  const timelines = timelinesOf(detail.json);
  if (typeof timelines === "string") {
    reports.push(
      runnerReport(
        "timeline-not-read",
        `The mission detail ${detail.file} cannot be read: ${timelines}.`,
      ),
    );
    return refused("runner", fields.title);
  }

  // T-zero comes from the matched launch's net alone; where there is none,
  // the assembly's refusal says why.
  let tZero: SuppliedTZero | NoTZero;
  let tZeroRefused = false;
  if (match === undefined) {
    tZero = {
      why: "the runner takes T-zero only from the Launch Library 2 launch matched to the mission, and the matches name none",
    };
    reports.push(
      runnerReport(
        "no-launch-library-2-match",
        `The matches name no Launch Library 2 launch for "${link}", so no T-zero is supplied.`,
      ),
    );
  } else if (!TO_THE_SECOND.test(match.net)) {
    tZeroRefused = true;
    tZero = {
      why: `the runner takes T-zero only from the matched Launch Library 2 launch's net, which the match gives as ${JSON.stringify(match.net)}, not written to the second`,
    };
    reports.push(
      runnerReport(
        "t-zero-not-to-the-second",
        `The match gives Launch Library 2's net for "${link}" as "${match.net}", not an instant written to the second such as 2030-01-02T03:04:05Z. T-zero is taken as the service gave it, with its seconds, and never filled in, so none is supplied.`,
      ),
    );
  } else {
    tZero = tZeroFrom(match);
  }

  // Its Launch Library 2 launch, where the launches were given and hold
  // it: its timeline gives the events where SpaceX's detail has none, and
  // its landings the outcomes, below.
  const launch =
    launches === undefined || match === undefined
      ? undefined
      : launches.get(match.launchId);

  // The overlay's event items are laid by generateEvents, before its
  // checks, and its other items by applyOverlay, after the assembly.
  laid = overlay?.file ?? null;
  const events = generateEvents(
    // A liftoff is added at T-zero where the timelines list none.
    {
      rocket: fields.vehicle,
      timelines,
      hasTZero: !("why" in tZero),
      ...(launch === undefined ? {} : { launchLibrary2Launch: launch }),
    },
    {
      eventCatalog: references.eventCatalog,
      wordings: references.wordings,
      launchLibrary2TimelineTypes: references.timelineTypes,
    },
    overlay?.overlay,
  );

  const assembled = assembleMissionRecord(
    { link, listEntry: fields, events, tZero, repeatedTitles },
    {
      eventCatalog: references.eventCatalog,
      sites: references.sites,
      siteNames: references.siteNames,
    },
  );
  // The library's reports first, then the runner's, as each step adds them.
  reports.unshift(...assembled.reports.map(fromLibrary));
  if (events.refused) return refused("generateEvents", fields.title);
  if (tZeroRefused) return refused("runner", fields.title);
  if (assembled.refused) return refused("assembleMissionRecord", fields.title);

  // The mission's hand facts, where it has any, over its generated record.
  const overlaid =
    overlay === undefined
      ? assembled
      : applyOverlay(assembled.record, overlay.overlay, {
          eventCatalog: references.eventCatalog,
          sites: references.sites,
        });
  reports.splice(
    assembled.reports.length,
    0,
    ...(overlaid === assembled ? [] : overlaid.reports.map(fromLibrary)),
  );
  if (overlaid.refused) {
    return refused(
      "applyOverlay",
      fields.title,
      assembled.record.mission.title,
    );
  }

  // Its outcomes from its Launch Library 2 launch, where the launches were
  // given and hold it; the overlay's hand outcomes hold over them.
  if (launches !== undefined && match !== undefined && launch === undefined) {
    reports.push(
      runnerReport(
        "launch-library-2-launch-not-saved",
        `The launches given do not hold "${match.launchId}", the Launch Library 2 launch matched to "${link}", so no outcome is given from it.`,
      ),
    );
  }
  const withOutcomes =
    launch === undefined
      ? undefined
      : addLaunchLibrary2Outcomes(overlaid, launch, {
          eventCatalog: references.eventCatalog,
          sites: references.sites,
          landingLocations: references.landingLocations,
        });
  if (withOutcomes !== undefined) {
    reports.push(...withOutcomes.reports.map(fromLibrary));
    if (withOutcomes.refused) {
      return refused(
        "addLaunchLibrary2Outcomes",
        fields.title,
        overlaid.plan.title,
      );
    }
  }
  const outcomed = withOutcomes ?? overlaid;
  const given = withOutcomes?.given ?? [];

  // Rule 3 of the spec's "Launch direction and target orbit", after the
  // overlay and the outcomes: a past Falcon 9 or Starship is drawn as far
  // as staging, on a heading from its Launch Library 2 launch's orbit type
  // or its pad's usual direction, marked approximate (the flight model's
  // drawAscentToStaging). It leaves alone a rocket it is not written for,
  // and a record whose overlay gives a plan. Rule 3 alone: no table of
  // known orbits is given (NO_KNOWN_ORBITS), and no similar launch's orbit
  // is looked for. A mission the rule cannot draw keeps its events alone.
  const orbitType = orbitTypeOf(launch);
  const staged = drawAscentToStaging(
    {
      // The record with its outcomes, typed as the overlaid record they
      // were laid on; drawAscentToStaging copies whatever else it holds.
      record: outcomed.record as MissionToDrawToStaging["record"],
      plan: outcomed.plan,
    },
    {
      ...(launch === undefined || match === undefined
        ? {}
        : { launchId: match.launchId }),
      ...(orbitType === undefined ? {} : { orbitType }),
    },
    {
      eventCatalog: references.eventCatalog,
      sites: references.sites,
      usualLaunchDirections: references.usualLaunchDirections,
      knownOrbits: NO_KNOWN_ORBITS,
      profiles: references.profiles,
    },
  );
  if (staged.refused) {
    reports.push(
      runnerReport(
        "ascent-not-drawn-refused",
        `drawAscentToStaging refused the record with its ascent as far as staging laid in, so the mission is published with its events alone: ${staged.reports.map(({ code, message }) => `${code}: ${message}`).join(" ")}`,
      ),
    );
  } else if (!(staged.drawn && staged.display !== undefined)) {
    // Not drawn: the rule's own note says why. A drawn record's notes wait
    // until it is known to publish, below, so that a fallback to the events
    // alone does not also say it was drawn.
    reports.push(...staged.reports.map(fromLibrary));
  }

  // Publishes the record as the site's build does, and checks its three
  // files; the reports of what held it back, where something did.
  const publishAndCheck = (
    plan: MissionPlan,
    display: MissionDisplay,
  ):
    | { readonly refusedAt: Stage; readonly reports: readonly RunReport[] }
    | undefined => {
    let files: readonly { readonly path: string; readonly text: string }[];
    try {
      // As the site's build does: a profile only for a vehicle with a planned end.
      const needsProfile = plan.vehicles.some(
        ({ plannedEnd }) => plannedEnd !== undefined,
      );
      const profile = needsProfile
        ? vehicleProfileFor(plan, references.profiles)
        : undefined;
      files = publishMission(
        {
          missionId: display.missionId,
          plan,
          display,
          ...(profile === undefined ? {} : { profile }),
        },
        { publishedAtMs, revisions: FIRST_REVISIONS },
      ).files;
    } catch (error) {
      if (!(error instanceof PublishingError)) throw error;
      return {
        refusedAt: "publishMission",
        reports: [runnerReport("refused-by-the-publisher", error.message)],
      };
    }

    const text = (suffix: string): string | undefined =>
      files.find(({ path: file }) => file.endsWith(suffix))?.text;
    const missionText = text("/mission.json");
    const statusText = text("/status.json");
    const trajectoryText = files.find(
      ({ path: file }) =>
        !file.endsWith("/mission.json") && !file.endsWith("/status.json"),
    )?.text;
    const found =
      missionText === undefined ||
      statusText === undefined ||
      trajectoryText === undefined
        ? [
            {
              path: "",
              message: `the publisher wrote ${files.map(({ path: file }) => file).join(", ")}, not a mission file, a status file and a trajectory file`,
            },
          ]
        : crossFileInconsistencies({
            mission: parseMissionFile(missionText),
            status: parseStatusFile(statusText),
            trajectories: parseTrajectoryFile(trajectoryText),
            presentMs: publishedAtMs,
          });
    return found.length === 0
      ? undefined
      : {
          refusedAt: "crossFileInconsistencies",
          reports: found.map(({ path: where, message }) =>
            runnerReport("files-do-not-agree", `${where}: ${message}`),
          ),
        };
  };

  // The record with its ascent, where the rule drew one and it publishes;
  // otherwise the record with its events alone, as before.
  let published: {
    /** Written as it is, with JSON.stringify. */
    readonly record: unknown;
    readonly plan: MissionPlan;
    readonly display: MissionDisplay;
  } = outcomed;
  if (!staged.refused && staged.drawn && staged.display !== undefined) {
    const drawn = {
      record: staged.record,
      plan: staged.plan,
      display: staged.display,
    };
    const held = publishAndCheck(drawn.plan, drawn.display);
    if (held === undefined) {
      published = drawn;
      reports.push(...staged.reports.map(fromLibrary));
    } else {
      reports.push(
        runnerReport(
          "ascent-not-drawn-not-published",
          `The record with its ascent as far as staging laid in is held at ${held.refusedAt}, so the mission is published with its events alone: ${held.reports.map(({ message }) => message).join(" ")}`,
        ),
      );
    }
  }
  if (published === outcomed) {
    const held = publishAndCheck(outcomed.plan, outcomed.display);
    if (held !== undefined) {
      reports.push(...held.reports);
      return refused(held.refusedAt, fields.title, outcomed.plan.title);
    }
  }
  const { record, plan, display } = published;
  const name = plan.title;

  return {
    outcome: {
      ...base,
      title: fields.title,
      name,
      overlay: laid,
      outcome: "published",
      refusedAt: null,
      launchLibrary2Outcomes: given.map(({ vehicleId, kind }) => ({
        vehicleId,
        kind,
      })),
      record: path.posix.join(RECORDS_FOLDER, `${display.missionId}.json`),
      reports,
    },
    recordText: `${JSON.stringify(record, null, 2)}\n`,
  };
}

function countReports(
  missions: readonly MissionOutcome[],
): HistoryRunReport["counts"] {
  const refusedAt: Record<string, number> = {};
  const byCode = new Map<
    string,
    { severity: string; missions: number; reports: number }
  >();
  for (const mission of missions) {
    if (mission.refusedAt !== null) {
      refusedAt[mission.refusedAt] = (refusedAt[mission.refusedAt] ?? 0) + 1;
    }
    const seen = new Set<string>();
    for (const { code, severity } of mission.reports) {
      const count = byCode.get(code) ?? { severity, missions: 0, reports: 0 };
      count.reports += 1;
      if (!seen.has(code)) count.missions += 1;
      seen.add(code);
      byCode.set(code, count);
    }
  }
  const publishedMissions = missions.filter(
    ({ outcome }) => outcome === "published",
  );
  const published = publishedMissions.length;
  const given = publishedMissions.flatMap(
    ({ launchLibrary2Outcomes }) => launchLibrary2Outcomes,
  );
  const ofKind = (kind: OutcomeKind): number =>
    given.filter((one) => one.kind === kind).length;
  return {
    missions: missions.length,
    published,
    refused: missions.length - published,
    refusedAt: Object.fromEntries(
      Object.entries(refusedAt).sort(([a], [b]) => byCodeUnits(a, b)),
    ),
    launchLibrary2Outcomes: {
      missions: publishedMissions.filter(
        ({ launchLibrary2Outcomes }) => launchLibrary2Outcomes.length > 0,
      ).length,
      asPlanned: ofKind("as-planned"),
      notAsPlanned: ofKind("not-as-planned"),
      lost: ofKind("lost"),
    },
    byCode: Object.fromEntries(
      [...byCode].sort(([a], [b]) => byCodeUnits(a, b)),
    ),
  };
}

/**
 * Runs the history runner: generates, assembles, publishes and checks
 * every mission with a saved detail, and writes each published record to
 * `<output>/missions/<mission id>.json` and the report to
 * `<output>/report.json`. The same inputs give the same bytes.
 */
export function runHistory(options: HistoryRunOptions): HistoryRunReport {
  checkOutputFolder(options.output, options.repositoryRoot);
  const { references, digests } = readReferences();
  const listText = readText(options.missionList, "the mission list");
  const { entries, byLink } = readMissionList(
    parseJson(listText, options.missionList),
    options.missionList,
  );
  const matchesText = readText(options.matches, "the matches");
  const matches = readMatches(matchesText, options.matches);
  const details = readDetails(options.details);
  const overlaysRead = readOverlays(options.overlays ?? OVERLAYS_FOLDER);
  const launchesRead =
    options.launches === undefined ? undefined : readLaunches(options.launches);
  // A title is repeated if it would name two or more missions of SpaceX's
  // whole list, not only of those with a saved detail.
  const repeatedTitles = repeatedSpaceXTitles(
    [...byLink].flatMap(([link, linkEntries]) =>
      linkEntries.flatMap((entry) =>
        isRecord(entry) && typeof entry.title === "string"
          ? [{ link, title: entry.title }]
          : [],
      ),
    ),
  );

  const generated = [...details]
    .sort(([a], [b]) => byCodeUnits(a, b))
    .map(([link, detail]) =>
      generateOne(
        link,
        detail,
        byLink.get(link) ?? [],
        matches.get(link),
        overlaysRead.overlays.get(link),
        launchesRead?.launches,
        references,
        repeatedTitles,
        options.publishedAtMs,
      ),
    );
  const missions = generated.map(({ outcome }) => outcome);

  const report: HistoryRunReport = {
    about:
      "The history runner's report: every mission with a saved SpaceX mission detail, whether its generated record was published or refused, and every report on it. Made from SpaceX's files; keep it, and the records beside it, outside the repository.",
    writtenBy: WRITTEN_BY,
    inputs: {
      missionList: {
        file: path.basename(options.missionList),
        sha256: sha256(listText),
        entries,
      },
      details: { files: details.size },
      matches: {
        file: path.basename(options.matches),
        sha256: sha256(matchesText),
        rows: matches.size,
      },
      launches:
        launchesRead === undefined
          ? null
          : {
              files: launchesRead.digests,
              launches: launchesRead.launches.size,
            },
      data: digests,
      overlays: {
        files: overlaysRead.digests,
        withoutADetail: [...overlaysRead.overlays.keys()]
          .filter((link) => !details.has(link))
          .sort(byCodeUnits),
      },
    },
    counts: countReports(missions),
    missionsSharingAName: missionsSharingAName(
      missions.flatMap(({ link, name, outcome }) =>
        outcome === "published" && name !== null ? [{ link, name }] : [],
      ),
    ),
    missions,
  };

  prepareOutputFolder(options.output);
  const records = path.join(options.output, RECORDS_FOLDER);
  mkdirSync(records, { recursive: true });
  for (const { outcome, recordText } of generated) {
    if (recordText === undefined || outcome.record === null) continue;
    writeFileSync(path.join(options.output, outcome.record), recordText);
  }
  writeFileSync(
    path.join(options.output, REPORT_FILE),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  return report;
}
