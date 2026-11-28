/**
 * What the Horizons job asks NASA/JPL Horizons for, and the limits it keeps
 * (README.md, "The Horizons job"). Every limit here is the project's:
 * Horizons' API is public and keyless, and the job asks it for one
 * spacecraft, Roman (target -211), at most once a day while its mission is
 * Active (docs/spec/data-sources.md, "JPL Horizons": "Refresh Roman's once
 * a day while the mission is Active.").
 *
 * Every request is a vector table of the form the flight model's reader
 * reads (`parseHorizonsVectors`): geocentric (`500@399`) geometric states
 * in the ICRF's own axes, in kilometers and kilometers per second, in UT,
 * with the target's header (`OBJ_DATA='YES'`), which states the revision
 * and where measurement ends. No identity field is ever sent: no
 * `EMAIL_ADDR`, nothing that names a person.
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
 * Roman only. The three tables are those the change of 2026-11-18 that
 * followed Roman merged into
 * data/tracked-positions/roman.json, as its `ephemeris.requests` name them:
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
/** What one request was for: the small first request, or a table. */
export type RequestName = "probe" | TableName;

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

/** The headers sent besides the User-Agent: Horizons' text, compressed where it can. */
export const ACCEPT = "text/plain";
export const ACCEPT_ENCODING = "gzip";

/** At most this many requests in one run: the first and the three tables. */
export const MAX_REQUESTS_PER_RUN = 4;
/** At most this many from the deployment in any hour, so that runs started over and over cannot become many requests. */
export const MAX_REQUESTS_PER_HOUR = 6;
export const REQUEST_COUNT_WINDOW_MS = HOUR;
/** At least this long between two requests, so that no two are ever in flight together. */
export const MIN_REQUEST_INTERVAL_MS = 10 * SECOND;
/**
 * A run holds the job for at most this long, so that two runs started
 * together never interleave their requests; a run that died is taken over
 * when it runs out. Longer than four requests at their time limit and the
 * waits between them.
 */
export const RUN_LEASE_MS = 9 * MINUTE;
/** One request must finish within this; the hourly table took about 16 s on 2026-11-18. */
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
