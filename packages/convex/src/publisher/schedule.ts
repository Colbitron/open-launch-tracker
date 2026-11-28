/**
 * The scheduled publisher's rules, pure: its switch, its cadence, which
 * missions are in their live windows, when each is next checked outside
 * one, which status files are worth writing there, and the stall watch's
 * damping. convex/publisherSchedule.ts runs them; the package README
 * ("The scheduled publisher") gives the reasons.
 */
import {
  flightsEndMissionClockSeconds,
  parseStatusFile,
  type LifecycleOverride,
  type MissionDisplay,
  type MissionPlan,
} from "@open-launch-tracker/flight-model";
import { LIVE_WINDOW_BEFORE_T_ZERO_MS } from "../spacex/cadence";
import type {
  LiveWindow,
  MissionSchedule,
  ScheduleState,
  StallEmails,
} from "./schedule-values";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Must be exactly "on" for anything to publish by itself. */
export const PUBLISHER_SCHEDULED = "PUBLISHER_SCHEDULED";

export function scheduleSwitch(
  env: Readonly<Record<string, string | undefined>>,
): { on: true } | { on: false; reason: string } {
  return env[PUBLISHER_SCHEDULED] === "on"
    ? { on: true }
    : {
        on: false,
        reason: `${PUBLISHER_SCHEDULED} is not "on", so nothing publishes by itself`,
      };
}

/** Inside a live window, a mission's status is composed, and written if it changed, at least this often. */
export const TICK_MS = 5_000;
/** A link of the chain starts no tick after this long. */
export const LINK_TICKS_FOR_MS = 7 * MINUTE;
/** A link starts no request after this long, so its requests end before its lease does. */
export const LINK_REQUESTS_UNTIL_MS = 7.5 * MINUTE;
/** A link's lease: a minute after its last request may start, and under an action's 10 minutes. */
export const LINK_LEASE_MS = LINK_REQUESTS_UNTIL_MS + MINUTE;
/**
 * A link records what it found, and the stall watch runs, this often; and
 * a link that has not for three times as long is taken as not running.
 */
export const REFRESH_MS = 2 * MINUTE;
/** Inside a live window, a generated mission's reads of the stores are all read again this often; the countdown file's own at each new try, and its tries at every tick. */
export const READS_REFRESH_MS = 5 * MINUTE;
/** Inside a live window, a generated mission's record is read again this often: it changes only with a run of the generation job. */
export const RECORD_REFRESH_MS = 10 * MINUTE;
/**
 * A link that ended by an error, or a link of the chain that lasted less
 * than `SHORT_LINK_MS`, hands on to the next no sooner than this, so that
 * one that fails at once cannot loop; `SHORT_ENDS_ALERTED` such ends in a
 * row raise an alert.
 */
export const HAND_OVER_FLOOR_MS = 10_000;
export const SHORT_LINK_MS = 30_000;
export const SHORT_ENDS_ALERTED = 3;
/**
 * The mission field of a link's lease, and the `link` of the alert raised
 * after `SHORT_ENDS_ALERTED` short ends: a link publishes every mission, so
 * this is no mission id, and the emails name it "The scheduled publisher".
 */
export const SCHEDULED_PUBLISHER_LINK = "(scheduled publisher)";
/**
 * A generated mission still Upcoming this long past its T-zero is no
 * longer refreshed: a mission whose launch Launch Library 2 never reports
 * at its T-zero stays Upcoming for good, and would otherwise be checked for
 * good. The project's choice.
 */
export const UPCOMING_PAST_T_ZERO_KEPT_MS = 2 * DAY;
/** The cron's interval (convex/crons.ts). */
export const CRON_INTERVAL_MS = 30 * MINUTE;
/** Outside its live window, a generated mission is checked in full after this long at the latest, to catch a push of the library. */
export const GENERATED_RECHECK_MS = 12 * HOUR;
/**
 * Outside its live window, a generated mission whose inputs changed is
 * checked at most this often, so that a countdown file whose every try
 * differs cannot have it checked at every cron run: every 6 hours while its
 * window is more than a day away, or past, or not known
 * (`GENERATED_FAR_SPACING_MS`); every 2 hours within the day before it; and
 * at every cron run once it opens within `NEAR_WINDOW_MS`.
 */
export const GENERATED_FAR_SPACING_MS = 6 * HOUR;
export const GENERATED_CHANGE_SPACING_MS = 2 * HOUR;
export const NEAR_WINDOW_MS = 3 * HOUR;
export const WITHIN_A_DAY_MS = DAY;
/**
 * The chain runs this long past a window's last planned event, so that the
 * flip to Ended there is published by it, and not by a later check.
 */
