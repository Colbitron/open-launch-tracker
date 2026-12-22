/**
 * How often the Launch Library 2 job asks, and the most it may ask in any
 * hour. The Space Devs allow "up to 15 API calls per hour (per IP)" without
 * an account; the job stays well inside that, so that the project's two
 * deployments together, both switched on, still would.
 *
 * The cadence polls by condition: each query is asked twice a day between
 * missions and twice an hour inside a live window. After a launch (below,
 * `HOURLY_AFTER_T_ZERO_MS`): twice an hour until the launch's status is
 * final, hourly from 3 hours after T-zero, and no longer after 48 hours.
 * A query whose last answer was a rate limit is asked again at the next
 * eligible planner run, once its Retry-After has passed, whatever the
 * cadence.
 *
 * Pure: the planner (convex/launchLibrary2Schedule.ts) and the job's gate
 * (convex/launchLibrary2Records.ts) store and apply what these return.
 */
import { effectiveNotBefore, type TryOutcomeKind } from "../source-state";
import { LIVE_WINDOW_BEFORE_T_ZERO_MS } from "../spacex/cadence";
import {
  LAUNCH_LIBRARY_2_QUERIES,
  REQUEST_TIMEOUT_MS,
  type LaunchLibrary2Query,
} from "./requests";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Between missions, each query is asked twice a day. */
export const QUERY_INTERVAL_MS = 12 * HOUR;
/** Inside a live window, each query is asked twice an hour. */
export const LIVE_QUERY_INTERVAL_MS = 30 * MINUTE;
/**
 * A query is due this much before its interval has fully passed, so that a
 * planning run a few seconds early, as cron runs may be, does not push a
 * request to the following run, five minutes later.
 */
const SLACK_MS = 5 * SECOND;
/**
 * The most requests a deployment makes in any 60 minutes, counted before
 * each request, whoever starts it: the planner or a run by hand. The
 * planner's cadence needs 4 inside a live window, and 5 when a request
 * from an hour before still counts by a fraction of a second. At 6, the
 * development and production deployments together make at most 12 of the
 * 15.
 */
export const MAX_REQUESTS_PER_HOUR = 6;
/** The window the count covers. */
export const REQUEST_COUNT_WINDOW_MS = HOUR;
/**
 * A request not yet recorded this long after it started is no longer waited
 * for (`inFlightGate`): its fetch is limited to `REQUEST_TIMEOUT_MS`, and
 * recording it takes a few seconds.
 */
export const IN_FLIGHT_MS = REQUEST_TIMEOUT_MS + 15 * SECOND;
/**
 * Requests the planner schedules in one run are this far apart, so that the
 * second is not refused while the first takes its full time.
 */
export const REQUEST_SPACING_MS = IN_FLIGHT_MS;
/** The Launch Library 2 planner runs every five minutes (convex/crons.ts). */
export const PLANNER_PERIOD_MS = 5 * MINUTE;
/**
 * A job the planner scheduled and that has not tried its request this long
 * after is taken for dead, and no longer keeps its query from being
 * scheduled again.
 */
export const SCHEDULED_JOB_LIMIT_MS = PLANNER_PERIOD_MS + IN_FLIGHT_MS;

/**
 * Whether one more request may start now, given the deployment's requests
 * started in the last `IN_FLIGHT_MS` and, for each query, the start of its
 * newest recorded try: none while one of them has no recorded try. So in
 * normal operation requests do not overlap, whoever starts them, and an
 * answer does not arrive after later ones were already counted as rate
 * limits in a row. A request whose try is not recorded within
 * `IN_FLIGHT_MS` no longer holds others back.
 */
export function inFlightGate(
  requests: readonly { requestedAt: number; query: LaunchLibrary2Query }[],
  lastTriedAt: Readonly<Record<LaunchLibrary2Query, number | null>>,
): { go: true } | { go: false; reason: string } {
  const unrecorded = requests.find(
    ({ requestedAt, query }) => (lastTriedAt[query] ?? -Infinity) < requestedAt,
  );
  if (!unrecorded) return { go: true };
  return {
    go: false,
    reason: `A request to Launch Library 2 started at ${new Date(unrecorded.requestedAt).toISOString()} has no recorded answer yet, so no request is made before ${new Date(unrecorded.requestedAt + IN_FLIGHT_MS).toISOString()}, so that requests do not overlap.`,
  };
}
/**
 * A `Retry-After` from Launch Library 2 is honored up to an hour, the
 * window its hourly limit counts, rather than the 30 minutes other sources
 * get (`MAX_RETRY_AFTER_SECONDS`): a query rate-limited is otherwise asked
 * again at the planner's next run, before the library asked.
 */
