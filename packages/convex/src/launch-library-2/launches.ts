import {
  boolean,
  finiteNumber,
  identifier,
  integer,
  isWellFormed,
  orNull,
  readSourceFile,
  REJECTED,
  text,
  type JsonObject,
  type Path,
  type ReadResult,
  type Rule,
  type ShapeCheck,
} from "../read-result";
import { utcTime } from "../utc-time";
import { isSpaceXAddress } from "./kept-fields";

/** Launch Library 2's names for what its readers read. */
export type LaunchLibrary2File = "launches";

const FILE_NAME = "Launch Library 2 launches response";

/**
 * An entry of one of Launch Library 2's own lists, such as a launch status
 * or a precision of `net`: its identifier and name, kept as given.
 */
export interface LaunchLibrary2Term {
  id: number;
  name: string;
}

/** An entry of one of Launch Library 2's own lists that also has an abbreviation, such as an orbit category or a landing type. */
export interface LaunchLibrary2AbbreviatedTerm extends LaunchLibrary2Term {
  abbrev: string;
}

/**
 * Where a landing was planned or happened, as Launch Library 2 names it.
 * Only land sites have coordinates there: a droneship or an ocean has
 * `null` for both.
 */
export interface LandingLocation {
  /**
   * `id`, Launch Library 2's number for the location, by which the
   * generator's outcomes look it up (data/launch-library-2-landing-locations.json).
   */
  id: number;
  /** `name`, such as "A Shortfall of Gravitas" or "Orbital Launch Mount B". */
  name: string;
  /** `abbrev`, such as "ASOG" or "OLM-B". */
  abbrev: string;
  /** `latitude`, or `null` when Launch Library 2 gives none. */
  latitudeDegrees: number | null;
  /** `longitude`, or `null` when Launch Library 2 gives none. */
  longitudeDegrees: number | null;
}

/**
 * A stage's landing as Launch Library 2 records it.
 *
 * `attempted` and `succeeded` are the judgments of Launch Library 2's
 * editors, not measurements, and can mislead. In the Flight 15 response
 * Booster 22's landing is `attempted: true`, `succeeded: false`, while its
 * description says it "did not attempt a return" and splashed down in the
 * Gulf of Mexico. So `succeeded: false` does not mean the vehicle was lost,
 * and the description is the only place such nuance appears.
 */
export interface StageLanding {
  /** `landing.attempt`. */
  attempted: boolean;
  /**
   * `landing.success`. `null` means not reported, as for Ship 42 in the
   * Flight 15 response, and may be stale: check the launch's
   * `lastUpdatedMs`.
   */
  succeeded: boolean | null;
  /** `landing.description`, Launch Library 2's own words. */
  description: string;
  /**
   * `landing.landing_location`. `null` when Launch Library 2 gives none,
   * or when it did not read (a difference says so). Its name can disagree
   * with the description: in the main service's Flight 15 record of
   * 2026-11-15 it is "Orbital Launch Mount B" while the description says the
   * booster splashed down in the Gulf of Mexico.
   */
  location: LandingLocation | null;
  /**
   * `landing.type`, such as id 2, "Return to Launch Site", "RTLS". `null`
   * when Launch Library 2 gives none, or when it did not read.
   */
  type: LaunchLibrary2AbbreviatedTerm | null;
  /**
   * `landing.downrange_distance`, in kilometers as Launch Library 2 gives
   * it; a default per droneship rather than a measurement. `null` when it
   * gives none, or when it did not read.
   */
  downrangeDistanceKm: number | null;
}

/**
 * One booster's or stage's entry in a launch. Launch Library 2 lists
 * boosters and first stages under `rocket.launcher_stage` and spacecraft
 * that land themselves, such as Starship's ship, under
 * `rocket.spacecraft_stage`.
 */
