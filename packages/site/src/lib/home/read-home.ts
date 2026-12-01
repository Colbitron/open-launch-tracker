// What the home page reads, in the browser, after it has opened: the
// mission list, and again while it stays open; the status file of an
// Upcoming mission it leads with, so that its countdown follows holds, a
// new T-zero and scrubs, as the mission page's does; and the files of the
// one reviewed replay it draws as a chart of altitude. Each answer's time,
// where it gives one, is handed back for the page's present
// (src/lib/mission-page/server-time.ts).
//
// The page loads this module only once it is on screen, so that the
// JavaScript it starts with holds none of the flight-model library.
import { sampleTrajectory } from "@open-launch-tracker/flight-model";
import type { MissionListEntry } from "@open-launch-tracker/flight-model";
import { loadMission } from "#lib/mission-page/load-mission.js";
import { missionFromFiles } from "#lib/mission-page/mission-from-files.js";
import type { ServerTimeReading } from "#lib/mission-page/server-time.js";
import { CHART_SECONDS } from "#lib/home/chart-span.js";
import {
  MISSION_LIST_PATH,
  publishedFileAddress,
} from "#lib/published/area.js";
import { fetchPublishedFile, MISSION_LIST } from "#lib/published/read-file.js";
import type { FileRead, PublishedArea } from "#lib/published/read-file.js";

/**
 * Reads one published file, with what its answer says of the server's
 * time, as the mission page's loader reads a status file.
 */
async function readTimed<T>(
  root: URL,
  format: Parameters<typeof fetchPublishedFile<T>>[1],
  publishedPath: string,
  signal: AbortSignal,
): Promise<{ read: FileRead<T>; reading: ServerTimeReading | undefined }> {
  const askedAtMs = Date.now();
  const read = await fetchPublishedFile(
    publishedFileAddress(root, publishedPath),
    format,
    signal,
  );
  return {
    read,
    reading:
      read.outcome === "read" && read.serverTime !== undefined
        ? { ...read.serverTime, askedAtMs, answeredAtMs: Date.now() }
        : undefined,
  };
}

/** What the mission list gave. */
export type ListRead =
  | {
      readonly missions: readonly MissionListEntry[];
      /** What the answer said of the server's time, if anything. */
      readonly reading: ServerTimeReading | undefined;
    }
  | "none"
  | "unreadable";

/**
 * Reads the mission list from the published area at `root`. It rejects
 * only when `signal` is aborted.
 */
export async function readHomeList(
  root: URL,
  signal: AbortSignal,
): Promise<ListRead> {
  const { read, reading } = await readTimed(
    root,
    MISSION_LIST,
    MISSION_LIST_PATH,
    signal,
  );
  if (read.outcome === "not-found") return "none";
  if (read.outcome !== "read") return "unreadable";
  return { missions: read.value.missions, reading };
}

/** The published area at `root`, read with `signal`, as loadMission reads it. */
function areaOf(root: URL, signal: AbortSignal): PublishedArea {
  return {
    read: (format, publishedPath) =>
      fetchPublishedFile(
        publishedFileAddress(root, publishedPath),
        format,
        signal,
      ),
  };
}

/** How often a line of the chart is sampled, in seconds of the mission clock. */
const SAMPLE_EVERY_S = 5;

/** One vehicle's line on the chart of altitude. */
export interface AltitudeLine {
  readonly vehicleId: string;
  readonly name: string;
  /** Its altitude, in meters, at mission-clock times in seconds, in order. */
  readonly points: readonly (readonly [number, number])[];
  /** Where its line ends because it was reported lost, if it was. */
  readonly lostAt: readonly [number, number] | undefined;
}

/**
 * The altitude of each booster, upper stage and ship of a mission over the
 * first CHART_SECONDS of its mission clock, from its published files, each
 * line ending where the vehicle was reported lost. Payloads are left out:
 * until their deployment they ride with the vehicle carrying it. Null
 * where the files were read and there is nothing to draw: a file that is
 * not one, or of a newer version, no mission, or no line. Undefined where
 * its files could not be read this time, which a later read may mend: no
 * answer, a file the list names that is not there (yet, or for a moment),
 * or files that do not agree.
 */
export async function readAltitudeLines(
  root: URL,
  missionId: string,
  signal: AbortSignal,
): Promise<readonly AltitudeLine[] | null | undefined> {
  const loaded = await loadMission(areaOf(root, signal), missionId);
  if (loaded.outcome !== "loaded") {
    const { kind } = loaded.problem;
    return kind === "malformed" || kind === "newer-version" ? null : undefined;
  }
  const shown = missionFromFiles(loaded.files);
  if (shown.show !== "mission") return null;
  const { mission } = shown;
  const lines: AltitudeLine[] = [];
  for (const vehicle of mission.vehicles) {
    if (vehicle.kind === "payload" || vehicle.kind === "payload-batch") {
      continue;
    }
    const trajectory = mission.trajectories.trajectories.find(
      ({ vehicleId }) => vehicleId === vehicle.id,
    );
    if (trajectory === undefined) continue;
    const loss = mission.losses.find(
      ({ vehicleId }) => vehicleId === vehicle.id,
    );
    const lastS = Math.min(
      CHART_SECONDS,
      loss?.missionClockSeconds ?? Infinity,
    );
    const points: [number, number][] = [];
    for (let seconds = 0; seconds <= lastS; seconds += SAMPLE_EVERY_S) {
      const sample = sampleTrajectory(trajectory, seconds);
      if (sample !== undefined) points.push([seconds, sample.altitudeM]);
    }
    let lostAt: [number, number] | undefined;
    if (loss !== undefined && loss.missionClockSeconds <= CHART_SECONDS) {
      const sample = sampleTrajectory(trajectory, loss.missionClockSeconds);
      if (sample !== undefined) {
        lostAt = [loss.missionClockSeconds, sample.altitudeM];
        points.push(lostAt);
      }
    }
    if (points.length > 1) {
      lines.push({
        vehicleId: vehicle.id,
        name: vehicle.name,
        points,
        lostAt,
      });
    }
  }
  return lines.length > 0 ? lines : null;
}
