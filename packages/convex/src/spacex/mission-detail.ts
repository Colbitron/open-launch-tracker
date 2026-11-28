import {
  boolean,
  identifier,
  integer,
  orNull,
  REJECTED,
  text,
  type JsonObject,
  type Path,
  type ReadResult,
  type Rule,
  type ShapeCheck,
} from "../read-result";
import { readSpaceXFile, type SpaceXFile } from "./spacex-file";

/** One planned event on a mission's timeline. Timelines are planned times, not what happened. */
export interface TimelineEntry {
  /** SpaceX's own id for the entry, a whole number such as 14629. */
  id: number;
  /**
   * The time exactly as SpaceX wrote it, white space and sign included, such
   * as "00:02:31 " or "- 00:53:00".
   */
  time: string;
  /** Where the event is planned on the mission clock: negative before T-zero. */
  missionClockSeconds: number;
  /** As SpaceX wrote it. The flight model maps it to a canonical event. */
  description: string;
}

/** A webcast's identifiers. Webcast video itself is never read. */
export interface Webcast {
  /** The broadcast's id on its platform, such as an X broadcast id. */
  videoId: string;
  /** Says which platform `videoId` belongs to, such as "x-live-studio". */
  streamingVideoType: string;
}

/**
 * A mission's detail file
 * (`https://content.spacex.com/api/spacex-website/missions/{link}`).
 */
export interface MissionDetail {
  /** The countdown events before T-zero, or `null` when SpaceX has published none. */
  preLaunchTimeline: TimelineEntry[] | null;
  /** The planned events from T-zero on, or `null` when SpaceX has published none. */
  postLaunchTimeline: TimelineEntry[] | null;
  webcasts: Webcast[];
  /**
   * Whether SpaceX has switched the vehicle tracker on for this mission. The
   * tracker file names no mission, so this says when to read it. `null`
   * would be an unset field in this CMS; both copies seen held `false`.
   */
  vehicleTrackerEnabled: boolean | null;
}

/** More entries than this is reported, not walked. Flight 15 had 12 and 26. */
const MAX_TIMELINE_ENTRIES = 1000;
const MAX_WEBCASTS = 100;

// "Hr/Min/Sec", as the timeline's own header says, in the forms SpaceX writes
// (see "Where the wordings came from" in data/README.md): "00:02:31", with a
// one-digit hour "0:54:39", either followed by spaces or tabs, such as
// "00:02:31 ". Up to three hour digits leaves room for missions over 4 days.
// On the pre-launch timeline a time may also be signed with "- ", as in
// "- 00:53:00", which is the same time as "00:53:00". A sign without its
// space, a "+", leading white space, a fraction or minutes past 59 means the
// format changed. The trailing white space is bounded far above the 15
// characters seen, so that what is stored stays small.
const TIMELINE_TIME = /^(\d{1,3}):([0-5]\d):([0-5]\d)[ \t]{0,64}$/;
const SIGN = "- ";

const POST_LAUNCH_TIME = `a time written HH:MM:SS with one to three hour digits, such as "00:02:19" or "0:54:39", optionally followed by spaces or tabs`;
const PRE_LAUNCH_TIME = `${POST_LAUNCH_TIME}, and optionally signed "- "`;

/**
 * A timeline time as seconds from T-zero, or `undefined` for a time in no
 * form SpaceX is known to write. The pre-launch timeline gives how long before
 * T-zero, so its "00:50:00" and "- 00:50:00" are both 50 minutes before
 * T-zero. No time is guessed.
 */
function missionClockSecondsOf(
  time: string,
  beforeTZero: boolean,
): number | undefined {
  const unsigned =
    beforeTZero && time.startsWith(SIGN) ? time.slice(SIGN.length) : time;
  const match = TIMELINE_TIME.exec(unsigned);
  if (!match) return undefined;
  const [, hours, minutes, seconds] = match.map(Number);
  if (hours === undefined || minutes === undefined || seconds === undefined)
    return undefined;
  const total = hours * 3600 + minutes * 60 + seconds;
  // 0 - 0 is 0, where -0 would be -0, which differs from 0 under Object.is.
  return beforeTZero ? 0 - total : total;
}

