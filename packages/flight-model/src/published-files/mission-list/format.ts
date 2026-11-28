// The published mission list, version 1. The package README documents it for
// readers without this code; change both together. The version policy is
// the trajectory file's: a reader ignores keys it does not know, so adding
// a key keeps the version, and any change that would make a version-1
// reader misread a file raises it, including a new value in a closed set.

import type { LifecycleState } from "../lifecycle-state";

export const MISSION_LIST_FORMAT = "open-launch-tracker-mission-list";
export const MISSION_LIST_VERSION = 1;

export interface MissionListEntryJson {
  readonly missionId: string;
  readonly name: string;
  readonly lifecycleState: LifecycleState;
  /** An ISO 8601 UTC date-time such as 2026-11-13T22:47:36.000Z. */
  readonly tZero?: string;
  readonly liveWindowEndMissionClockSeconds?: number;
  readonly missionFile: string;
}

export interface MissionListJson {
  readonly format: typeof MISSION_LIST_FORMAT;
  readonly version: typeof MISSION_LIST_VERSION;
  readonly missions: readonly MissionListEntryJson[];
}
