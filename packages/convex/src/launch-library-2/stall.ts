/**
 * What counts as a stall of the Launch Library 2 job: a query that has not
 * been tried for longer than anything that works could delay it, while
 * fetching is on and the source is not stopped. It is the Launch Library 2
 * counterpart of the SpaceX watchdog's `stalls` (src/spacex/cadence.ts).
 *
 * The Launch Library 2 planner records nothing while fetching is off, and
 * nothing of its own runs, so the watch (`launchLibrary2Schedule:watch`)
 * judges only over time it has itself seen fetching on: `watchingSince`
 * starts that time again whenever its runs are too far apart to vouch for
 * the gap, and `findStall` calls nothing a stall until the planner has had
 * time to run since then.
 *
 * Pure: the watch reads what these need and stores what they return.
 */
import { effectiveNotBefore } from "../source-state";
import { LIVE_WINDOW_BEFORE_T_ZERO_MS } from "../spacex/cadence";
import {
  LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
  launchCadence,
  LIVE_QUERY_INTERVAL_MS,
  PLANNER_PERIOD_MS,
  QUERY_INTERVAL_MS,
  REQUEST_SPACING_MS,
  type NearLaunch,
} from "./cadence";
import {
  LAUNCH_LIBRARY_2_QUERIES,
  launchLibrary2QueryNames,
  type LaunchLibrary2Query,
} from "./requests";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/**
 * A query whose `Retry-After` has just ended is not stalled until the
 * planner has had a run to ask it, and the spacing for a second request.
 */
const AFTER_RETRY_AFTER_MS = PLANNER_PERIOD_MS + REQUEST_SPACING_MS;

/**
 * The project's choice, a starting value: between missions, a query not
 * tried for 13 hours has stalled, one turn missed. Each query is asked
 * every 12 hours (`QUERY_INTERVAL_MS`). A `Retry-After` holds a query back
 * at most an hour from its try (`LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS`), which ends
 * long before its next turn; the planner runs every 5 minutes and spaces
 * the two requests 45 seconds apart; and the hourly limit, filled by runs
 * by hand, can hold a due query back for up to an hour. The hour covers
 * all of these but the last: with runs by hand filling the hourly limit,
 * the planner's period and the spacing come on top of its hour, a worst
 * case of about 13 hours 5 minutes, so such runs can raise a stall. The
 * countdown interpreter takes a Launch Library 2 read as too old only
 * after two turns and a planner period, 24 hours 5 minutes
 * (`LAUNCH_LIBRARY_2_READ_AGE_LIMIT_MS` in
 * src/live-timing/launch-library-2-rules.ts), so a stall is raised hours
 * before a page could treat that read as too old.
 */
export const STALL_MS = QUERY_INTERVAL_MS + HOUR;

/**
 * The project's choice, a starting value: inside a live window, a query not
 * tried for 45 minutes, counted from the latest of its last try, the
 * window's opening and the watch's first run that saw the window open
 * (`WatchTime.liveWindowSeenSince`), has stalled, one turn missed, as
 * between missions.
 * Each query is asked every 30 minutes (`LIVE_QUERY_INTERVAL_MS`). A
 * `Retry-After` of 30 minutes, written when the answer came in, up to 30
 * seconds after the try, ends the wait at most 31 minutes after the try;
 * meanwhile the query waits and is not stalled, and the planner's next
 * run, up to 5 minutes on, asks it, with the second request 45 seconds
 * later: about 37 minutes in all. 45 leaves room for one planner run late
 * or skipped as well. A longer `Retry-After`, up to the hour honored, can
 * raise a stall once its wait ends, when the read is near its age limit
 * too. The countdown interpreter
 * takes the read as too old at 65 minutes inside a live window
 * (`LAUNCH_LIBRARY_2_LIVE_READ_AGE_LIMIT_MS`), so a stall is raised before
 * a page treats the read as too old, when the last try read. The window
 * opens an hour before T-zero, and the limit counts from its opening, so
 * a query last asked hours before is not stalled the moment the window
 * opens: the planner first asks each query at the window's first slot,
 * T-0:58, or at T-0:28 when it last asked less than 30 minutes before
 * that (`liveSlotAtOrBefore` in cadence.ts), within 37 minutes of the
 * opening. A window can become known after it
 * opened, when an answer stores a launch brought forward or missed
 * before; the planner asks each query at its next run after that, so the
 * limit counts from the watch's first run that saw the window open, at
 * the cost of up to one of the watch's periods before a stall is raised.
 */
