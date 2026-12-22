import {
  fail,
  readBoolean,
  readObject,
  readOneOf,
} from "../../trajectory-file/read-json";
import { readHttpsUrl, readPublishedPath } from "../addresses";
import { at, parseJson } from "../../file-json";
import { PUBLISHED_FILE_LIMITS } from "../limits";
import {
  readFile,
  readInstantMs,
  readList,
  readMissionClockSeconds,
  readMissionId,
  readName,
  readRevision,
  readText,
} from "../read";
import { MISSION_FILE_FORMAT, MISSION_FILE_VERSION } from "./format";
import {
  EVENT_TIMES,
  EXTRA_VIEW_CENTERS,
  FLOWN_STATES,
  LAUNCH_DIRECTION_HALVES,
  LAUNCH_DIRECTION_QUADRANTS,
  ORBIT_FIGURES_BY,
  ORBIT_MEASURERS,
  VEHICLE_KINDS,
} from "./mission-description";
import type {
  DisplayedEvent,
  ExtraViewCenter,
  MissionDescription,
  MissionVehicle,
  OrbitFromMeasurement,
  OrbitTakenFrom,
  ReportedNotSuccessful,
} from "./mission-description";

function readVehicle(value: unknown, path: string): MissionVehicle {
  const json = readObject(
    value,
    path,
    ["id", "kind", "name"],
    ["followed", "shownAtEvent", "arrivesAt"],
  );
  const id = readName(json.id, `${path}.id`);
  const kind = readOneOf(json.kind, `${path}.kind`, VEHICLE_KINDS);
  const name = readName(json.name, `${path}.name`);
  // Each kind has exactly the keys that apply to it, as a trajectory file's
  // labels do.
  const needs = (key: string, needed: boolean): void => {
    if (needed && !(key in json)) fail(path, `a ${kind} needs "${key}"`);
    if (!needed && key in json) fail(path, `a ${kind} has no "${key}"`);
  };
  needs("followed", kind === "payload");
  needs("shownAtEvent", kind === "payload-batch");
  if (kind !== "payload" && "arrivesAt" in json) {
    fail(path, `a ${kind} has no "arrivesAt"`);
  }
  switch (kind) {
    case "payload": {
      const followed = readBoolean(json.followed, `${path}.followed`);
      if (json.arrivesAt === undefined) return { id, kind, name, followed };
      if (!followed) fail(path, 'a payload not followed has no "arrivesAt"');
      return {
        id,
        kind,
        name,
        followed,
        arrivesAtMs: readInstantMs(json.arrivesAt, `${path}.arrivesAt`),
      };
    }
    case "payload-batch":
      return {
        id,
        kind,
        name,
        shownAtEvent: readName(json.shownAtEvent, `${path}.shownAtEvent`),
      };
    default:
      return { id, kind, name };
  }
}

function readVehicles(value: unknown, path: string): readonly MissionVehicle[] {
  const list = readList(value, path, PUBLISHED_FILE_LIMITS.maxVehicles);
  // A mission has exactly one launch, and so at least one vehicle.
  if (list.length === 0) fail(path, "must hold at least one vehicle");
  const ids = new Set<string>();
  return list.map((vehicle, index) => {
    const vehiclePath = at(path, index);
    const read = readVehicle(vehicle, vehiclePath);
    if (ids.has(read.id)) {
      fail(`${vehiclePath}.id`, `a second vehicle with id "${read.id}"`);
    }
    ids.add(read.id);
    return read;
  });
}