export interface LaunchLibrary2Stage {
  /**
   * Which of the two lists the stage is in: `"launcherStage"` for
   * `launcher_stage`, `"spacecraftStage"` for `spacecraft_stage`.
   */
  stageKind: "launcherStage" | "spacecraftStage";
  /**
   * The `serial_number` of the stage's `launcher` or `spacecraft`, such as
   * "Booster 22" or "S42". `null` when either is `null`, assumed to mean
   * not yet assigned, or when it did not read (a difference says so).
   */
  serialNumber: string | null;
  /**
   * `landing`. `null` when Launch Library 2 gives none, assumed to mean no
   * landing is planned or recorded, or when it did not read (a difference
   * says so).
   */
  landing: StageLanding | null;
}

/**
 * One launch from a Launch Library 2 launches response, with only what the
 * spec uses it for: the fallback T-zero, and outcomes.
 *
 * The identity, status and scheduled time and window must read for the
 * launch to be kept. Every other part is read on its own: one that is
 * `null` where that may be a normal state is `null` here with no
 * difference, and one with another shape is `null` or left out with a
 * difference, so that a booster's serial number cannot cost the fallback
 * T-zero.
 */
export interface LaunchLibrary2Launch {
  /** Launch Library 2's identifier for the launch, a UUID. */
  id: string;
  name: string;
  /**
   * `status`, as Launch Library 2 gives it, such as id 9, "Payload
   * Deployed". Not mapped to the project's mission states here. It can lag
   * ("Holds, scrubs and failures" in docs/spec/live-mode.md): see
   * `lastUpdatedMs`.
   */
  status: LaunchLibrary2Term;
  /**
   * `last_updated`, when Launch Library 2's editors last changed the
   * record, as a UTC instant in milliseconds since the Unix epoch. It says
   * how old the status and the landings' outcomes may be.
   */
  lastUpdatedMs: number;
  /**
   * `net`, Launch Library 2's scheduled time of liftoff, as a UTC instant in
   * milliseconds since the Unix epoch. It is the fallback T-zero (see
   * "Timing sources, in order" in docs/spec/live-mode.md).
   */
  scheduledTZeroMs: number;
  /**
   * `net_precision`, such as id 0, "Second". `null` when Launch Library 2
   * gives none, assumed to be normal for an Upcoming launch, or when it did
   * not read (a difference says so).
   */
  scheduledTZeroPrecision: LaunchLibrary2Term | null;
  /** `window_start` and `window_end`: the launch window. */
  launchWindow: { openMs: number; closeMs: number };
  /** `pad`, or `null` when it did not read (a difference says so). */
  pad: {
    id: number;
    name: string;
    /** As given. Launch Library 2 states no datum; WGS 84 is assumed elsewhere. */
    latitudeDegrees: number;
    longitudeDegrees: number;
  } | null;
  /**
   * `rocket.configuration.name`, such as "Falcon 9", "Falcon Heavy" or
   * "Starship". `null` when it did not read (a difference says so).
   */
  rocketName: string | null;
  /**
   * `mission`: its `name`, such as "Starlink Group 10-41" or "Crew-13",
   * its `orbit`, a category with no numbers, such as "Low Earth Orbit", and
   * its `type`, such as "Communications" or "Government/Top Secret", which
   * the CelesTrak job's skip rule reads (src/celestrak/skip-rule.ts).
   * `null` when Launch Library 2 gives none, assumed to be normal for a
   * launch whose mission is not yet known, or when it did not read; its
   * `orbit` is `null` in the same cases. `type` is `null` when Launch
   * Library 2 gives `null`, an empty string or no field, or when it did not
   * read (a difference says so); optional only because launches stored
   * before it was read lack it, and the reader always sets it.
   */
  mission: {
    name: string;
    orbit: LaunchLibrary2AbbreviatedTerm | null;
    type?: string | null;
  } | null;
  /**
   * The `url` of each of `info_urls` that is on SpaceX's own site
   * (spacex.com or a subdomain, `isSpaceXAddress`), such as SpaceX's page for
   * the mission, verbatim and in the order given. Every other link is left
   * out without a difference: the match needs only SpaceX's, and the others
   * include people's social media accounts. One that did not read is left
   * out, with a difference.
   */
  spaceXInfoUrls: string[];
  /**
   * The `info_url` of each of the editors' `updates` that is on SpaceX's own
   * site, verbatim and in the order given; the others, and those that are
   * `null` or empty, are left out without a difference. Nothing else of an
   * update is read: not its comment, and never who wrote it.
   */
  spaceXUpdateUrls: string[];
  /**
   * `failreason`, or `null` when it is empty, as it is in the Flight 15
   * response, when it is `null`, assumed to mean nothing reported, or when
   * it did not read (a difference says so).
   */
  failReason: string | null;
  /**
   * One per stage in `launcher_stage` and then `spacecraft_stage`, in the
   * order given. A stage that did not read is left out, with a difference.
   */
  stages: LaunchLibrary2Stage[];
  /**
   * `launch_designator`: the launch's international designator without a
   * piece, such as "2026-157", which CelesTrak's orbit data is asked by
   * (src/celestrak/requests.ts). It is given only once the US catalog has
   * the launch's objects, days after liftoff, and never for a launch whose
   * objects are not cataloged. `null` when Launch Library 2 gives `null`,
   * an empty string or no field, and when it is not of the form `yyyy-nnn`,
   * such as "1026-U03" (a difference says so). Optional only because
   * launches stored before it was read lack it; the reader always sets it.
   */
  launchDesignator?: string | null;
}