export const WINDOW_GRACE_MS = MINUTE;
/** Outside its live window, a hand-written mission is checked again after this long at the latest, to catch a push. */
export const HAND_WRITTEN_RECHECK_MS = 12 * HOUR;
/** Inside a live window, no publish that succeeded for this long is a stall. */
export const STALL_LIMIT_MS = MINUTE;
/**
 * Urgent stall emails, damped: at most this many for each live window, at
 * least this far apart for the whole publisher, and at most this many a
 * UTC day, well under the day's 30 emails.
 */
export const MAX_STALL_EMAILS_PER_WINDOW = 3;
export const STALL_EMAIL_SPACING_MS = 15 * MINUTE;
export const MAX_STALL_EMAILS_PER_DAY = 8;

/** A mission's live window: from an hour before T-zero to its last planned event. */
export function liveWindow(
  tZeroMs: number,
  windowEndMissionClockSeconds: number,
): LiveWindow {
  return {
    opensAt: tZeroMs - LIVE_WINDOW_BEFORE_T_ZERO_MS,
    closesAt:
      tZeroMs +
      Math.max(0, windowEndMissionClockSeconds) * 1000 +
      WINDOW_GRACE_MS,
  };
}

export function isLive(mission: MissionSchedule, atMs: number): boolean {
  return (
    !mission.ended &&
    mission.retired === null &&
    mission.window !== null &&
    mission.window.opensAt <= atMs &&
    atMs < mission.window.closesAt
  );
}

/** Whether the chain must run now: a mission is in its live window, or a late commit is still guarded. */
export function chainNeeded(state: ScheduleState, atMs: number): boolean {
  return (
    state.missions.some((mission) => isLive(mission, atMs)) ||
    (state.guardedUntil !== null && state.guardedUntil > atMs)
  );
}

/** The next live window to open within `withinMs`, if any. */
export function nextOpening(
  state: ScheduleState,
  atMs: number,
  withinMs: number,
): number | null {
  const openings = state.missions
    .filter(
      (mission) =>
        !mission.ended && mission.retired === null && mission.window !== null,
    )
    .map((mission) => mission.window?.opensAt ?? Infinity)
    .filter((opensAt) => opensAt > atMs && opensAt <= atMs + withinMs);
  return openings.length === 0 ? null : Math.min(...openings);
}

/**
 * Whether a mission outside its live window is due a check. `listed`: the
 * generation job's newest run generated it, which is all a retired mission
 * is checked on (`retired`).
 */
export function checkDue(
  mission: MissionSchedule,
  atMs: number,
  stamp: string | null,
  listed = false,
): boolean {
  if (mission.ended) return false;
  if (mission.retired !== null) {
    return (
      listed &&
      (mission.lastCheckedAt === null ||
        atMs - mission.lastCheckedAt >= GENERATED_FAR_SPACING_MS)
    );
  }
  if (mission.nextCheckAt === null || mission.nextCheckAt <= atMs) return true;
  if (mission.kind !== "generated" || stamp === mission.stamp) return false;
  // Near: a window still to open within the hour's few; one already past
  // is not near.
  const near =
    mission.window !== null &&
    mission.window.opensAt > atMs &&
    mission.window.opensAt - atMs < NEAR_WINDOW_MS;
  const withinADay =
    mission.window !== null &&
    mission.window.opensAt > atMs &&
    mission.window.opensAt - atMs < WITHIN_A_DAY_MS;
  return (
    near ||
    mission.lastCheckedAt === null ||
    atMs - mission.lastCheckedAt >=
      (withinADay ? GENERATED_CHANGE_SPACING_MS : GENERATED_FAR_SPACING_MS)
  );
}

/**
 * What of the interpreter's timing the status file carries, as one text:
 * a check outside the live window that finds it, and the record, the same
 * as at the last full publish has nothing beyond the sources' times to
 * write.
 */
export function timingDigest(timing: {
  status: unknown;
  liftoff: string;
  scrubOfCurrentTZero: boolean;
  notRecognized: { source: string; reason: string } | null;
  rules: readonly string[];
}): string {
  return JSON.stringify([
    timing.status,
    timing.liftoff,
    timing.scrubOfCurrentTZero,
    timing.notRecognized === null
      ? null
      : [timing.notRecognized.source, timing.notRecognized.reason],
    // A liftoff Launch Library 2 reports, beside the same countdown
    // timing as one only assumed (option E), changes the lifecycle state.
    ...(timing.rules.includes("launch-library-2-liftoff-reported")
      ? ["reported"]
      : []),
  ]);
}