function readEvent(value: unknown, path: string): DisplayedEvent {
  const json = readObject(
    value,
    path,
    ["name", "vehicleIds"],
    ["missionClockSeconds", "wording", "flownState"],
  );
  const idsPath = `${path}.vehicleIds`;
  const vehicleIds = readList(
    json.vehicleIds,
    idsPath,
    PUBLISHED_FILE_LIMITS.maxVehicleIdsPerEvent,
  ).map((vehicleId, index) => readName(vehicleId, at(idsPath, index)));
  if (vehicleIds.length === 0) fail(idsPath, "must name at least one vehicle");
  const { missionClockSeconds, wording, flownState } = json;
  return {
    name: readName(json.name, `${path}.name`),
    vehicleIds,
    ...(missionClockSeconds === undefined
      ? {}
      : {
          missionClockSeconds: readMissionClockSeconds(
            missionClockSeconds,
            `${path}.missionClockSeconds`,
          ),
        }),
    ...(wording === undefined
      ? {}
      : {
          wording: readText(
            wording,
            `${path}.wording`,
            PUBLISHED_FILE_LIMITS.maxWordingLength,
          ),
        }),
    ...(flownState === undefined
      ? {}
      : {
          flownState: readOneOf(flownState, `${path}.flownState`, FLOWN_STATES),
        }),
  };
}

/**
 * Reads the events and checks them against the vehicles, as the trajectory
 * model checks its own events: each names at least one of the mission's
 * vehicles, each listed once, and one vehicle's events have distinct names,
 * so that an event is identified by its name and any one of its vehicles.
 * Returns the events and the event names that concern each vehicle.
 */
function readEvents(
  value: unknown,
  path: string,
  vehicles: readonly MissionVehicle[],
): {
  events: readonly DisplayedEvent[];
  namesByVehicle: ReadonlyMap<string, ReadonlySet<string>>;
} {
  const namesByVehicle = new Map<string, Set<string>>(
    vehicles.map((vehicle) => [vehicle.id, new Set<string>()]),
  );
  const { maxEventVehicleIds } = PUBLISHED_FILE_LIMITS;
  let vehicleIdCount = 0;
  const events = readList(value, path, PUBLISHED_FILE_LIMITS.maxEvents).map(
    (event, index) => {
      const eventPath = at(path, index);
      const read = readEvent(event, eventPath);
      vehicleIdCount += read.vehicleIds.length;
      if (vehicleIdCount > maxEventVehicleIds) {
        fail(
          `${eventPath}.vehicleIds`,
          `brings the events' vehicle ids to ${String(vehicleIdCount)}; at most ${String(maxEventVehicleIds)} in all allowed`,
        );
      }
      // A set per event, not indexOf, so the check stays linear.
      const seen = new Set<string>();
      read.vehicleIds.forEach((vehicleId, vehicleIndex) => {
        const vehiclePath = at(`${eventPath}.vehicleIds`, vehicleIndex);
        const names = namesByVehicle.get(vehicleId);
        if (names === undefined) {
          fail(vehiclePath, `names no vehicle of this mission: "${vehicleId}"`);
        }
        if (seen.has(vehicleId)) {
          fail(vehiclePath, `names vehicle "${vehicleId}" twice`);
        }
        seen.add(vehicleId);
        if (names.has(read.name)) {
          fail(
            eventPath,
            `vehicle "${vehicleId}" already has an event named "${read.name}"`,
          );
        }
        names.add(read.name);
      });
      return read;
    },
  );
  return { events, namesByVehicle };
}

/**
 * Reads `reviewed`, which is present only for a mission generated
 * automatically, and then `false`; absent, the mission was reviewed. A
 * mission generated from history is never reviewed, so a file that says it
 * was generated from history and leaves `reviewed` out is refused rather
 * than shown without the note.
 */
function readReviewed(value: unknown, generatedFromHistory: boolean): boolean {
  if (value === undefined) {
    if (generatedFromHistory) {
      fail(
        "file.reviewed",
        "a mission generated from history has not been reviewed, so it must say false",
      );
    }
    return true;
  }
  if (value !== false) {
    fail(
      "file.reviewed",
      `expected false, or no key for a reviewed mission, got ${JSON.stringify(value)}`,
    );
  }
  return false;
}

/**
 * The extra view centers a mission file names: each one this reader knows,
 * once, in the file's order. A name it does not know is left out, since
 * the set is open (`EXTRA_VIEW_CENTERS`); a list that is not one of names
 * is refused.
 */
