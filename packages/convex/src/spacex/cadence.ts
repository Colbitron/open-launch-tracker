/**
 * When each SpaceX file is read. Pure: a Convex cron job calls `planFetches`
 * once a minute with what is stored and schedules what it returns.
 *
 * The countdown file follows "SpaceX website files" in
 * docs/spec/data-sources.md: every 10 minutes, every minute inside the last
 * hour before T-zero, every second in the last 3 seconds, and every minute
 * after T-zero until the live window closes. The other three follow from
 * the spec's rules; the README gives the reasons and the free-plan
 * arithmetic. A file that keeps failing backs off (`backoff`).
 */
import {
  backoff,
  effectiveNotBefore,
  FAILURES_BEFORE_ALERT,
} from "../source-state";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** How often the cron job plans. Every interval below is a whole number of these. */
export const PLANNING_PERIOD_MS = MINUTE;
/**
 * A file is due this much before its interval has fully passed, so that a
 * planning run a few seconds early, as cron runs may be, does not push a
 * read to the following minute.
 */
const SLACK_MS = 5 * SECOND;

export const COUNTDOWN_INTERVAL_MS = 10 * MINUTE;
export const COUNTDOWN_LIVE_INTERVAL_MS = MINUTE;
/** The countdown file is read this long before T-zero, once each. */
export const FINAL_READ_OFFSETS_MS = [3 * SECOND, 2 * SECOND, SECOND] as const;
/**
 * The final reads are scheduled by the planning run that sees the first of
 * them less than this far ahead: more than one planning period, so a late
 * or skipped run still leaves one that does.
 */
const FINAL_READ_LOOKAHEAD_MS = 2 * MINUTE;

export const MISSION_DETAIL_INTERVAL_MS = HOUR;
export const MISSION_DETAIL_LIVE_INTERVAL_MS = 5 * MINUTE;
export const MISSION_LIST_INTERVAL_MS = HOUR;
/** When the countdown file names a mission the stored list does not have. */
export const MISSION_LIST_UNKNOWN_MISSION_INTERVAL_MS = 10 * MINUTE;
export const VEHICLE_TRACKER_INTERVAL_MS = MINUTE;

/** The live window opens one hour before T-zero (GLOSSARY.md). */
export const LIVE_WINDOW_BEFORE_T_ZERO_MS = HOUR;
/**
 * How long after T-zero the live window is taken to close when the mission
 * detail gives no post-launch timeline: long enough for most Falcon 9
 * deployments and a Starship booster's catch.
 */
export const FALLBACK_LIVE_WINDOW_AFTER_T_ZERO_MS = 3 * HOUR;
/**
 * The longest live window the cadence follows after T-zero. The longest
 * seen is Flight 15's 22 h 32 min 34 s; a timeline reaching further is
 * clamped here, and the maintainer is alerted. Without it a timeline entry at
 * 999:59:59, which reads cleanly, would hold the one-minute cadence for 41.7
 * days.
 */
export const MAX_LIVE_WINDOW_AFTER_T_ZERO_MS = 48 * HOUR;

/** At most this many countdown entries are planned for, nearest T-zero first. */
export const MAX_PLANNED_MISSIONS = 50;
/** At most this many mission details are planned in one run, nearest T-zero first. */
export const MAX_MISSION_DETAILS = 10;
/**
 * A stored "nothing due before" further ahead than this is not believed:
 * every cadence is shorter, so the clock must have jumped back.
 */
const MAX_PLANNER_WAIT_MS = HOUR;

/** What the planner knows about one file's (or one mission detail's) reads. */
export interface FileCadence {
  /** When the planner last scheduled a read on the file's cadence. */
  lastScheduledAt: number | null;
  /** Tries in a row that gave no usable answer. */
  badTries: number;
  /** No read before this, as a `Retry-After` asked. */
  notBefore: number | null;
}

export const NEVER_READ: FileCadence = {
  lastScheduledAt: null,
  badTries: 0,
  notBefore: null,
};

/** What the planner knows about one mission in the countdown file. */
export interface CadenceMission {
  correlationId: string;
  /** From the countdown file; `null` before SpaceX sets one. */
  tZeroMs: number | null;
  /** `TZeroPaused` from the countdown file: `true` is taken as a hold. */
  tZeroPaused: boolean | null;
  /** From the mission list; `null` while the list does not name the mission. */
  link: string | null;
  /**
   * The latest post-launch timeline event, in seconds after T-zero, from the
   * latest good mission detail; `null` when there is none.
   */
  lastPlannedEventSeconds: number | null;
  /** From the latest good mission detail. */
  vehicleTrackerEnabled: boolean | null;
  /** The mission detail's reads. */
  detail: FileCadence;
}