/**
 * The spans of a reported time's precisions, as the flight-model library's
 * `TIME_PRECISION_MS` gives them, which it does not export: a second and a
 * minute. An outcome dated by a reported time falls due at the end of its
 * span (`reportedTimeEndMs`, likewise not exported), so each reported
 * time's start plus each span is a candidate: one is its instant, and the
 * other at most one check more.
 */
const REPORTED_TIME_SPANS_MS = [1000, 60_000] as const;

/** When each reported time a record's display gives starts: one for each planned end reached that gives a time. */
export function reportedTimeStarts(display: MissionDisplay): number[] {
  return [...display.plannedEndsReached.values()].flatMap(({ reportedTime }) =>
    reportedTime === undefined ? [] : [reportedTime.startMs],
  );
}

/**
 * When a hand-written mission is next checked: at the next instant its
 * status file can change by time alone, T-zero, an event's planned
 * instant, a hand correction's end, the end of each reported time's span,
 * at which an outcome dated by it falls due (`reportedTimeStartsMs`, each
 * planned end reached that gives a time), or the instant the lifecycle
 * rule or the settings entry ends it, and at most
 * `HAND_WRITTEN_RECHECK_MS` from now, which catches a push of the data
 * folder or the library. A link keeps a hand-written mission's files until
 * this instant (`HandBuildCache` in convex/publisher.ts), so it must be no
 * later than any instant its status file changes.
 */
export function handWrittenNextCheck(
  plan: MissionPlan,
  override: LifecycleOverride | undefined,
  atMs: number,
  reportedTimeStartsMs: readonly number[] = [],
): number {
  const at = (seconds: number) => plan.tZeroMs + Math.round(seconds * 1000);
  const candidates = [
    plan.tZeroMs,
    at(flightsEndMissionClockSeconds(plan)),
    ...plan.events.map((event) => at(event.missionClockSeconds)),
    ...plan.handCorrections.map((correction) =>
      at(correction.endMissionClockSeconds),
    ),
    ...(override?.kind === "end" ? [override.endsAtMs] : []),
    ...reportedTimeStartsMs.flatMap((startMs) =>
      REPORTED_TIME_SPANS_MS.map((span) => startMs + span),
    ),
  ].filter((ms) => ms > atMs);
  return Math.min(atMs + HAND_WRITTEN_RECHECK_MS, ...candidates);
}

/**
 * Outside a live window, whether a status file differs from the one in
 * the bucket by more than when its sources last answered. The project's
 * reading of "publish on change only": a page shows the sources' state
 * only inside a live window (live-mode.md, "Source state"), so a status
 * file that differs only there is not written outside one, and the
 * sources are brought up to date with the next other change, or when the
 * window opens. A text either cannot read is a change.
 */
export function differsBeyondSources(
  previousText: string,
  nextText: string,
): boolean {
  try {
    const strip = (text: string) =>
      JSON.stringify({ ...parseStatusFile(text), sourcesLastAnsweredMs: {} });
    return strip(previousText) !== strip(nextText);
  } catch {
    return true;
  }
}

/** What the stall watch decides for one mission at one look. */
export interface StallStep {
  mission: MissionSchedule;
  stallEmails: StallEmails;
  /** `stalled`: raise the urgent alert; `recovered`: say the emailed stall ended. */
  alert:
    | { op: "stalled"; message: string }
    | { op: "recovered"; message: string }
    | null;
}

/**
 * Whether an urgent stall email may go now for a stall in the window that
 * opens at `windowOpensAt`, and the count after it: at most
 * `MAX_STALL_EMAILS_PER_WINDOW` for each window, so that a stall at launch
 * is not left unemailed by stalls earlier in the day, at least
 * `STALL_EMAIL_SPACING_MS` apart for the whole publisher, and at most
 * `MAX_STALL_EMAILS_PER_DAY` a UTC day. One held back is counted, and the
 * next one emailed says how many were.
 */
export function stallEmail(
  stallEmails: StallEmails,
  windowOpensAt: number | null,
  atMs: number,
): { allowed: boolean; held: number; stallEmails: StallEmails } {
  const day = Math.floor(atMs / DAY);
  let emails =
    stallEmails.day === day ? stallEmails : { ...stallEmails, day, count: 0 };
  if (emails.windowOpensAt !== windowOpensAt) {
    emails = { ...emails, windowOpensAt, windowCount: 0 };
  }
  const allowed =
    emails.windowCount < MAX_STALL_EMAILS_PER_WINDOW &&
    emails.count < MAX_STALL_EMAILS_PER_DAY &&
    (emails.lastAt === null || atMs - emails.lastAt >= STALL_EMAIL_SPACING_MS);
  if (!allowed) {
    return {
      allowed,
      held: emails.heldSinceLast,
      stallEmails: { ...emails, heldSinceLast: emails.heldSinceLast + 1 },
    };
  }
  return {
    allowed,
    held: emails.heldSinceLast,
    stallEmails: {
      ...emails,
      count: emails.count + 1,
      windowCount: emails.windowCount + 1,
      lastAt: atMs,
      heldSinceLast: 0,
    },
  };
}