function readViewCenters(value: unknown): readonly ExtraViewCenter[] {
  const path = "file.viewCenters";
  const known: ExtraViewCenter[] = [];
  readList(value, path, EXTRA_VIEW_CENTERS.length + 8).forEach(
    (name, index) => {
      const text = readName(name, at(path, index));
      const center = EXTRA_VIEW_CENTERS.find((each) => each === text);
      if (center !== undefined && !known.includes(center)) known.push(center);
    },
  );
  return known;
}

function readOrbitTakenFrom(value: unknown): OrbitTakenFrom {
  const path = "file.orbitTakenFrom";
  const json = readObject(value, path, ["name", "tZero"]);
  return {
    name: readName(json.name, `${path}.name`),
    tZeroMs: readInstantMs(json.tZero, `${path}.tZero`),
  };
}

function readReportedNotSuccessful(
  value: unknown,
  vehicles: readonly MissionVehicle[],
): readonly ReportedNotSuccessful[] {
  const path = "file.reportedNotSuccessful";
  const seen = new Set<string>();
  return readList(value, path, PUBLISHED_FILE_LIMITS.maxVehicles).map(
    (entry, index) => {
      const entryPath = at(path, index);
      const json = readObject(entry, entryPath, [
        "vehicleId",
        "reported",
        "reportedBy",
      ]);
      const vehicleId = readName(json.vehicleId, `${entryPath}.vehicleId`);
      if (!vehicles.some(({ id }) => id === vehicleId)) {
        fail(`${entryPath}.vehicleId`, `is not a vehicle of the mission`);
      }
      if (seen.has(vehicleId)) {
        fail(`${entryPath}.vehicleId`, `"${vehicleId}" is listed twice`);
      }
      seen.add(vehicleId);
      return {
        vehicleId,
        reported: readName(json.reported, `${entryPath}.reported`),
        reportedBy: readName(json.reportedBy, `${entryPath}.reportedBy`),
      };
    },
  );
}

function readOrbitFromMeasurement(value: unknown): OrbitFromMeasurement {
  const path = "file.orbitFromMeasurement";
  const json = readObject(value, path, ["by", "epoch"], ["figuresBy"]);
  return {
    by: readOneOf(json.by, `${path}.by`, ORBIT_MEASURERS),
    ...(json.figuresBy === undefined
      ? {}
      : {
          figuresBy: readOneOf(
            json.figuresBy,
            `${path}.figuresBy`,
            ORBIT_FIGURES_BY,
          ),
        }),
    epochMs: readInstantMs(json.epoch, `${path}.epoch`),
  };
}

/**
 * Reads a mission file from untrusted text. Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with every path starting at `file`, such as `file.vehicles[2].kind`. Keys
 * it does not know are ignored and never copied.
 *
 * It cannot check what lies in other files: that the trajectory file lists
 * each event this file gives no time for, under the same name and vehicles,
 * and lists no other; or that the status file exists.
 */
