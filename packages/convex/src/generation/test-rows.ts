/**
 * Hand-made rows, as the SpaceX and Launch Library 2 jobs store them, for
 * the generation job's tests here and on the local backend. The one
 * mission detail is the committed snapshot of sl-10-42's, read with the
 * fetch job's reader, and given to invented links, so that no saved
 * detail of another mission enters the repository.
 */
import sl1042Detail from "../../../../data/snapshots/spacex/sl-10-42/mission-detail.json";
import type { LaunchLibrary2Launch } from "../launch-library-2";
import {
  readMissionDetail,
  type CountdownEntry,
  type MissionDetail,
  type MissionListEntry,
} from "../spacex";

/** A T-zero well after any present the tests use: 2030-01-02T03:04:05Z. */
export const FUTURE_T_ZERO_MS = Date.UTC(2030, 0, 2, 3, 4, 5);
/** The present the tests judge Upcoming against: a day before it. */
export const PRESENT_MS = FUTURE_T_ZERO_MS - 86_400_000;

/** sl-10-42's mission detail, as the fetch job would store it. */
export function sl1042MissionDetail(): MissionDetail {
  const read = readMissionDetail(sl1042Detail);
  if (read.outcome !== "read") throw new Error("the snapshot does not read");
  return read.value;
}

/** The detail with one more post-launch entry, worded as no mapping has it. */
export function withUnmappedEntry(detail: MissionDetail): MissionDetail {
  return {
    ...detail,
    postLaunchTimeline: [
      ...(detail.postLaunchTimeline ?? []),
      {
        id: 99_001,
        time: "01:10:00",
        missionClockSeconds: 4_200,
        description: "A wording no mission has used",
      },
    ],
  };
}

/** A listed Falcon 9 mission from SLC-40 whose booster lands on a droneship, Upcoming as SpaceX gives it. */
export function listEntry(
  link: string,
  fields: Partial<MissionListEntry> = {},
): MissionListEntry {
  return {
    link,
    title: "Starlink Mission",
    vehicle: "Falcon 9",
    launchSite: "SLC-40, Florida",
    launchDate: "2030-01-02",
    launchTime: null,
    missionStatus: "upcoming",
    correlationId: `CORRELATION-${link}`,
    returnSite: "Droneship",
    ...fields,
  };
}

/** A countdown entry with a T-zero, paused or stale where asked. */
export function countdownEntry(
  correlationId: string,
  tZeroMs: number | null,
  {
    paused = false,
    stale = null,
  }: { paused?: boolean; stale?: boolean | null } = {},
): CountdownEntry {
  return {
    correlationId,
    tZeroMs,
    tZeroPaused: tZeroMs === null ? null : paused,
    tZeroStale: stale,
    launchWindow: null,
    tZeroValue: null,
  };
}

/** A launch naming SpaceX's pages for `links`, scheduled to the minute and Go for Launch unless given otherwise. */
export function launchNaming(
  id: string,
  links: readonly string[],
  scheduledTZeroMs: number,
  {
    status = { id: 1, name: "Go for Launch" },
    precision = { id: 1, name: "Minute" },
  }: {
    status?: LaunchLibrary2Launch["status"];
    precision?: LaunchLibrary2Launch["scheduledTZeroPrecision"];
  } = {},
): LaunchLibrary2Launch {
  return {
    id,
    name: `Falcon 9 Block 5 | ${id}`,
    status,
    lastUpdatedMs: 0,
    scheduledTZeroMs,
    scheduledTZeroPrecision: precision,
    launchWindow: { openMs: scheduledTZeroMs, closeMs: scheduledTZeroMs },
    pad: null,
    rocketName: "Falcon 9",
    mission: null,
    spaceXInfoUrls: links.map(
      (link) => `https://www.spacex.com/launches/${link}`,
    ),
    spaceXUpdateUrls: [],
    failReason: null,
    stages: [],
  };
}
