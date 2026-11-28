// Rows put in the tables the SpaceX and Launch Library 2 jobs store, as
// those jobs would have stored them, for the tests of the generation job
// and of the scheduled publisher on the local backend.
import type { LaunchLibrary2Launch } from "../../src/launch-library-2";
import type {
  CountdownEntry,
  MissionDetail,
  MissionListEntry,
} from "../../src/spacex";
import { splitMissionDetail } from "../../src/spacex/storing";
import type { Deployment } from "./deployment";

/** A file's state, stored completely, as a finished store leaves it. */
export function fileState(
  file: "missionList" | "countdown" | "missionDetail",
  link: string | null,
  storedSha256: string | null,
) {
  return {
    file,
    link,
    lastScheduledAt: null,
    lastTriedAt: 1,
    contentTriedAt: 1,
    lastOutcome: null,
    lastGoodAt: storedSha256 === null ? null : 1,
    storedFetchedAt: 1,
    storedVersion: 1,
    storedSha256,
    pendingStore: null,
    batchInProgress: null,
    storedChangedAt: 1,
    lastStaleAt: null,
    lastAnswerSha256: storedSha256,
    consecutiveBadTries: 0,
    notBefore: null,
    alertState: { consecutiveFailures: 0, open: [], recentlyClosed: [] },
    lastPlannedEventSeconds: null,
    vehicleTrackerEnabled: null,
    finalReadsScheduledFor: [],
  };
}

/** Puts rows in the tables as the fetch jobs would have stored them. */
export async function storeRows(
  deployment: Deployment,
  {
    missions,
    countdown,
    launches,
    details,
  }: {
    missions: MissionListEntry[];
    countdown: CountdownEntry[];
    launches: LaunchLibrary2Launch[];
    details: Record<string, MissionDetail>;
  },
) {
  await deployment.insert("spacexFileStates", [
    fileState("missionList", null, "a list read in full"),
    fileState("countdown", null, "a countdown file read in full"),
    ...Object.keys(details).map((link) =>
      fileState("missionDetail", link, `the detail of ${link}`),
    ),
  ]);
  await deployment.insert(
    "spacexMissionList",
    missions.map((entry) => ({
      link: entry.link,
      occurrence: 0,
      correlationId: entry.correlationId,
      entry,
      listed: true,
      lastListedIn: 1,
      firstSeenAt: 1,
      changedAt: 1,
    })),
  );
  await deployment.insert(
    "spacexCountdown",
    countdown.map((entry) => ({
      correlationId: entry.correlationId,
      entry,
      listed: true,
      firstSeenAt: 1,
      changedAt: 1,
    })),
  );
  await deployment.insert(
    "launchLibrary2Launches",
    launches.map((launch) => ({
      launchId: launch.id,
      launch,
      changedIn: "upcoming",
      changedByTriedAt: 1,
      firstSeenAt: 1,
      changedAt: 1,
    })),
  );
  for (const [link, detail] of Object.entries(details)) {
    const { head, timelineChunks } = splitMissionDetail(detail);
    await deployment.insert("spacexMissionDetails", [
      {
        link,
        head,
        valueSha256: `the detail of ${link}`,
        firstSeenAt: 1,
        changedAt: 1,
      },
    ]);
    await deployment.insert(
      "spacexMissionDetailTimelines",
      timelineChunks.map((chunk) => ({ link, ...chunk })),
    );
  }
}