export function parseMissionFile(text: string): MissionDescription {
  const file = readFile(
    parseJson(text),
    MISSION_FILE_FORMAT,
    MISSION_FILE_VERSION,
    [
      "missionId",
      "revision",
      "name",
      "launchSite",
      "vehicles",
      "eventTimes",
      "events",
      "generatedFromHistory",
      "statusFile",
    ],
    [
      "launchDirectionKnownOnlyAs",
      "launchDirectionEstimatedAs",
      "drawnOnlyToStaging",
      "reportedNotSuccessful",
      "orbitTakenFrom",
      "orbitFromMeasurement",
      "viewCenters",
      "reviewed",
      "officialStream",
      "stillRunByOperator",
    ],
  );
  const vehicles = readVehicles(file.vehicles, "file.vehicles");
  const { events, namesByVehicle } = readEvents(
    file.events,
    "file.events",
    vehicles,
  );
  vehicles.forEach((vehicle, index) => {
    if (
      vehicle.kind === "payload-batch" &&
      namesByVehicle.get(vehicle.id)?.has(vehicle.shownAtEvent) !== true
    ) {
      fail(
        `${at("file.vehicles", index)}.shownAtEvent`,
        `no event named "${vehicle.shownAtEvent}" concerns vehicle "${vehicle.id}"`,
      );
    }
  });
  const launchSite = readObject(file.launchSite, "file.launchSite", ["name"]);
  const generatedFromHistory = readBoolean(
    file.generatedFromHistory,
    "file.generatedFromHistory",
  );
  const reviewed = readReviewed(file.reviewed, generatedFromHistory);
  const {
    launchDirectionKnownOnlyAs,
    launchDirectionEstimatedAs,
    drawnOnlyToStaging,
    reportedNotSuccessful,
    orbitTakenFrom,
    orbitFromMeasurement,
    viewCenters,
    officialStream,
    stillRunByOperator,
  } = file;
  if (orbitTakenFrom !== undefined && orbitFromMeasurement !== undefined) {
    fail(
      "file.orbitFromMeasurement",
      "is given beside orbitTakenFrom: an orbit corrected from the mission's own payloads is not taken from a similar launch",
    );
  }
  const centers = viewCenters === undefined ? [] : readViewCenters(viewCenters);
  if (drawnOnlyToStaging !== undefined && drawnOnlyToStaging !== true) {
    fail(
      "file.drawnOnlyToStaging",
      "must be true where present: it is left out for a mission drawn whole",
    );
  }
  return {
    missionId: readMissionId(file.missionId, "file.missionId"),
    revision: readRevision(file.revision, "file.revision"),
    name: readName(file.name, "file.name"),
    launchSite: { name: readName(launchSite.name, "file.launchSite.name") },
    ...(launchDirectionKnownOnlyAs === undefined
      ? {}
      : {
          launchDirectionKnownOnlyAs: readOneOf(
            launchDirectionKnownOnlyAs,
            "file.launchDirectionKnownOnlyAs",
            LAUNCH_DIRECTION_QUADRANTS,
          ),
        }),
    ...(launchDirectionEstimatedAs === undefined
      ? {}
      : {
          launchDirectionEstimatedAs: readOneOf(
            launchDirectionEstimatedAs,
            "file.launchDirectionEstimatedAs",
            LAUNCH_DIRECTION_HALVES,
          ),
        }),
    ...(drawnOnlyToStaging === undefined
      ? {}
      : { drawnOnlyToStaging: true as const }),
    ...(reportedNotSuccessful === undefined
      ? {}
      : {
          reportedNotSuccessful: readReportedNotSuccessful(
            reportedNotSuccessful,
            vehicles,
          ),
        }),
    ...(orbitTakenFrom === undefined
      ? {}
      : { orbitTakenFrom: readOrbitTakenFrom(orbitTakenFrom) }),
    ...(orbitFromMeasurement === undefined
      ? {}
      : {
          orbitFromMeasurement: readOrbitFromMeasurement(orbitFromMeasurement),
        }),
    ...(centers.length === 0 ? {} : { viewCenters: centers }),
    vehicles,
    eventTimes: readOneOf(file.eventTimes, "file.eventTimes", EVENT_TIMES),
    events,
    generatedFromHistory,
    reviewed,
    ...(officialStream === undefined
      ? {}
      : {
          officialStream: {
            url: readHttpsUrl(
              readObject(officialStream, "file.officialStream", ["url"]).url,
              "file.officialStream.url",
            ),
          },
        }),
    ...(stillRunByOperator === undefined
      ? {}
      : {
          stillRunByOperator: {
            operatorSiteUrl: readHttpsUrl(
              readObject(stillRunByOperator, "file.stillRunByOperator", [
                "operatorSiteUrl",
              ]).operatorSiteUrl,
              "file.stillRunByOperator.operatorSiteUrl",
            ),
          },
        }),
    statusFile: readPublishedPath(file.statusFile, "file.statusFile"),
  };
}