export const LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS = 60 * 60;

/**
 * How many of `requestTimes` (when each request was started) fall in the
 * hour up to `nowMs`. A time after `nowMs` counts too: only a clock that
 * jumped back leaves one, and counting it holds requests back rather than
 * letting more through.
 */
export function requestsInLastHour(
  requestTimes: readonly number[],
  nowMs: number,
): number {
  return requestTimes.filter((at) => at > nowMs - REQUEST_COUNT_WINDOW_MS)
    .length;
}

/**
 * Whether one more request may be made now, given when the deployment's
 * requests in the last hour were started.
 */
export function hourlyRequestGate(
  requestTimes: readonly number[],
  nowMs: number,
): { go: true } | { go: false; reason: string } {
  const made = requestsInLastHour(requestTimes, nowMs);
  if (made < MAX_REQUESTS_PER_HOUR) return { go: true };
  const oldest = Math.min(
    ...requestTimes.filter((at) => at > nowMs - REQUEST_COUNT_WINDOW_MS),
  );
  return {
    go: false,
    reason: `This deployment has made ${String(made)} requests to Launch Library 2 in the last hour, the most it makes in any hour (${String(MAX_REQUESTS_PER_HOUR)}), so no request is made before ${new Date(oldest + REQUEST_COUNT_WINDOW_MS).toISOString()}.`,
  };
}

/**
 * After a launch, each query is asked every 30 minutes after T-zero until
 * a final status, then twice a day again; with none by 3 hours, hourly
 * until one comes, giving up after 48 hours. From 3 hours after T-zero,
 * with no final status yet, each query is asked hourly; so it is after a
 * final status while a landing attempted has no result, up to 48 hours.
 */
export const HOURLY_AFTER_T_ZERO_MS = 3 * HOUR;
/** Hourly, from 3 hours after T-zero until a final status. */
export const HOURLY_QUERY_INTERVAL_MS = HOUR;
/**
 * A launch with no final status two days after its T-zero is read for no
 * longer. Two days, not one: a Starship flight's planned end can be 22.5
 * hours after T-zero, and a landing reported not successful after it
 * still changes what is drawn (live-mode.md, "Holds, scrubs and
 * failures").
 */
export const GIVE_UP_AFTER_T_ZERO_MS = 48 * HOUR;

/**
 * A stored launch, as the planner and the stall watch read it: its
 * scheduled T-zero, and whether its status is final ("Launch Successful"
 * or "Launch Failure", `isFinalStatus` in src/live-timing).
 */
export interface NearLaunch {
  readonly tZeroMs: number;
  readonly final: boolean;
  /** Whether a landing of the launch is attempted and has no result yet. */
  readonly landingDue?: boolean;
}

/**
 * How one stored launch paces the queries at `nowMs`: `live`, every 30
 * minutes, from an hour before its T-zero, and after T-zero until its
 * status is final, up to 3 hours after it; `hourly`, from then until a
 * final status or 48 hours after T-zero, and after a final status while a
 * landing has no result; `null` otherwise, twice a day.
 * Before T-zero a launch's status is not read for finality: a final status
 * with T-zero still to come is a record not yet corrected.
 */
export function launchCadence(
  launch: NearLaunch,
  nowMs: number,
): "live" | "hourly" | null {
  const { tZeroMs } = launch;
  if (nowMs < tZeroMs - LIVE_WINDOW_BEFORE_T_ZERO_MS) return null;
  if (nowMs < tZeroMs) return "live";
  if (launch.final && launch.landingDue !== true) return null;
  if (!launch.final && nowMs < tZeroMs + HOURLY_AFTER_T_ZERO_MS) return "live";
  if (nowMs < tZeroMs + GIVE_UP_AFTER_T_ZERO_MS) return "hourly";
  return null;
}

/**
 * The T-zeros a launch pacing the queries around now can have: those after
 * `afterMs` and at or before `untilMs`, an hour ahead and 48 hours back.
 * The planner reads the stored launches' scheduled T-zeros in this range,
 * and `launchCadence` decides. With `liveOnly`, as the stall watch reads,
 * only those whose live window can hold now: 3 hours back.
 */