/** One page of a launches response. */
export interface LaunchLibrary2LaunchesPage {
  /** The page's launches that read. */
  launches: LaunchLibrary2Launch[];
  /**
   * Whether this is the last page: `true` when `next` is `null`. When it
   * is `false`, more launches match the query than this page holds, so the
   * page is not the whole answer.
   */
  isLastPage: boolean;
}

/** More than this is reported, not walked. Launch Library 2 pages hold at most 100. */
const MAX_LAUNCHES = 1000;
const MAX_STAGES = 100;
/** The 207 launches of 2026-11-15 had at most 3 info URLs and 37 updates each. */
const MAX_INFO_URLS = 50;
const MAX_UPDATES = 200;
const MAX_URL_LENGTH = 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid: Rule<string> = {
  expected: "a UUID in lowercase hexadecimal",
  accept: (value) =>
    typeof value === "string" && UUID.test(value) ? value : REJECTED,
  fallback: "",
};
const termId = integer("a whole number from 0 to 1000000", 0, 1_000_000);
const time = utcTime("Z");
const latitude = finiteNumber("degrees from -90 to 90", -90, 90);
const longitude = finiteNumber("degrees from -180 to 180", -180, 180);
/**
 * An address an editor entered, kept verbatim: whoever compares it with
 * another normalizes both. It must only be safe to store and quote.
 */