export const LIVE_STALL_MS = LIVE_QUERY_INTERVAL_MS + 15 * MINUTE;

/**
 * How long the watch must have seen fetching on, and the source not
 * stopped, before it calls anything a stall: two of the planner's periods.
 * Once fetching is switched on or a stop is cleared, the planner's next
 * run, within 5 minutes, asks every query that is due, and the job tries
 * it within 45 seconds; until then the queries' last tries can be any age.
 */
export const SETTLE_MS = 2 * PLANNER_PERIOD_MS;

/**
 * Two runs of the watch at most this far apart are taken to have seen
 * fetching on all the time between them: three runs of the five-minute
 * cron job that runs it. The watch writes nothing while fetching is off
 * or the source is stopped, so a longer gap may hide a time when it
 * was, and the watch starts its own time again.
 */
export const MAX_WATCH_GAP_MS = 3 * PLANNER_PERIOD_MS;

/** What the watch reads of one query's state. */
export interface QueryTries {
  /** When it was last tried, by the request's start; `null` if never. */
  lastTriedAt: number | null;
  /** No request before this, as a `Retry-After` asked; `null` if none. */
  notBefore: number | null;
}

/** What the watch keeps of itself between runs. */
export interface WatchTime {
  /** Since when it has seen fetching on and the source not stopped, at runs at most `MAX_WATCH_GAP_MS` apart. */
  watchingSince: number;
  /** Its latest run that saw fetching on and the source not stopped. */
  lastWatchedAt: number;
  /**
   * Since when its runs, on from `watchingSince`, have each seen a live
   * window open; absent while they see none. Optional so that documents
   * written before it was added are read as seeing none.
   */
  liveWindowSeenSince?: number;
}

/**
 * The watch's time after a run at `nowMs` that sees fetching on and the
 * source not stopped, and a live window open or not: it goes on from
 * `previous` if that run was at most `MAX_WATCH_GAP_MS` before, and starts
 * again at `nowMs` otherwise, or if `previous` is ahead of the clock,
 * which only a clock that jumped back leaves. The time it has seen a live
 * window goes on as well, starts at `nowMs` when the window is first seen
 * or the watch's time starts again, and ends when no window is open.
 */
export function watchTimeAfter(
  previous: WatchTime | null,
  nowMs: number,
  liveWindowOpen: boolean,
): WatchTime {
  const goesOn =
    previous !== null &&
    previous.lastWatchedAt <= nowMs &&
    nowMs - previous.lastWatchedAt <= MAX_WATCH_GAP_MS;
  const time = {
    watchingSince: goesOn ? previous.watchingSince : nowMs,
    lastWatchedAt: nowMs,
  };
  if (!liveWindowOpen) return time;
  return {
    ...time,
    liveWindowSeenSince:
      (goesOn ? previous.liveWindowSeenSince : null) ?? nowMs,
  };
}

/**
 * When the live window around `nowMs` of one of `launches` opened, or
 * `null` between missions. The windows are those the planner tells
 * (`isInsideLiveWindow` in cadence.ts): from an hour before T-zero until a
 * final status, or 3 hours after T-zero; where several hold now, the
 * earliest opening. In the hourly turns after them the watch keeps its
 * limits between missions, which an hourly read never passes.
 */