export interface CadenceInput {
  nowMs: number;
  missions: readonly CadenceMission[];
  files: {
    countdown: FileCadence;
    missionList: FileCadence;
    vehicleTracker: FileCadence;
  };
  /** The T-zeros whose final reads have already been scheduled. */
  finalReadsScheduledFor: readonly number[];
}

export type PlannedFetch =
  | {
      file: "countdown";
      atMs: number;
      /** For a final read, the mission and T-zero it is for; it is skipped if they change. */
      finalRead: { correlationId: string; tZeroMs: number } | null;
    }
  | { file: "missionList"; atMs: number }
  | { file: "missionDetail"; atMs: number; link: string }
  | { file: "vehicleTracker"; atMs: number };

export interface CadencePlan {
  fetches: PlannedFetch[];
  /** Nothing can fall due before this, unless what is stored changes. */
  nextPlanAtMs: number;
  /** `finalReadsScheduledFor` with this plan's added, the latest 10 kept. */
  finalReadsScheduledFor: number[];
}

export interface LiveWindow {
  opensMs: number;
  closesMs: number;
}

/** Whether a timeline reaches past what the cadence follows. */
export function isLiveWindowClamped(
  lastPlannedEventSeconds: number | null,
): boolean {
  return (
    lastPlannedEventSeconds !== null &&
    lastPlannedEventSeconds * SECOND > MAX_LIVE_WINDOW_AFTER_T_ZERO_MS
  );
}

/**
 * From one hour before T-zero until the last planned event, at most
 * `MAX_LIVE_WINDOW_AFTER_T_ZERO_MS` after T-zero. The mission detail's
 * post-launch timeline stands in for the last planned event of the
 * boosters, stages and ships until the flight model names them.
 */
export function liveWindow(
  tZeroMs: number,
  lastPlannedEventSeconds: number | null,
): LiveWindow {
  const afterTZero =
    lastPlannedEventSeconds === null
      ? FALLBACK_LIVE_WINDOW_AFTER_T_ZERO_MS
      : Math.max(0, lastPlannedEventSeconds * SECOND);
  return {
    opensMs: tZeroMs - LIVE_WINDOW_BEFORE_T_ZERO_MS,
    closesMs: tZeroMs + Math.min(afterTZero, MAX_LIVE_WINDOW_AFTER_T_ZERO_MS),
  };
}

export type CountdownPhase =
  /** SpaceX has not set a T-zero. */
  | "noTZero"
  | "beforeLiveWindow"
  /** Inside the last hour before T-zero, the clock running. */
  | "lastHour"
  /** Inside the live window with `TZeroPaused` set. */
  | "hold"
  /** After T-zero, inside the live window: the mission is Active. */
  | "afterTZero"
  | "afterLiveWindow";

export function countdownPhase(
  mission: Pick<
    CadenceMission,
    "tZeroMs" | "tZeroPaused" | "lastPlannedEventSeconds"
  >,
  nowMs: number,
): CountdownPhase {
  const { tZeroMs } = mission;
  if (tZeroMs === null) return "noTZero";
  const window = liveWindow(tZeroMs, mission.lastPlannedEventSeconds);
  if (nowMs < window.opensMs) return "beforeLiveWindow";
  if (nowMs >= window.closesMs) return "afterLiveWindow";
  if (mission.tZeroPaused === true) return "hold";
  return nowMs < tZeroMs ? "lastHour" : "afterTZero";
}

const insideLiveWindow = (phase: CountdownPhase) =>
  phase === "lastHour" || phase === "hold" || phase === "afterTZero";

function countdownInterval(phase: CountdownPhase): number {
  return insideLiveWindow(phase)
    ? COUNTDOWN_LIVE_INTERVAL_MS
    : COUNTDOWN_INTERVAL_MS;
}

/**
 * Whether a file is due at `nowMs`. A last time in the future means the
 * clock jumped back: the file is due, and scheduling it corrects the time.
 */
function isDue(file: FileCadence, intervalMs: number, nowMs: number): boolean {
  const notBefore = effectiveNotBefore(file.notBefore, nowMs);
  if (notBefore !== null && nowMs < notBefore) return false;
  const lastAt = file.lastScheduledAt;
  return (
    lastAt === null || lastAt > nowMs || nowMs - lastAt >= intervalMs - SLACK_MS
  );
}

/**
 * Whether the planner may skip this run: what it stored as the next time
 * anything falls due is still ahead, and not implausibly far.
 */
export function plannerMayWait(nextPlanAt: number, nowMs: number): boolean {
  return nowMs < nextPlanAt && nextPlanAt - nowMs <= MAX_PLANNER_WAIT_MS;
}

