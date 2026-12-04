// The published mission list, version 1. docs/published-files.md documents
// it for readers without this code; change both together. The version policy is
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
  /**
   * With `launchSite` and `reviewed`, or none of the three. Unlike the
   * mission file's, `reviewed` is written whether true or false, since an
   * entry without it is one written before the list carried it.
   */
  readonly rocket?: { readonly name: string };
  readonly launchSite?: { readonly name: string };
  readonly reviewed?: boolean;
}

export interface MissionListJson {
  readonly format: typeof MISSION_LIST_FORMAT;
  readonly version: typeof MISSION_LIST_VERSION;
  readonly missions: readonly MissionListEntryJson[];
}
