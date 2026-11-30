import {
  fail,
  readBoolean,
  readObject,
  readOneOf,
} from "../../trajectory-file/read-json";
import { readPublishedPath } from "../addresses";
import { LIFECYCLE_STATES } from "../lifecycle-state";
import { at, parseJson } from "../../file-json";
import { PUBLISHED_FILE_LIMITS } from "../limits";
import {
  readFile,
  readInstantMs,
  readList,
  readMissionClockSeconds,
  readMissionId,
  readName,
} from "../read";
import { MISSION_LIST_FORMAT, MISSION_LIST_VERSION } from "./format";
import type { MissionList, MissionListEntry } from "./mission-list";

/** The keys that come together or not at all. */
const DESCRIBED_BY = ["rocket", "launchSite", "reviewed"] as const;

/**
 * Reads `rocket`, `launchSite` and `reviewed`, which an entry gives
 * together or not at all: an entry written before the list carried them
 * has none, and is read without them, so that it says nothing about
 * whether the mission is reviewed.
 */
function readDescription(
  json: Readonly<Record<string, unknown>>,
  path: string,
): Pick<MissionListEntry, (typeof DESCRIBED_BY)[number]> {
  const given = DESCRIBED_BY.filter((key) => json[key] !== undefined);
  if (given.length === 0) return {};
  const missing = DESCRIBED_BY.filter((key) => json[key] === undefined);
  if (missing.length > 0) {
    fail(
      path,
      `gives "${given.join('", "')}" without "${missing.join('", "')}"; an entry gives "rocket", "launchSite" and "reviewed" together or none of them`,
    );
  }
  const named = (key: "rocket" | "launchSite") => {
    const object = readObject(json[key], `${path}.${key}`, ["name"]);
    return { name: readName(object.name, `${path}.${key}.name`) };
  };
  return {
    rocket: named("rocket"),
    launchSite: named("launchSite"),
    reviewed: readBoolean(json.reviewed, `${path}.reviewed`),
  };
}

function readEntry(value: unknown, path: string): MissionListEntry {
  const json = readObject(
    value,
    path,
    ["missionId", "name", "lifecycleState", "missionFile"],
    ["tZero", "liveWindowEndMissionClockSeconds", ...DESCRIBED_BY],
  );
  const lifecycleState = readOneOf(
    json.lifecycleState,
    `${path}.lifecycleState`,
    LIFECYCLE_STATES,
  );
  const tZeroMs =
    json.tZero === undefined
      ? undefined
      : readInstantMs(json.tZero, `${path}.tZero`);
  // As in the status file: after liftoff T-zero is always known.
  if (tZeroMs === undefined && lifecycleState !== "Upcoming") {
    fail(path, `an ${lifecycleState} mission needs "tZero"`);
  }
  // A live window is placed by T-zero, and an Ended mission has left its own.
  const hasLiveWindow = tZeroMs !== undefined && lifecycleState !== "Ended";
  const endPath = `${path}.liveWindowEndMissionClockSeconds`;
  const { liveWindowEndMissionClockSeconds: end } = json;
  if (hasLiveWindow && end === undefined) {
    fail(
      path,
      `needs "liveWindowEndMissionClockSeconds" while it has a T-zero and is ${lifecycleState}`,
    );
  }
  if (!hasLiveWindow && end !== undefined) {
    fail(
      endPath,
      lifecycleState === "Ended"
        ? "must be absent for an Ended mission"
        : 'must be absent while the mission has no "tZero"',
    );
  }
  const liveWindowEndMissionClockSeconds =
    end === undefined ? undefined : readMissionClockSeconds(end, endPath);
  // The window ends at the last planned event of the boosters, stages and
  // ships, and liftoff is one of those.
  if (
    liveWindowEndMissionClockSeconds !== undefined &&
    liveWindowEndMissionClockSeconds < 0
  ) {
    fail(
      endPath,
      `is ${String(liveWindowEndMissionClockSeconds)}; a live window ends at liftoff or later, so at least 0`,
    );
  }
  return {
    missionId: readMissionId(json.missionId, `${path}.missionId`),
    name: readName(json.name, `${path}.name`),
    lifecycleState,
    ...(tZeroMs === undefined ? {} : { tZeroMs }),
    ...(liveWindowEndMissionClockSeconds === undefined
      ? {}
      : { liveWindowEndMissionClockSeconds }),
    missionFile: readPublishedPath(json.missionFile, `${path}.missionFile`),
    ...readDescription(json, path),
  };
}

/**
 * Reads the mission list from untrusted text. Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with every path starting at `file`, such as `file.missions[3].tZero`. Keys
 * it does not know are ignored and never copied.
 */
export function parseMissionList(text: string): MissionList {
  const { maxMissionListBytes } = PUBLISHED_FILE_LIMITS;
  // A UTF-16 code unit is at least one byte of UTF-8, so a text longer than
  // this in code units is longer in bytes too.
  if (text.length > maxMissionListBytes) {
    fail(
      "file",
      `is ${String(text.length)} characters long; a mission list is at most ${String(maxMissionListBytes)} bytes`,
    );
  }
  const file = readFile(
    parseJson(text),
    MISSION_LIST_FORMAT,
    MISSION_LIST_VERSION,
    ["missions"],
  );
  const ids = new Set<string>();
  const missions = readList(
    file.missions,
    "file.missions",
    PUBLISHED_FILE_LIMITS.maxMissions,
  ).map((entry, index) => {
    const path = at("file.missions", index);
    const read = readEntry(entry, path);
    if (ids.has(read.missionId)) {
      fail(
        `${path}.missionId`,
        `a second entry for mission "${read.missionId}"`,
      );
    }
    ids.add(read.missionId);
    return read;
  });
  return { missions };
}