/**
 * The countdown entries to plan for: those with a T-zero nearest to now
 * first (past or future), then those without one, at most `cap`.
 */
export function nearestMissions<T extends { tZeroMs: number | null }>(
  entries: readonly T[],
  nowMs: number,
  cap: number = MAX_PLANNED_MISSIONS,
): T[] {
  return [...entries]
    .sort(
      (a, b) =>
        Math.abs((a.tZeroMs ?? Infinity) - nowMs) -
        Math.abs((b.tZeroMs ?? Infinity) - nowMs),
    )
    .slice(0, cap);
}

/** Plans the reads due now, and the final reads of the last three seconds. */
export function planFetches(input: CadenceInput): CadencePlan {
  const { nowMs, files } = input;
  const missions = nearestMissions(input.missions, nowMs);
  const fetches: PlannedFetch[] = [];
  const nextTimes: number[] = [];
  const finalReadsScheduledFor = [...input.finalReadsScheduledFor];
  const phases = missions.map((mission) => countdownPhase(mission, nowMs));

  // Each file read on an interval, lengthened by its back-off: due now, or
  // when it next will be.
  const onInterval = (
    file: FileCadence,
    cadenceMs: number,
    inLiveWindow: boolean,
    fetch: PlannedFetch,
  ) => {
    const notBefore = effectiveNotBefore(file.notBefore, nowMs);
    if (notBefore !== null && nowMs < notBefore) {
      nextTimes.push(notBefore);
      return;
    }
    const intervalMs = Math.max(
      cadenceMs,
      backoff(file.badTries, inLiveWindow),
    );
    if (isDue(file, intervalMs, nowMs)) {
      fetches.push(fetch);
      nextTimes.push(nowMs + intervalMs - SLACK_MS);
      return;
    }
    if (file.lastScheduledAt !== null) {
      nextTimes.push(file.lastScheduledAt + intervalMs - SLACK_MS);
    }
  };

  // The countdown file, at the fastest cadence any mission needs.
  const anyInLiveWindow = phases.some(insideLiveWindow);
  onInterval(
    files.countdown,
    Math.min(COUNTDOWN_INTERVAL_MS, ...phases.map(countdownInterval)),
    anyInLiveWindow,
    { file: "countdown", atMs: nowMs, finalRead: null },
  );

  // The last three seconds, scheduled ahead once per T-zero. A hold means
  // T-zero is not to be trusted, and a failing file is backing off, so
  // none are scheduled then; nor is any read before the file's not-before
  // time, which the job's gate also refuses.
  const countdownFailing = files.countdown.badTries >= FAILURES_BEFORE_ALERT;
  const countdownNotBefore = effectiveNotBefore(
    files.countdown.notBefore,
    nowMs,
  );
  for (const [index, mission] of missions.entries()) {
    const { tZeroMs } = mission;
    if (tZeroMs === null || phases[index] !== "lastHour") continue;
    const firstReadMs = tZeroMs - FINAL_READ_OFFSETS_MS[0];
    if (firstReadMs >= nowMs + FINAL_READ_LOOKAHEAD_MS) {
      nextTimes.push(firstReadMs - FINAL_READ_LOOKAHEAD_MS);
    } else if (!countdownFailing && !finalReadsScheduledFor.includes(tZeroMs)) {
      // A run that comes too late for some of them schedules the rest.
      for (const offset of FINAL_READ_OFFSETS_MS) {
        if (tZeroMs - offset < nowMs) continue;
        if (
          countdownNotBefore !== null &&
          tZeroMs - offset < countdownNotBefore
        ) {
          continue;
        }
        fetches.push({
          file: "countdown",
          atMs: tZeroMs - offset,
          finalRead: { correlationId: mission.correlationId, tZeroMs },
        });
      }
      finalReadsScheduledFor.push(tZeroMs);
    }
  }

  // The mission list gives each mission's link; read it sooner while the
  // countdown file names a mission it lacks.
  onInterval(
    files.missionList,
    missions.some((mission) => mission.link === null)
      ? MISSION_LIST_UNKNOWN_MISSION_INTERVAL_MS
      : MISSION_LIST_INTERVAL_MS,
    false,
    { file: "missionList", atMs: nowMs },
  );

  // Each mission detail: hourly, and every 5 minutes inside its live window,
  // when SpaceX may switch the vehicle tracker on.
  const seenLinks = new Set<string>();
  for (const [index, mission] of missions.entries()) {
    const { link } = mission;
    if (link === null || seenLinks.has(link)) continue;
    if (seenLinks.size === MAX_MISSION_DETAILS) break;
    seenLinks.add(link);
    const inLiveWindow = insideLiveWindow(phases[index] ?? "noTZero");
    onInterval(
      mission.detail,
      inLiveWindow
        ? MISSION_DETAIL_LIVE_INTERVAL_MS
        : MISSION_DETAIL_INTERVAL_MS,
      inLiveWindow,
      { file: "missionDetail", atMs: nowMs, link },
    );
  }

  // The vehicle tracker names no mission, so it is read only while a
  // mission is Active inside its live window and its detail says the
  // tracker is on.
  const trackerWanted = missions.some(
    (mission, index) =>
      phases[index] === "afterTZero" && mission.vehicleTrackerEnabled === true,
  );
  if (trackerWanted) {
    onInterval(files.vehicleTracker, VEHICLE_TRACKER_INTERVAL_MS, true, {
      file: "vehicleTracker",
      atMs: nowMs,
    });
  }

  // Crossing a live window's edge or T-zero changes the cadence.
  for (const mission of missions) {
    if (mission.tZeroMs === null) continue;
    const window = liveWindow(mission.tZeroMs, mission.lastPlannedEventSeconds);
    for (const edge of [window.opensMs, mission.tZeroMs, window.closesMs]) {
      if (edge > nowMs) nextTimes.push(edge);
    }
  }

  return {
    fetches,
    nextPlanAtMs:
      nextTimes.length === 0 ? nowMs : Math.max(nowMs, Math.min(...nextTimes)),
    finalReadsScheduledFor: finalReadsScheduledFor.slice(-10),
  };
}