const address: Rule<string> = {
  expected: `a non-empty string of at most ${String(MAX_URL_LENGTH)} characters of well-formed Unicode without control characters`,
  accept: (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_URL_LENGTH &&
    !CONTROL_CHARACTER.test(value) &&
    isWellFormed(value)
      ? value
      : REJECTED,
  fallback: "",
};
const CONTROL_CHARACTER = /\p{Cc}/u;
/** A launch's international designator without a piece: a year and a launch number. */
export const LAUNCH_DESIGNATOR = /^\d{4}-\d{3}$/;
const launchDesignator: Rule<string | null> = {
  expected:
    "null, or a launch's international designator: a year and a launch number, such as 2026-157",
  accept: (value) => {
    if (value === null || value === "") return null;
    return typeof value === "string" && LAUNCH_DESIGNATOR.test(value)
      ? value
      : REJECTED;
  },
  fallback: null,
};
const distance = finiteNumber("kilometers from 0 to 100000", 0, 100_000);
/** `next`, as whether this is the last page. */
const lastPage: Rule<boolean> = {
  expected: "null on the last page, or else the next page's address",
  accept: (value) => {
    if (value === null) return true;
    return typeof value === "string" && value !== "" ? false : REJECTED;
  },
  fallback: true,
};

/**
 * Reads a Launch Library 2 launches response in detailed mode, such as
 * `https://ll.thespacedevs.com/2.3.0/launches/?search=…&mode=detailed`: an
 * object whose `results` holds one page of launches and whose `next` says
 * whether there are more pages. A `next` that is missing or of another
 * type is a shape change, so a page cannot pass for the whole answer.
 *
 * Each launch stands on its own, so one that does not read is left out and
 * the others still read; within a launch, the parts outside its identity,
 * status and scheduled time and window are read on their own (see
 * `LaunchLibrary2Launch`). A page with no launches is a normal answer to a
 * search, not a shape change. The stages and their landings are only in
 * the detailed mode, so another mode is reported.
 *
 * Which fields may be `null` is decided from the Flight 15 response, the
 * one seen, and from which states are plausible: see the package README.
 * `failreason` is an empty string there when there is no reason, and is
 * read as `null`.
 */
export function readLaunchLibrary2Launches(
  input: unknown,
): ReadResult<LaunchLibrary2LaunchesPage, LaunchLibrary2File> {
  return readSourceFile("launches", FILE_NAME, input, (check, value) => {
    const launches: LaunchLibrary2Launch[] = [];
    const response = check.object(value, []);
    if (!response) return { launches, isLastPage: true };
    const isLastPage = check.takeField(response, [], "next", lastPage);
    const results = check.array(
      check.field(response, "results"),
      ["results"],
      MAX_LAUNCHES,
    );
    if (!results) return { launches, isLastPage };
    for (const [index, result] of results.entries()) {
      const launch = check.entry(() =>
        readLaunch(check, result, ["results", index]),
      );
      if (launch) launches.push(launch);
    }
    return { launches, isLastPage };
  });
}

function readLaunch(
  check: ShapeCheck,
  value: unknown,
  at: Path,
): LaunchLibrary2Launch | undefined {
  const launch = check.object(value, at);
  if (!launch) return undefined;
  return {
    id: check.takeField(launch, at, "id", uuid),
    name: check.takeField(launch, at, "name", text),
    status: readTerm(check, launch, at, "status"),
    lastUpdatedMs: check.takeField(launch, at, "last_updated", time),
    scheduledTZeroMs: check.takeField(launch, at, "net", time),
    scheduledTZeroPrecision:
      check.part(() => readTermOrNull(check, launch, at, "net_precision")) ??
      null,
    launchWindow: readLaunchWindow(check, launch, at),
    pad: check.part(() => readPad(check, launch, at)) ?? null,
    failReason:
      check.part(() =>
        emptyAsNull(check.takeField(launch, at, "failreason", orNull(text))),
      ) ?? null,
    ...readRocket(check, launch, at),
    mission: check.part(() => readMission(check, launch, at)) ?? null,
    spaceXInfoUrls: readInfoUrls(check, launch, at),
    spaceXUpdateUrls: readUpdateInfoUrls(check, launch, at),
    launchDesignator: check.has(launch, "launch_designator")
      ? (check.part(() =>
          check.takeField(launch, at, "launch_designator", launchDesignator),
        ) ?? null)
      : null,
  };
}

function emptyAsNull(value: string | null): string | null {
  return value === "" ? null : value;
}

function readLaunchWindow(
  check: ShapeCheck,
  launch: JsonObject,
  at: Path,
): LaunchLibrary2Launch["launchWindow"] {
  const before = check.reported;
  const openMs = check.takeField(launch, at, "window_start", time);
  const closeMs = check.takeField(launch, at, "window_end", time);
  // A window that closes before it opens cannot be interpreted.
  if (check.reported === before && closeMs < openMs) {
    check.report(
      [...at, "window_end"],
      "a time no earlier than window_start",
      check.field(launch, "window_end"),
    );
  }
  return { openMs, closeMs };
}

function readTerm(
  check: ShapeCheck,
  object: JsonObject,
  path: Path,
  name: string,
): LaunchLibrary2Term {
  const at = [...path, name];
  const term = check.object(check.field(object, name), at);
  if (!term) return { id: 0, name: "" };
  return termFields(check, term, at);
}

function readTermOrNull(
  check: ShapeCheck,
  object: JsonObject,
  path: Path,
  name: string,
): LaunchLibrary2Term | null {
  const at = [...path, name];
  const term = check.objectOrNull(check.field(object, name), at);
  if (!term) return null;
  return termFields(check, term, at);
}

function readAbbreviatedTermOrNull(
  check: ShapeCheck,
  object: JsonObject,
  path: Path,
  name: string,
): LaunchLibrary2AbbreviatedTerm | null {
  const at = [...path, name];
  const term = check.objectOrNull(check.field(object, name), at);
  if (!term) return null;
  return {
    ...termFields(check, term, at),
    abbrev: check.takeField(term, at, "abbrev", text),
  };
}

function termFields(
  check: ShapeCheck,
  term: JsonObject,
  at: Path,
): LaunchLibrary2Term {
  return {
    id: check.takeField(term, at, "id", termId),
    name: check.takeField(term, at, "name", text),
  };
}

function readPad(
  check: ShapeCheck,
  launch: JsonObject,
  path: Path,
): NonNullable<LaunchLibrary2Launch["pad"]> {
  const at = [...path, "pad"];
  const pad = check.object(check.field(launch, "pad"), at);
  if (!pad) return { id: 0, name: "", latitudeDegrees: 0, longitudeDegrees: 0 };
  return {
    id: check.takeField(pad, at, "id", termId),
    name: check.takeField(pad, at, "name", text),
    latitudeDegrees: check.takeField(pad, at, "latitude", latitude),
    longitudeDegrees: check.takeField(pad, at, "longitude", longitude),
  };
}

const STAGE_LISTS = [
  { field: "launcher_stage", stageKind: "launcherStage", vehicle: "launcher" },
  {
    field: "spacecraft_stage",
    stageKind: "spacecraftStage",
    vehicle: "spacecraft",
  },
] as const;

/**
 * `rocket`: its configuration's name and its stages. The rocket, its
 * configuration and each stage list are read on their own.
 */
function readRocket(
  check: ShapeCheck,
  launch: JsonObject,
  path: Path,
): Pick<LaunchLibrary2Launch, "rocketName" | "stages"> {
  const stages: LaunchLibrary2Stage[] = [];
  const rocketPath = [...path, "rocket"];
  const rocket = check.part(() =>
    check.object(check.field(launch, "rocket"), rocketPath),
  );
  if (!rocket) return { rocketName: null, stages };
  const configurationPath = [...rocketPath, "configuration"];
  const rocketName =
    check.part(() => {
      const configuration = check.object(
        check.field(rocket, "configuration"),
        configurationPath,
      );
      if (!configuration) return "";
      return check.takeField(configuration, configurationPath, "name", text);
    }) ?? null;
  for (const { field, stageKind, vehicle } of STAGE_LISTS) {
    const listPath = [...rocketPath, field];
    const list =
      check.part(() =>
        check.array(check.field(rocket, field), listPath, MAX_STAGES),
      ) ?? [];
    for (const [index, value] of list.entries()) {
      const stage = check.part(() =>
        readStage(check, value, [...listPath, index], stageKind, vehicle),
      );
      if (stage) stages.push(stage);
    }
  }
  return { rocketName, stages };
}

function readMission(
  check: ShapeCheck,
  launch: JsonObject,
  path: Path,
): LaunchLibrary2Launch["mission"] {
  const at = [...path, "mission"];
  const mission = check.objectOrNull(check.field(launch, "mission"), at);
  if (!mission) return null;
  return {
    name: check.takeField(mission, at, "name", text),
    orbit:
      check.part(() =>
        readAbbreviatedTermOrNull(check, mission, at, "orbit"),
      ) ?? null,
    type: check.has(mission, "type")
      ? (check.part(() =>
          emptyAsNull(check.takeField(mission, at, "type", orNull(text))),
        ) ?? null)
      : null,
  };
}

function readInfoUrls(
  check: ShapeCheck,
  launch: JsonObject,
  path: Path,
): string[] {
  const at = [...path, "info_urls"];
  const list =
    check.part(() =>
      check.array(check.field(launch, "info_urls"), at, MAX_INFO_URLS),
    ) ?? [];
  const urls: string[] = [];
  for (const [index, value] of list.entries()) {
    const url = check.part(() => {
      const entryPath = [...at, index];
      const entry = check.object(value, entryPath);
      if (!entry) return "";
      return check.takeField(entry, entryPath, "url", address);
    });
    if (url !== undefined && isSpaceXAddress(url)) urls.push(url);
  }
  return urls;
}

/**
 * Only each update's `info_url` is read. An update's other fields, among
 * them the editor's username (`created_by`) and picture (`profile_image`),
 * are never looked at, so nothing about who wrote it can reach a value.
 */
function readUpdateInfoUrls(
  check: ShapeCheck,
  launch: JsonObject,
  path: Path,
): string[] {
  const at = [...path, "updates"];
  const list =
    check.part(() =>
      check.array(check.field(launch, "updates"), at, MAX_UPDATES),
    ) ?? [];
  const urls: string[] = [];
  for (const [index, value] of list.entries()) {
    const url = check.part(() => {
      const entryPath = [...at, index];
      const update = check.object(value, entryPath);
      if (!update) return null;
      const field = check.field(update, "info_url");
      // An update with no address, as 2 of 2,338 on 2026-11-15 have.
      if (field === "") return null;
      return check.takeField(update, entryPath, "info_url", orNull(address));
    });
    if (url != null && isSpaceXAddress(url)) urls.push(url);
  }
  return urls;
}

function readStage(
  check: ShapeCheck,
  value: unknown,
  at: Path,
  stageKind: LaunchLibrary2Stage["stageKind"],
  vehicle: "launcher" | "spacecraft",
): LaunchLibrary2Stage | undefined {
  const stage = check.object(value, at);
  if (!stage) return undefined;
  return {
    stageKind,
    serialNumber:
      check.part(() => readSerialNumber(check, stage, at, vehicle)) ?? null,
    landing: check.part(() => readLanding(check, stage, at)) ?? null,
  };
}

function readSerialNumber(
  check: ShapeCheck,
  stage: JsonObject,
  path: Path,
  name: "launcher" | "spacecraft",
): string | null {
  const at = [...path, name];
  const vehicle = check.objectOrNull(check.field(stage, name), at);
  if (!vehicle) return null;
  return check.takeField(vehicle, at, "serial_number", orNull(identifier));
}

function readLanding(
  check: ShapeCheck,
  stage: JsonObject,
  path: Path,
): StageLanding | null {
  const at = [...path, "landing"];
  const landing = check.objectOrNull(check.field(stage, "landing"), at);
  if (!landing) return null;
  return {
    attempted: check.takeField(landing, at, "attempt", boolean),
    succeeded: check.takeField(landing, at, "success", orNull(boolean)),
    description: check.takeField(landing, at, "description", text),
    location: check.part(() => readLandingLocation(check, landing, at)) ?? null,
    type:
      check.part(() => readAbbreviatedTermOrNull(check, landing, at, "type")) ??
      null,
    downrangeDistanceKm:
      check.part(() =>
        check.takeField(landing, at, "downrange_distance", orNull(distance)),
      ) ?? null,
  };
}

function readLandingLocation(
  check: ShapeCheck,
  landing: JsonObject,
  path: Path,
): LandingLocation | null {
  const at = [...path, "landing_location"];
  const location = check.objectOrNull(
    check.field(landing, "landing_location"),
    at,
  );
  if (!location) return null;
  return {
    id: check.takeField(location, at, "id", termId),
    name: check.takeField(location, at, "name", text),
    abbrev: check.takeField(location, at, "abbrev", text),
    latitudeDegrees: check.takeField(
      location,
      at,
      "latitude",
      orNull(latitude),
    ),
    longitudeDegrees: check.takeField(
      location,
      at,
      "longitude",
      orNull(longitude),
    ),
  };
}