export function liveWindowOpenedAt(
  launches: readonly NearLaunch[],
  nowMs: number,
): number | null {
  const opened = launches
    .filter((launch) => launchCadence(launch, nowMs) === "live")
    .map((launch) => launch.tZeroMs - LIVE_WINDOW_BEFORE_T_ZERO_MS);
  return opened.length === 0 ? null : Math.min(...opened);
}

export type StallFinding =
  /** Fetching is off, or the source is stopped: never a stall, and the watch writes nothing. */
  | { kind: "notWatched"; reason: string }
  /**
   * A query is past its limit, but the planner may not have run since
   * fetching came on or the stop was cleared; or, inside a live window, a
   * query is past the live limit counted from its last try and the
   * window's opening, but not yet counted from the watch's first run that
   * saw the window open, as the limit is.
   */
  | { kind: "settling"; reason: string }
  | { kind: "fine"; reason: string }
  | { kind: "stalled"; queries: LaunchLibrary2Query[]; reason: string };

function durationText(ms: number): string {
  return ms % HOUR === 0
    ? `${String(ms / HOUR)} hours`
    : `${String(ms / MINUTE)} minutes`;
}

function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/**
 * Whether the Launch Library 2 job has stalled. A query has stalled when it
 * has not been tried for `STALL_MS`, or, inside a live window, for
 * `LIVE_STALL_MS` since the latest of its last try, the window's opening
 * and the watch's first run that saw it open. A query whose not-before
 * time is still ahead waits for its `Retry-After` and has not stalled.
 * Nothing has stalled while fetching is off or the source is stopped, nor
 * until the watch has seen fetching on, with no stop, for `SETTLE_MS`. A
 * query past the live limit only because the watch saw the window open
 * late is `settling`, not `fine`.
 */
export function findStall(input: {
  nowMs: number;
  fetchingOn: boolean;
  stopped: boolean;
  /**
   * Between missions, `null`; inside a live window, when it opened
   * (`liveWindowOpenedAt`) and since when the watch has seen it open
   * (`WatchTime.liveWindowSeenSince`).
   */
  liveWindow: { openedAt: number; seenSince: number } | null;
  /**
   * Since when the watch knows fetching has been on with no stop: the later
   * of its `watchingSince` and when the source's last stop was cleared.
   */
  onSince: number;
  queries: Readonly<Record<LaunchLibrary2Query, QueryTries>>;
}): StallFinding {
  const { nowMs } = input;
  if (!input.fetchingOn) {
    return { kind: "notWatched", reason: "Fetching is off." };
  }
  if (input.stopped) {
    return { kind: "notWatched", reason: "The source is stopped." };
  }
  const late: { query: LaunchLibrary2Query; limitMs: number }[] = [];
  /** Past the live limit from the last try and the opening, not yet from the watch's first sight of the window. */
  const heldBack: LaunchLibrary2Query[] = [];
  for (const query of LAUNCH_LIBRARY_2_QUERIES) {
    const { lastTriedAt, notBefore } = input.queries[query];
    const until = effectiveNotBefore(
      notBefore,
      nowMs,
      LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
    );
    if (until !== null && nowMs < until + AFTER_RETRY_AFTER_MS) continue;
    const last = lastTriedAt ?? -Infinity;
    if (nowMs - last > STALL_MS) {
      late.push({ query, limitMs: STALL_MS });
    } else if (input.liveWindow !== null) {
      const fromOpening = Math.max(last, input.liveWindow.openedAt);
      if (
        nowMs - Math.max(fromOpening, input.liveWindow.seenSince) >
        LIVE_STALL_MS
      ) {
        late.push({ query, limitMs: LIVE_STALL_MS });
      } else if (nowMs - fromOpening > LIVE_STALL_MS) {
        heldBack.push(query);
      }
    }
  }
  if (late.length === 0 && input.liveWindow !== null && heldBack.length > 0) {
    const { openedAt, seenSince } = input.liveWindow;
    return {
      kind: "settling",
      reason: `${listOf(heldBack.map((query) => launchLibrary2QueryNames[query]))} ${heldBack.length === 1 ? "has" : "have"} not been tried in over ${durationText(LIVE_STALL_MS)} inside a live window that opened at ${new Date(openedAt).toISOString()}, but the limit there is counted from when this watch first saw the window open, ${new Date(seenSince).toISOString()}, and the planner may not have run since. Nothing is called a stall before ${new Date(seenSince + LIVE_STALL_MS).toISOString()}.`,
    };
  }
  if (late.length === 0) {
    return {
      kind: "fine",
      reason:
        "Each query has been tried within its limit, or waits for its Retry-After.",
    };
  }
  if (nowMs - input.onSince < SETTLE_MS) {
    return {
      kind: "settling",
      reason: `${listOf(late.map(({ query }) => launchLibrary2QueryNames[query]))} ${late.length === 1 ? "has" : "have"} not been tried within the limit, but this watch has seen fetching on, with no stop, only since ${new Date(input.onSince).toISOString()}, and the planner may not have run since it came on. Nothing is called a stall before ${new Date(input.onSince + SETTLE_MS).toISOString()}.`,
    };
  }
  const clauses = [STALL_MS, LIVE_STALL_MS].flatMap((limitMs) => {
    const names = late
      .filter((entry) => entry.limitMs === limitMs)
      .map(({ query }) => launchLibrary2QueryNames[query]);
    if (names.length === 0) return [];
    return [
      `${listOf(names)} ${names.length === 1 ? "has" : "have"} not been tried in over ${durationText(limitMs)}${limitMs === LIVE_STALL_MS ? " inside a live window" : ""}`,
    ];
  });
  return {
    kind: "stalled",
    queries: late.map(({ query }) => query),
    reason: `${clauses.join("; ")}, while fetching is on and the source is not stopped. The planner may not be running, or the job may fail before it records a try: see the deployment's logs.`,
  };
}

