import type {
  MissionList,
  MissionListEntry,
} from "../published-files/mission-list/mission-list";
import { serializeMissionList } from "../published-files/mission-list/serialize";
import { MISSION_LIST_PATH } from "./paths";
import type { PublishedFile, PublishedMission } from "./publish-mission";

/**
 * A mission's entry in the mission list, copied from its own files: its
 * identity and name, its lifecycle state and T-zero as its status file
 * gives them, the end of its live window while it has a T-zero and is
 * not Ended, its launch site and whether it is reviewed as its mission
 * file gives them, and its rocket as its record names it.
 */
export function missionListEntry(
  published: PublishedMission,
): MissionListEntry {
  const { mission, status } = published;
  return {
    missionId: mission.missionId,
    name: mission.name,
    lifecycleState: status.lifecycleState,
    ...(status.tZeroMs === undefined ? {} : { tZeroMs: status.tZeroMs }),
    ...(status.tZeroMs === undefined || status.lifecycleState === "Ended"
      ? {}
      : {
          liveWindowEndMissionClockSeconds:
            published.liveWindowEndMissionClockSeconds,
        }),
    missionFile: published.files[1].path,
    rocket: { name: published.rocket },
    launchSite: { name: mission.launchSite.name },
    reviewed: mission.reviewed,
  };
}

/**
 * The mission list of several published missions, ordered by mission id so
 * that the same missions always give the same file, whatever order they
 * were published in. The writer refuses two missions with one id.
 */
export function assembleMissionList(
  published: readonly PublishedMission[],
): MissionList {
  return {
    missions: published
      .map(missionListEntry)
      .toSorted((a, b) =>
        a.missionId < b.missionId ? -1 : a.missionId > b.missionId ? 1 : 0,
      ),
  };
}

/** The mission list, written, at its fixed path in the published area. */
export function publishMissionList(
  published: readonly PublishedMission[],
): PublishedFile {
  return {
    path: MISSION_LIST_PATH,
    text: serializeMissionList(assembleMissionList(published)),
  };
}
