import { fail, readObject, readOneOf } from "../../trajectory-file/read-json";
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

function readEntry(value: unknown, path: string): MissionListEntry {
  const json = readObject(
    value,
    path,
    ["missionId", "name", "lifecycleState", "missionFile"],
    ["tZero", "liveWindowEndMissionClockSeconds"],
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
  };
}

/**
 * Reads the mission list from untrusted text. Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with every path starting at `file`, such as `file.missions[3].tZero`. Keys
 * it does not know are ignored and never copied.
 */
export function parseMissionList(text: string): MissionList {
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