/** The stall the watch has alerted and not yet seen end. */
export interface OpenStall {
  raisedAt: number;
  /** The queries found stalled while it has been open. */
  queries: LaunchLibrary2Query[];
}

/**
 * What a run of the watch does, given the stall it has open and what it
 * found: raise `stalled` once when a stall starts, and `recovered` once
 * when it ends, which is when nothing is found stalled and every query it
 * named has been tried since it was raised. A stall that lasts raises
 * nothing more; a query that stalls while it is open joins it.
 */
export function watchStep(
  open: OpenStall | null,
  finding: StallFinding,
  queries: Readonly<Record<LaunchLibrary2Query, QueryTries>>,
  nowMs: number,
): {
  open: OpenStall | null;
  alert: { kind: "stalled" | "recovered"; message: string } | null;
} {
  if (finding.kind === "notWatched") return { open, alert: null };
  if (finding.kind === "stalled") {
    if (open === null) {
      return {
        open: { raisedAt: nowMs, queries: finding.queries },
        alert: { kind: "stalled", message: finding.reason },
      };
    }
    return {
      open: {
        raisedAt: open.raisedAt,
        queries: LAUNCH_LIBRARY_2_QUERIES.filter(
          (query) =>
            open.queries.includes(query) || finding.queries.includes(query),
        ),
      },
      alert: null,
    };
  }
  if (open === null) return { open, alert: null };
  const triedAgain = open.queries.every((query) => {
    const tried = queries[query].lastTriedAt;
    return tried !== null && tried > open.raisedAt;
  });
  if (!triedAgain) return { open, alert: null };
  return {
    open: null,
    alert: {
      kind: "recovered",
      message: `${listOf(open.queries.map((query) => launchLibrary2QueryNames[query]))} ${open.queries.length === 1 ? "is" : "are"} tried again.`,
    },
  };
}