export function liveWindowTZeroRange(
  nowMs: number,
  liveOnly = false,
): {
  afterMs: number;
  untilMs: number;
} {
  return {
    afterMs:
      nowMs - (liveOnly ? HOURLY_AFTER_T_ZERO_MS : GIVE_UP_AFTER_T_ZERO_MS),
    untilMs: nowMs + LIVE_WINDOW_BEFORE_T_ZERO_MS,
  };
}

/**
 * Whether `nowMs` is inside the live window of one of `launches`: from an
 * hour before its T-zero until its status is final, or 3 hours after
 * T-zero, whichever comes first (`launchCadence`). The window is no longer
 * the SpaceX planner's fallback of 3 hours after T-zero whatever the
 * status: a final status closes it. With no launch known, it is between
 * missions.
 */
export function isInsideLiveWindow(
  launches: readonly NearLaunch[],
  nowMs: number,
): boolean {
  return launches.some((launch) => launchCadence(launch, nowMs) === "live");
}

/** How long a query waits after it was last scheduled: the fastest any launch asks. */
export function queryIntervalMs(
  launches: readonly NearLaunch[],
  nowMs: number,
): number {
  const paces = launches.map((launch) => launchCadence(launch, nowMs));
  if (paces.includes("live")) return LIVE_QUERY_INTERVAL_MS;
  if (paces.includes("hourly")) return HOURLY_QUERY_INTERVAL_MS;
  return QUERY_INTERVAL_MS;
}

/**
 * Inside a live window, each query is due at T-zero plus this, and every
 * 30 minutes either side of it from the window's opening: T-0:58, T-0:28,
 * T+0:02, T+0:32 and so on, rather than 30 minutes after it was last
 * scheduled. The planner runs on the five-minute marks, so the read after
 * T-zero lands 2 to 7 minutes after it, whatever the T-zero's phase: 2
 * minutes leaves the library's editors time to report a liftoff
 * (USSF-317's "Launch in Flight" was written 56 seconds after it), and
 * the rest is the planner's period. The project's choice.
 */
export const LIVE_SLOT_AFTER_T_ZERO_MS = 2 * MINUTE;
/**
 * Inside the anchor's live window, a slot is not taken if the query was
 * scheduled less than this before it, as after the T-zero moved or the
 * anchor changed: then the next slot is, less than 45 minutes after the
 * last, inside the stall watch's live limit (`LIVE_STALL_MS` in
 * stall.ts, 45 minutes, less the planner's period).
 */
const LIVE_SLOT_MIN_GAP_MS = 10 * MINUTE;

/**
 * The launch that anchors the live slots at `nowMs`: of those inside
 * their live window (`launchCadence` is `live`), the one with the latest
 * T-zero, so a launch's own slots hold from its window's opening; `null`
 * when none is.
 */
export function liveSlotAnchor(
  launches: readonly NearLaunch[],
  nowMs: number,
): NearLaunch | null {
  let anchor: NearLaunch | null = null;
  for (const launch of launches) {
    if (launchCadence(launch, nowMs) !== "live") continue;
    if (anchor === null || launch.tZeroMs > anchor.tZeroMs) anchor = launch;
  }
  return anchor;
}

/**
 * The latest live slot of a launch at T-zero `tZeroMs` at or before `nowMs`
 * (within the planner's `SLACK_MS`, as a run a few seconds early sees it),
 * or `null` when none is yet inside its live window: T-zero plus
 * `LIVE_SLOT_AFTER_T_ZERO_MS` and any whole number of 30 minutes, from an
 * hour before T-zero.
 */
export function liveSlotAtOrBefore(
  tZeroMs: number,
  nowMs: number,
): number | null {
  const first = tZeroMs + LIVE_SLOT_AFTER_T_ZERO_MS;
  const slot =
    first +
    Math.floor((nowMs + SLACK_MS - first) / LIVE_QUERY_INTERVAL_MS) *
      LIVE_QUERY_INTERVAL_MS;
  return slot >= tZeroMs - LIVE_WINDOW_BEFORE_T_ZERO_MS ? slot : null;
}

