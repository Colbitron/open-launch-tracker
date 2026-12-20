/**
 * What the Horizons job asks NASA/JPL Horizons for, and the limits it
 * keeps. Every limit here is the project's: Horizons' API is public and
 * keyless, and the job asks it for one spacecraft, Roman (target -211), at
 * most once a day while its mission is Active (docs/spec/data-sources.md,
 * "JPL Horizons": "Refresh Roman's once a day while the mission is
 * Active.").
 *
 * Every request is a vector table of the form the flight model's reader
 * reads (`parseHorizonsVectors`): geocentric (`500@399`) geometric states
 * in the ICRF's own axes, in kilometers and kilometers per second, in UT,
 * with the target's header (`OBJ_DATA='YES'`), which states the revision
 * and where measurement ends. No identity field is ever sent: no
 * `EMAIL_ADDR`, nothing that names a person.
 *
 * The same run also keeps the Moon's positions over the mission ahead of
 * what it publishes (`moonTablePath`): one more request, only when the
 * Moon's table in use ends less than `MOON_PAST_PATH_MS` after the
 * mission's published path, as data/body-positions/<mission id>.json is
 * written, and only for what is missing from it, from shortly before its
 * end (`moonRequestSpan`): JPL asks clients to keep its answers and not
 * ask again for what they hold (docs/spec/data-sources.md, "JPL
 * Horizons").
 */

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Horizons' API, the one address asked. */
export const HORIZONS_ORIGIN = "https://ssd.jpl.nasa.gov";
export const HORIZONS_API_PATH = "/api/horizons.api";

/**
 * A mission whose followed payload's Tracked positions the job refreshes:
 * Roman only. The three tables are those
 * data/tracked-positions/roman.json was written from, as its `ephemeris.requests` name them:
 * every minute of the first day from Horizons' first state, every ten
 * minutes to 2026-09-02, and every hour from the first whole hour to
 * `HOURLY_AHEAD_MS` past the present.
 */
export interface RefreshedMission {
  missionId: string;
  targetId: string;
  /** Each table but the hourly one, as Horizons' START_TIME, STOP_TIME and STEP_SIZE, in UT. */
  denseTables: readonly {
    name: TableName;
    start: string;
    stop: string;
    step: string;
  }[];
  /** The hourly table's START_TIME; its STOP_TIME follows the present. */
  hourlyStart: string;
}

export type TableName = "minute" | "tenMinute" | "hourly";
/** What one request was for: the small first request, a table, or the Moon's table. */
export type RequestName = "probe" | TableName | "moon";

export const ROMAN: RefreshedMission = {
  missionId: "roman",
  targetId: "-211",
  denseTables: [
    {
      name: "minute",
      start: "2026-08-30 11:58",
      stop: "2026-08-31 11:58",
      step: "1 m",
    },
    {
      name: "tenMinute",
      start: "2026-08-30 11:58",
      stop: "2026-09-02 00:00",
      step: "10 m",
    },
  ],
  hourlyStart: "2026-08-30 12:00",
};

export const REFRESHED_MISSIONS: readonly RefreshedMission[] = [ROMAN];

/** The mission the job refreshes with this id, if any. */
export function refreshedMission(
  missionId: string,
): RefreshedMission | undefined {
  return REFRESHED_MISSIONS.find((mission) => mission.missionId === missionId);
}

/** How far past the present the hourly table runs: the preview's 60 days. */
export const HOURLY_AHEAD_MS = 60 * DAY;
/**
 * Even with the same header, the tables are fetched again once the
 * published path ends less than this far ahead of the present, so that a
 * mission viewed live never runs out of positions: about once a month, at
 * three requests more, while no new solution arrives.
 */
export const REFETCH_WHEN_ENDING_WITHIN_MS = 30 * DAY;

/** A UT instant as Horizons' START_TIME and STOP_TIME take it, to the minute. */
export function horizonsTime(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
}