/** A planning run older than this, with fetching on, is a stall. */
export const PLANNER_STALL_MS = 5 * MINUTE;
/**
 * No file tried for this long, with fetching on and no stop, is a stall:
 * longer than the slowest cadence (10 minutes), its back-off (10 minutes)
 * and the longest `Retry-After` honored (30 minutes).
 */
export const TRIES_STALL_MS = 45 * MINUTE;

export type Stall = "planner" | "tries";

/**
 * The planner records each run in one of this many slots, the one for the
 * minute it ran in (`plannerRunSlot`), and the watchdog reads only the
 * slots no planner run that overlaps it can be writing
 * (`settledPlannerRuns`). The two cron jobs fire at the same instant, and
 * Convex retries a mutation that read a document a concurrent one wrote, so
 * this is what keeps the watchdog from conflicting with the planner.
 */
export const PLANNER_RUN_SLOTS = 8;

const slotOfMinute = (minute: number) =>
  ((minute % PLANNER_RUN_SLOTS) + PLANNER_RUN_SLOTS) % PLANNER_RUN_SLOTS;

/** The slot a planner run at `nowMs` records itself in. */
export function plannerRunSlot(nowMs: number): number {
  return slotOfMinute(Math.floor(nowMs / MINUTE));
}

/**
 * What the watchdog, running at `nowMs` in minute k, reads of the planner's
 * runs: the slots of minutes k − 6 to k − 2, which hold every run in the 5
 * minutes before `upToMs`, the start of minute k − 1. A planner run that
 * overlaps the watchdog and lasts less than about a minute started within
 * the minute before or after the watchdog did, so it is in minute k − 1, k
 * or k + 1, whose slots are never among these. Only a run of about a minute
 * or longer could reach one of them. That planner runs are that short rests
 * on what one does, a few small reads and writes; Convex's own time limit
 * for a mutation was not checked (the installed `convex` package states
 * none).
 */
export function settledPlannerRuns(nowMs: number): {
  upToMs: number;
  slots: number[];
} {
  const minute = Math.floor(nowMs / MINUTE);
  return {
    upToMs: (minute - 1) * MINUTE,
    slots: [2, 3, 4, 5, 6].map((back) => slotOfMinute(minute - back)),
  };
}

/**
 * Which stalls hold, while fetching is on and the source is not stopped:
 * the planner had not completed a run in the 5 minutes before
 * `plannerRunsUpTo`, the time up to which its runs are known (cron runs may
 * be skipped, or the planner may fail on every run), or no file has been
 * tried lately although fetching has been on that long.
 */
export function stalls(input: {
  nowMs: number;
  plannerRunsUpTo: number;
  lastPlannerRunAt: number | null;
  lastTriedAt: number | null;
  fetchingOnSince: number | null;
}): Stall[] {
  const found: Stall[] = [];
  if (
    input.lastPlannerRunAt === null ||
    input.plannerRunsUpTo - input.lastPlannerRunAt > PLANNER_STALL_MS
  ) {
    found.push("planner");
  }
  if (input.fetchingOnSince !== null) {
    const since = Math.max(input.lastTriedAt ?? 0, input.fetchingOnSince);
    if (input.nowMs - since > TRIES_STALL_MS) found.push("tries");
  }
  return found;
}
