// The published mission list, for the Missions page
// (src/lib/missions-page/MissionsBrowser.svelte), read once when the page
// opens. The home page reads it with the server's time
// (src/lib/home/read-home.ts).
//
// The page loads this module only once it is on screen, so that the
// JavaScript it starts with holds none of the flight-model library.
import type { MissionListEntry } from "@open-launch-tracker/flight-model";
import {
  MISSION_LIST_PATH,
  publishedFileAddress,
} from "#lib/published/area.js";
import { fetchPublishedFile, MISSION_LIST } from "#lib/published/read-file.js";

/**
 * Reads the mission list from the published area at `root`: its missions,
 * in the order published; `"none"` while no list is published;
 * `"unreadable"` for a list that is there and cannot be read, or an area
 * that gives no answer. It rejects only when `signal` is aborted.
 */
export async function readMissionList(
  root: URL,
  signal: AbortSignal,
): Promise<readonly MissionListEntry[] | "none" | "unreadable"> {
  const read = await fetchPublishedFile(
    publishedFileAddress(root, MISSION_LIST_PATH),
    MISSION_LIST,
    signal,
  );
  if (read.outcome === "read") return read.value.missions;
  return read.outcome === "not-found" ? "none" : "unreadable";
}
