import type { TimelineName } from "./timelines";

/**
 * The forms in which SpaceX writes a timeline time ("Where the wordings
 * came from" in data/README.md): hours, minutes and seconds, `00:53:00`,
 * with one to three hour digits, such as `0:54:39`; followed by up to 64
 * spaces or tabs and no other white space; and, in the pre-launch timeline
 * only, signed with "- ", `- 00:53:00`. Nothing else is read: not
 * `00:54:444`, not a time of day, not a line break or a no-break space.
 *
 * The same rule, string for string, as the Convex package's mission-detail
 * reader (`TIMELINE_TIME` and `missionClockSecondsOf` in
 * packages/convex/src/spacex/mission-detail.ts), which reads the same field
 * on fetching. Change both together; the flight model cannot import it.
 */
const SPACEX_TIME = /^(\d{1,3}):([0-5]\d):([0-5]\d)[ \t]{0,64}$/;
const SIGN = "- ";

export type SpaceXTimeReading =
  { readonly missionClockSeconds: number } | { readonly problem: string };

/**
 * A timeline time on the mission clock. A pre-launch time is the time
 * before T-zero, whether it carries a sign or not, so it is negative; a
 * post-launch time is positive. A time in no listed form, or a sign in the
 * post-launch timeline, is given back as a problem, never read as a near
 * time.
 */
export function readSpaceXTime(
  time: string,
  timeline: TimelineName,
): SpaceXTimeReading {
  const beforeTZero = timeline === "preLaunchTimeline";
  const unsigned =
    beforeTZero && time.startsWith(SIGN) ? time.slice(SIGN.length) : time;
  const match = SPACEX_TIME.exec(unsigned);
  if (match === null) {
    return {
      problem: `${JSON.stringify(time)} is not in a form SpaceX's timelines are known to use: HH:MM:SS with one to three hour digits, followed by up to 64 spaces or tabs${beforeTZero ? ', and optionally signed "- "' : ", unsigned in the post-launch timeline"}`,
    };
  }
  const [hours, minutes, seconds] = match.slice(1).map(Number);
  const total =
    (hours ?? Number.NaN) * 3600 +
    (minutes ?? Number.NaN) * 60 +
    (seconds ?? Number.NaN);
  // 0 - 0 is 0, where -0 would differ from 0 under Object.is.
  return { missionClockSeconds: beforeTZero ? 0 - total : total };
}