/**
 * Whether a query last scheduled at `lastScheduledAt` is due at the
 * anchor's latest slot: not yet scheduled at it, and scheduled long
 * enough before it. Last scheduled before the anchor's window opened, at
 * the twice-a-day cadence or another launch's, it waits a full 30 minutes
 * from then, as before, so the first slot of a window is skipped when
 * that read was less than 30 minutes before it; and the reads of a launch
 * are never more than those 30 minutes after the last schedule would
 * have given (`cadence.test.ts` simulates it). Inside the window it waits
 * `LIVE_SLOT_MIN_GAP_MS`.
 */
function dueAtLiveSlot(
  anchor: NearLaunch,
  lastScheduledAt: number,
  nowMs: number,
): boolean {
  const slot = liveSlotAtOrBefore(anchor.tZeroMs, nowMs);
  if (slot === null || lastScheduledAt >= slot - SLACK_MS) return false;
  const opens = anchor.tZeroMs - LIVE_WINDOW_BEFORE_T_ZERO_MS;
  return (
    slot - lastScheduledAt >=
    (lastScheduledAt < opens
      ? LIVE_QUERY_INTERVAL_MS - SLACK_MS
      : LIVE_SLOT_MIN_GAP_MS)
  );
}

/** What the planner knows of one query. */
export interface QueryCadence {
  /**
   * When the planner last scheduled it, or `null` if never, or if the gate
   * refused the job it scheduled then.
   */
  lastScheduledAt: number | null;
  /** When its newest recorded try was started, or `null` if none. */
  lastTriedAt: number | null;
  /** No request before this, as a `Retry-After` asked; `null` if none. */
  notBefore: number | null;
  /** What its newest recorded try gave, or `null` if none. */
  lastOutcome?: { kind: TryOutcomeKind } | null;
}

/**
 * The requests due now: inside a live window, each query at the live
 * slots of the launch that anchors them (`liveSlotAnchor`,
 * `dueAtLiveSlot`); otherwise once its interval (`queryIntervalMs`), hourly
 * or twice a day, has passed since it was last scheduled. None before its
 * not-before time, and only as many as the hourly limit leaves, upcoming
 * launches first. They are `REQUEST_SPACING_MS` apart. A query never
 * scheduled, or last scheduled in the future, which only a clock that
 * jumped back leaves, is due at once; so is one whose last answer was a
 * rate limit, unless the job scheduled for it has not tried its request yet
 * and is not older than `SCHEDULED_JOB_LIMIT_MS`, which holds back any
 * query, as waiting for its next slot, up to 12 hours, can let the
 * last good read age out. The third rate-limit answer in a row stops the
 * source (launchLibrary2Records.ts), so these retries are few.
 */
export function planLaunchLibrary2Fetches(input: {
  nowMs: number;
  queries: Readonly<Record<LaunchLibrary2Query, QueryCadence>>;
  requestTimes: readonly number[];
  /** The stored launches, at least those whose T-zero is in `liveWindowTZeroRange`. */
  launches: readonly NearLaunch[];
}): { query: LaunchLibrary2Query; atMs: number }[] {
  const { nowMs } = input;
  const anchor = liveSlotAnchor(input.launches, nowMs);
  const intervalMs = queryIntervalMs(input.launches, nowMs);
  const left = Math.max(
    0,
    MAX_REQUESTS_PER_HOUR - requestsInLastHour(input.requestTimes, nowMs),
  );
  const due = LAUNCH_LIBRARY_2_QUERIES.filter((query) => {
    const { lastScheduledAt, lastTriedAt, notBefore, lastOutcome } =
      input.queries[query];
    const until = effectiveNotBefore(
      notBefore,
      nowMs,
      LAUNCH_LIBRARY_2_MAX_RETRY_AFTER_SECONDS,
    );
    if (until !== null && nowMs < until) return false;
    if (lastScheduledAt === null || lastScheduledAt > nowMs) return true;
    const jobPending =
      (lastTriedAt ?? -Infinity) < lastScheduledAt &&
      nowMs - lastScheduledAt < SCHEDULED_JOB_LIMIT_MS;
    if (jobPending) return false;
    if (lastOutcome?.kind === "rateLimited") return true;
    return anchor !== null
      ? dueAtLiveSlot(anchor, lastScheduledAt, nowMs)
      : nowMs - lastScheduledAt >= intervalMs - SLACK_MS;
  });
  return due.slice(0, left).map((query, index) => ({
    query,
    atMs: nowMs + index * REQUEST_SPACING_MS,
  }));
}
