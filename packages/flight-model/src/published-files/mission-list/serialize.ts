import { utf8ByteLength } from "../../file-json";
import { fail } from "../../trajectory-file/read-json";
import { PUBLISHED_FILE_LIMITS } from "../limits";
import { instantJson, roundedMissionClockSeconds } from "../read";
import type { MissionListEntryJson, MissionListJson } from "./format";
import { MISSION_LIST_FORMAT, MISSION_LIST_VERSION } from "./format";
import type { MissionList, MissionListEntry } from "./mission-list";
import { parseMissionList } from "./parse";

function entryJson(
  entry: MissionListEntry,
  index: number,
): MissionListEntryJson {
  const { tZeroMs, liveWindowEndMissionClockSeconds: end } = entry;
  return {
    missionId: entry.missionId,
    name: entry.name,
    lifecycleState: entry.lifecycleState,
    ...(tZeroMs === undefined
      ? {}
      : { tZero: instantJson(tZeroMs, `missions[${String(index)}].tZeroMs`) }),
    ...(end === undefined
      ? {}
      : { liveWindowEndMissionClockSeconds: roundedMissionClockSeconds(end) }),
    missionFile: entry.missionFile,
    ...(entry.rocket === undefined
      ? {}
      : { rocket: { name: entry.rocket.name } }),
    ...(entry.launchSite === undefined
      ? {}
      : { launchSite: { name: entry.launchSite.name } }),
    ...(entry.reviewed === undefined ? {} : { reviewed: entry.reviewed }),
  };
}

/**
 * Writes the mission list as a version-1 mission list: compact JSON, with
 * mission-clock times rounded to the millisecond and instants written as
 * ISO 8601 UTC date-times.
 *
 * Throws a `MalformedTrajectoriesError` rather than write a file no reader
 * would accept: for an instant that is not a whole number of milliseconds a
 * `Date` can hold, naming its path in the list; for a file over
 * `PUBLISHED_FILE_LIMITS.maxMissionListBytes`; and for anything else the
 * reader refuses, naming its path in the file, found by reading the
 * finished file back.
 */
export function serializeMissionList(list: MissionList): string {
  const file: MissionListJson = {
    format: MISSION_LIST_FORMAT,
    version: MISSION_LIST_VERSION,
    missions: list.missions.map(entryJson),
  };
  const text = JSON.stringify(file);
  const bytes = utf8ByteLength(text);
  const { maxMissionListBytes } = PUBLISHED_FILE_LIMITS;
  if (bytes > maxMissionListBytes) {
    fail(
      "file",
      `would be ${String(bytes)} bytes; a mission list is at most ${String(maxMissionListBytes)}`,
    );
  }
  parseMissionList(text);
  return text;
}