/** SpaceX's entry ids seen run from 14629 to 44515. */
const entryId = integer(
  "a whole number from 1 to 2^53 - 1",
  1,
  Number.MAX_SAFE_INTEGER,
);

/**
 * A webcast's `videoId`, without the white space SpaceX sometimes leaves at
 * its ends (a trailing tab, a leading space), which is no part of the id.
 */
const videoId: Rule<string> = {
  ...identifier,
  accept: (value) =>
    typeof value === "string" ? identifier.accept(value.trim()) : REJECTED,
};

function readTimeline(
  check: ShapeCheck,
  file: JsonObject,
  name: "preLaunchTimeline" | "postLaunchTimeline",
): TimelineEntry[] | null {
  const path: Path = [name];
  const timeline = check.objectOrNull(check.field(file, name), path);
  if (!timeline) return null;
  const entriesPath: Path = [name, "timelineEntries"];
  const beforeTZero = name === "preLaunchTimeline";
  const result: TimelineEntry[] = [];
  const values =
    check.array(
      check.field(timeline, "timelineEntries"),
      entriesPath,
      MAX_TIMELINE_ENTRIES,
    ) ?? [];
  for (const [index, value] of values.entries()) {
    const at = [...entriesPath, index];
    const entry = check.object(value, at);
    if (!entry) continue;
    const id = check.takeField(entry, at, "id", entryId);
    const time = check.field(entry, "time");
    const missionClockSeconds =
      typeof time === "string"
        ? missionClockSecondsOf(time, beforeTZero)
        : undefined;
    // A time that cannot be placed on the mission clock is reported, which
    // makes the whole detail a shape change, and its entry is not built: an
    // unknown time is never stood in for.
    if (typeof time !== "string" || missionClockSeconds === undefined) {
      check.report(
        [...at, "time"],
        beforeTZero ? PRE_LAUNCH_TIME : POST_LAUNCH_TIME,
        time,
      );
    }
    const description = check.takeField(entry, at, "description", text);
    if (typeof time !== "string" || missionClockSeconds === undefined) continue;
    result.push({ id, time, missionClockSeconds, description });
  }
  return result;
}

/**
 * Reads a mission detail file. The timelines' entries sit in
 * `timelineEntries` inside each timeline object.
 */
export function readMissionDetail(
  input: unknown,
): ReadResult<MissionDetail, SpaceXFile> {
  return readSpaceXFile("missionDetail", input, (check, value) => {
    const file = check.object(value, []);
    if (!file) {
      return {
        preLaunchTimeline: null,
        postLaunchTimeline: null,
        webcasts: [],
        vehicleTrackerEnabled: null,
      };
    }
    const webcasts: Webcast[] = [];
    const webcastValues =
      check.array(check.field(file, "webcasts"), ["webcasts"], MAX_WEBCASTS) ??
      [];
    for (const [index, webcastValue] of webcastValues.entries()) {
      const at = ["webcasts", index];
      const webcast = check.object(webcastValue, at);
      if (!webcast) continue;
      webcasts.push({
        videoId: check.takeField(webcast, at, "videoId", videoId),
        streamingVideoType: check.takeField(
          webcast,
          at,
          "streamingVideoType",
          identifier,
        ),
      });
    }
    return {
      preLaunchTimeline: readTimeline(check, file, "preLaunchTimeline"),
      postLaunchTimeline: readTimeline(check, file, "postLaunchTimeline"),
      webcasts,
      vehicleTrackerEnabled: check.takeField(
        file,
        [],
        "vehicleTrackerEnabled",
        orNull(boolean),
      ),
    };
  });
}