/** The query of a vector table, in the order the data file's addresses give it. */
function vectorQuery(
  targetId: string,
  start: string,
  stop: string,
  step: string,
): string {
  const parameters: [string, string][] = [
    ["format", "text"],
    ["COMMAND", `'${targetId}'`],
    ["OBJ_DATA", "'YES'"],
    ["MAKE_EPHEM", "'YES'"],
    ["EPHEM_TYPE", "'VECTORS'"],
    ["CENTER", "'500@399'"],
    ["REF_PLANE", "'FRAME'"],
    ["REF_SYSTEM", "'ICRF'"],
    ["VEC_TABLE", "'2'"],
    ["TIME_TYPE", "'UT'"],
    ["OUT_UNITS", "'KM-S'"],
    ["START_TIME", `'${start}'`],
    ["STOP_TIME", `'${stop}'`],
    ["STEP_SIZE", `'${step}'`],
  ];
  // Every value encoded, its quotes as %27, as the data file's addresses
  // were sent (data/tracked-positions/roman.json gives them decoded).
  const encode = (value: string) =>
    encodeURIComponent(value).replace(/'/g, "%27");
  return `${HORIZONS_API_PATH}?${parameters.map(([key, value]) => `${key}=${encode(value)}`).join("&")}`;
}

/**
 * The small first request: one step of a minute from the present's minute,
 * two states, read only for its header, the revision and the statement of
 * the last tracking data.
 */
export function probePath(mission: RefreshedMission, nowMs: number): string {
  const start = Math.floor(nowMs / MINUTE) * MINUTE;
  return vectorQuery(
    mission.targetId,
    horizonsTime(start),
    horizonsTime(start + MINUTE),
    "1 m",
  );
}

/** The tables a changed solution is fetched as, in order, each with its path. */
export function tablePaths(
  mission: RefreshedMission,
  nowMs: number,
): { name: TableName; path: string }[] {
  const hourlyStop = Math.floor((nowMs + HOURLY_AHEAD_MS) / HOUR) * HOUR;
  return [
    ...mission.denseTables.map(({ name, start, stop, step }) => ({
      name,
      path: vectorQuery(mission.targetId, start, stop, step),
    })),
    {
      name: "hourly" as const,
      path: vectorQuery(
        mission.targetId,
        mission.hourlyStart,
        horizonsTime(hourlyStop),
        "1 h",
      ),
    },
  ];
}

/**
 * How far past the mission's published path the Moon's positions must run:
 * 14 days, half a sidereal month and a little more, so that the 3D view
 * can draw the Moon's orbit about any moment of the path, as the data
 * folder's file is made (packages/site/body-positions-file.ts).
 */
export const MOON_PAST_PATH_MS = 14 * DAY;
/**
 * How much further than that the Moon's table is asked for, so that it is
 * asked again about once a month, as the path's hourly table is, and not
 * each day the path grows.
 */
export const MOON_AHEAD_MARGIN_MS = 30 * DAY;
/** The Moon's table starts this long before T-zero, as the data folder's does. */
export const MOON_BEFORE_T_ZERO_MS = 14 * DAY;
/** Its step: six hours, from T-zero, as the data folder's. */
export const MOON_STEP_MS = 6 * HOUR;

/** A UT instant as Horizons' START_TIME and STOP_TIME take it, to the second. */
function horizonsSecond(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

/**
 * The span of the Moon's table that covers a mission's path to `untilMs`:
 * from 14 days before T-zero, on six-hour steps from T-zero, to the first
 * step at or after `untilMs` and `MOON_AHEAD_MARGIN_MS` more.
 */
export function moonSpan(
  tZeroMs: number,
  untilMs: number,
): { startMs: number; stopMs: number } {
  const startMs = tZeroMs - MOON_BEFORE_T_ZERO_MS;
  const steps = Math.ceil(
    (untilMs + MOON_AHEAD_MARGIN_MS - startMs) / MOON_STEP_MS,
  );
  return { startMs, stopMs: startMs + steps * MOON_STEP_MS };
}

/**
 * How many of the table's steps a request for its missing part reaches
 * back into the states held: two, so three states are fetched again and
 * checked against them, which says the ephemeris has not changed.
 */
export const MOON_OVERLAP_STEPS = 2;

/**
 * What to ask for of the Moon's table that covers `span` (`moonSpan`),
 * given the instants of the states in use: only the missing part, from
 * `MOON_OVERLAP_STEPS` before their end, where they are every step from the
 * span's start with none missing and end short of it; otherwise, as after
 * a change of T-zero or with a state missing, the whole span. `extends`
 * says which.
 */
export function moonRequestSpan(
  span: { startMs: number; stopMs: number },
  inUseMs: readonly number[],
): { startMs: number; stopMs: number; extends: boolean } {
  const endMs = inUseMs.at(-1);
  const onGrid =
    endMs !== undefined &&
    endMs > span.startMs &&
    endMs < span.stopMs &&
    inUseMs.every(
      (instantMs, index) => instantMs === span.startMs + index * MOON_STEP_MS,
    );
  if (!onGrid) return { ...span, extends: false };
  return {
    startMs: Math.max(span.startMs, endMs - MOON_OVERLAP_STEPS * MOON_STEP_MS),
    stopMs: span.stopMs,
    extends: true,
  };
}

/**
 * The Moon's table, of the form data/body-positions/<mission id>.json's
 * `ephemeris.source` gives: the Moon (301) from Earth's center, geometric
 * states in the ICRF, six hours apart, in UT, as CSV, without its header's
 * body data.
 */
export function moonTablePath(span: {
  startMs: number;
  stopMs: number;
}): string {
  const parameters: [string, string][] = [
    ["format", "text"],
    ["COMMAND", "'301'"],
    ["EPHEM_TYPE", "'VECTORS'"],
    ["CENTER", "'500@399'"],
    ["START_TIME", `'${horizonsSecond(span.startMs)}'`],
    ["STOP_TIME", `'${horizonsSecond(span.stopMs)}'`],
    ["STEP_SIZE", "'6 h'"],
    ["REF_SYSTEM", "'ICRF'"],
    ["REF_PLANE", "'FRAME'"],
    ["OUT_UNITS", "'KM-S'"],
    ["VEC_TABLE", "'2'"],
    ["VEC_CORR", "'NONE'"],
    ["CSV_FORMAT", "'YES'"],
    ["OBJ_DATA", "'NO'"],
    ["TIME_TYPE", "'UT'"],
  ];
  const encode = (value: string) =>
    encodeURIComponent(value).replace(/'/g, "%27");
  return `${HORIZONS_API_PATH}?${parameters.map(([key, value]) => `${key}=${encode(value)}`).join("&")}`;
}

/** The headers sent besides the User-Agent: Horizons' text, compressed where it can. */
export const ACCEPT = "text/plain";
export const ACCEPT_ENCODING = "gzip";

/** At most this many requests in one run: the first, the three tables and the Moon's. */
export const MAX_REQUESTS_PER_RUN = 5;
/** At most this many from the deployment in any hour, so that runs started over and over cannot become many requests. */
export const MAX_REQUESTS_PER_HOUR = 6;
export const REQUEST_COUNT_WINDOW_MS = HOUR;
/** At least this long between two requests, so that no two are ever in flight together. */
export const MIN_REQUEST_INTERVAL_MS = 10 * SECOND;
/**
 * A run holds the job for at most this long, so that two runs started
 * together never interleave their requests; a run that died is taken over
 * when it runs out. Longer than five requests at their time limit and the
 * waits between them.
 */
export const RUN_LEASE_MS = 9 * MINUTE;
/** One request must finish within this; the hourly table takes about 16 s. */
export const REQUEST_TIMEOUT_MS = 90 * SECOND;
/**
 * A body larger than this is not read. The hourly table to 2027-01-17 was
 * 975,332 bytes, growing by about 7 KB a day of the mission.
 */
export const MAX_ANSWER_BYTES = 8 * 1024 * 1024;

/** How a request is named for the maintainer, in alerts and results. */
export function requestName(
  mission: RefreshedMission,
  name: RequestName,
): string {
  if (name === "moon") {
    return `Horizons' table of the Moon (301) over ${mission.missionId}`;
  }
  const what =
    name === "probe"
      ? "first request"
      : name === "minute"
        ? "one-minute table"
        : name === "tenMinute"
          ? "ten-minute table"
          : "hourly table";
  return `Horizons' ${what} of target ${mission.targetId} (${mission.missionId})`;
}