const heldText = (held: number) =>
  held === 0
    ? ""
    : ` ${String(held)} stall${held === 1 ? "" : "s"} since the last stall email ${held === 1 ? "was" : "were"} not emailed, by the damping.`;

/**
 * The stall watch for one mission: inside its live window, no publish of
 * it has succeeded for `STALL_LIMIT_MS`. A stall is emailed at once, as
 * the fetch jobs' stalls are, but damped (`stallEmail`). A stall that
 * opens while damped is counted, not emailed; only an emailed stall has
 * its end told, in the hourly digest.
 */
export function stallStep(
  mission: MissionSchedule,
  stallEmails: StallEmails,
  atMs: number,
): StallStep {
  const live = isLive(mission, atMs);
  const since =
    mission.lastSuccessAt === null
      ? (mission.window?.opensAt ?? atMs)
      : Math.max(mission.lastSuccessAt, mission.window?.opensAt ?? 0);
  const stalled = live && atMs - since > STALL_LIMIT_MS;
  if (!stalled) {
    if (mission.stall === null) return { mission, stallEmails, alert: null };
    const ended = { ...mission, stall: null };
    return mission.stall.emailed
      ? {
          mission: ended,
          stallEmails,
          alert: {
            op: "recovered",
            message: `${mission.missionId}: publishing resumed${live ? "" : ", or its live window closed"}, after a stall from ${new Date(mission.stall.since).toISOString()}.`,
          },
        }
      : { mission: ended, stallEmails, alert: null };
  }
  if (mission.stall !== null) return { mission, stallEmails, alert: null };
  const email = stallEmail(stallEmails, mission.window?.opensAt ?? null, atMs);
  if (!email.allowed) {
    return {
      mission: { ...mission, stall: { since, emailed: false } },
      stallEmails: email.stallEmails,
      alert: null,
    };
  }
  return {
    mission: { ...mission, stall: { since, emailed: true } },
    stallEmails: email.stallEmails,
    alert: {
      op: "stalled",
      message: `${mission.missionId}: inside its live window, no publish has succeeded since ${new Date(since).toISOString()}, for more than ${String(STALL_LIMIT_MS / 1000)} seconds; the status file in the bucket stands meanwhile.${heldText(email.held)}`,
    },
  };
}

/**
 * How soon a link hands on to the next: at once, unless it ended by an
 * error, or it was a link of the chain that lasted under `SHORT_LINK_MS`,
 * when no sooner than `HAND_OVER_FLOOR_MS`, which counts as a short end.
 */
export function handOver(link: {
  threw: boolean;
  lastedMs: number;
  chain: boolean;
}): { delayMs: number; short: boolean } {
  const short = link.threw || (link.chain && link.lastedMs < SHORT_LINK_MS);
  return { delayMs: short ? HAND_OVER_FLOOR_MS : 0, short };
}

/**
 * Whether a generated mission is to be no longer refreshed though it is
 * not Ended: still Upcoming `UPCOMING_PAST_T_ZERO_KEPT_MS` past the
 * T-zero of its window.
 */
export function upcomingTooLong(
  mission: MissionSchedule,
  lifecycleState: string | null,
  atMs: number,
): boolean {
  return (
    mission.kind === "generated" &&
    lifecycleState === "Upcoming" &&
    mission.window !== null &&
    atMs >
      mission.window.opensAt +
        LIVE_WINDOW_BEFORE_T_ZERO_MS +
        UPCOMING_PAST_T_ZERO_KEPT_MS
  );
}

/** A generated mission with no success, or no check, for this long, outside its window, leaves the schedule. */
export const GENERATED_KEPT_MS = 30 * DAY;

/**
 * The missions with every generated one that has had no publish succeed,
 * or no check, for `GENERATED_KEPT_MS` outside its live window left out,
 * as one Ended and so no longer checked, or one SpaceX no longer lists,
 * which the composer refuses: so that the schedule's one document, read at
 * each cron run and each minute of a link, does not grow without bound.
 * One the generation job generates again rejoins at the next cron run.
 */
export function pruned(
  missions: readonly MissionSchedule[],
  atMs: number,
): MissionSchedule[] {
  return missions.filter(
    (mission) =>
      mission.kind === "handWritten" ||
      isLive(mission, atMs) ||
      (mission.lastSuccessAt ?? mission.lastCheckedAt ?? atMs) >
        atMs - GENERATED_KEPT_MS,
  );
}
