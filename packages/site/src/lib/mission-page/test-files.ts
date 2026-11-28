// A mission's published files for the tests of the mission page's logic:
// the small mission of src/lib/mission/test-mission.ts, as the files a
// publisher would write for it with the flight-model library's own
// writers, and a published area that holds files in memory and notes each
// request made of it.
import {
  parseTrajectoryFile,
  serializeMissionFile,
  serializeStatusFile,
  serializeTrajectoryFile,
} from "@open-launch-tracker/flight-model";
import type {
  MissionDescription,
  MissionStatus,
  MissionTrajectories,
} from "@open-launch-tracker/flight-model";
import { missionToShow } from "#lib/mission/test-mission.js";
import { parsePublishedFile } from "#lib/published/read-file.js";
import type { PublishedArea } from "#lib/published/read-file.js";

export const MISSION_ID = "test-flight-1";
export const MISSION_PATH = `missions/${MISSION_ID}/mission.json`;
export const STATUS_PATH = `missions/${MISSION_ID}/status.json`;
export const trajectoryPath = (revision: number) =>
  `missions/${MISSION_ID}/trajectories-${String(revision)}.json`;

export interface TestFiles {
  mission: MissionDescription;
  status: MissionStatus;
  trajectories: MissionTrajectories;
}

/** The mission's files: Ended, with one trajectory file, at revision 1. */
export function testFiles(): TestFiles {
  const shown = missionToShow();
  return {
    mission: {
      missionId: MISSION_ID,
      revision: 1,
      name: shown.name,
      launchSite: { name: "Test Pad 1" },
      vehicles: shown.vehicles,
      eventTimes: shown.eventTimes,
      events: shown.events,
      generatedFromHistory: false,
      reviewed: shown.reviewed,
      statusFile: STATUS_PATH,
    },
    status: {
      lifecycleState: "Ended",
      missionFileRevision: 1,
      tZeroMs: Date.UTC(2026, 10, 13, 22, 0, 0),
      tZeroPrecision: "second",
      outcomes: [],
      trajectoryFile: { path: trajectoryPath(1), revision: 1, upgraded: [] },
      sourcesLastAnsweredMs: {},
    },
    // As a file holds them: written and read back, which rounds each
    // number as the trajectory file does.
    trajectories: parseTrajectoryFile(
      serializeTrajectoryFile(shown.trajectories),
    ),
  };
}

/** An address with no file at it. */
export const NOT_FOUND = { outcome: "not-found" } as const;
/** An address that gives no answer. */
export const UNREACHABLE = { outcome: "unreachable" } as const;

/** What a file's address answers with: its text, or no file, or nothing. */
export type Answer = string | typeof NOT_FOUND | typeof UNREACHABLE;

/** The files as published: each at its address, written by its writer. */
export function published(files: TestFiles): Map<string, Answer> {
  const answers = new Map<string, Answer>([
    [MISSION_PATH, serializeMissionFile(files.mission)],
    [STATUS_PATH, serializeStatusFile(files.status)],
  ]);
  if (files.status.trajectoryFile !== undefined) {
    answers.set(
      files.status.trajectoryFile.path,
      serializeTrajectoryFile(files.trajectories),
    );
  }
  return answers;
}

/**
 * A published area in memory. An address with no answer is not found.
 * `requests` lists the paths asked for, in order.
 */
export function areaOf(
  answers: ReadonlyMap<string, Answer>,
): PublishedArea & { readonly requests: string[] } {
  const requests: string[] = [];
  return {
    requests,
    read: (format, publishedPath) => {
      requests.push(publishedPath);
      const answer = answers.get(publishedPath) ?? NOT_FOUND;
      return Promise.resolve(
        typeof answer === "string"
          ? parsePublishedFile(format, answer)
          : answer,
      );
    },
  };
}
