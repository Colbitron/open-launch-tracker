/**
 * The deployment settings that let the SpaceX jobs make a request. Fetching
 * is off unless the maintainer switches it on, so a fresh deployment, including
 * anyone's local one, makes no request. The User-Agent is built by the
 * code, not set (src/user-agent.ts).
 */
import type { FetchSettings } from "../source-state";
import { projectUserAgent } from "../user-agent";
import type { SpaceXFile } from "./spacex-file";

/** Must be exactly "on" for any SpaceX file to be fetched. */
export const SPACEX_FETCHING = "SPACEX_FETCHING";
/**
 * Where SpaceX's files are fetched from, as an origin with no path, such as
 * `https://content.spacex.com`. Every file's path is added to it. There is
 * no default, so a deployment can only reach SpaceX once the maintainer names it.
 */
export const SPACEX_BASE_URL = "SPACEX_BASE_URL";

/**
 * Optional: the files the planner schedules, comma-separated, such as
 * `countdown,missionList`. Unset means all four. A read run by hand is not
 * limited by it.
 */
export const SPACEX_SCHEDULED_FILES = "SPACEX_SCHEDULED_FILES";
const ALL_FILES: readonly SpaceXFile[] = [
  "missionList",
  "missionDetail",
  "countdown",
  "vehicleTracker",
];

/**
 * The files the planner may schedule. A value that names anything else, or
 * is blank, is refused, and the planner then schedules nothing, saying why:
 * a mistyped blank must not re-open every file.
 */
export function readScheduledFiles(
  env: Readonly<Record<string, string | undefined>>,
):
  { ok: true; files: ReadonlySet<SpaceXFile> } | { ok: false; reason: string } {
  const value = env[SPACEX_SCHEDULED_FILES];
  if (value === undefined) return { ok: true, files: new Set(ALL_FILES) };
  const names = value.split(",").map((name) => name.trim());
  const files = ALL_FILES.filter((file) => names.includes(file));
  if (value.trim() === "" || files.length !== names.length) {
    return {
      ok: false,
      reason: `${SPACEX_SCHEDULED_FILES} must list some of ${ALL_FILES.join(", ")}, separated by commas, so nothing is scheduled.`,
    };
  }
  return { ok: true, files: new Set(files) };
}

// An origin: scheme, host and an optional port, with no path.
const ORIGIN = /^(https?):\/\/([A-Za-z0-9.-]+|\[::1\])(?::(\d{1,5}))?$/;
const LOOPBACK = /^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])$/;

/**
 * Whether `value` is an origin a job may fetch from: https, or http only for
 * a loopback host (a local stand-in), with a port from 1 to 65535 if given.
 */
export function isAllowedOrigin(value: string): boolean {
  const match = ORIGIN.exec(value);
  if (!match) return false;
  const [, scheme, host = "", port] = match;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
    return false;
  }
  return scheme === "https" || LOOPBACK.test(host);
}

/** Reads the settings from the deployment's environment variables. */
export function readSpaceXFetchSettings(
  env: Readonly<Record<string, string | undefined>>,
): FetchSettings {
  if (env[SPACEX_FETCHING] !== "on") {
    return {
      enabled: false,
      reason: `SpaceX fetching is off: the environment variable ${SPACEX_FETCHING} is not "on".`,
    };
  }
  const baseUrl = env[SPACEX_BASE_URL]?.replace(/\/+$/, "");
  if (baseUrl === undefined || !isAllowedOrigin(baseUrl)) {
    return {
      enabled: false,
      reason: `SpaceX fetching is on but ${SPACEX_BASE_URL} is not an https origin with no path, such as https://content.spacex.com (http only for a loopback address), so nothing is fetched.`,
    };
  }
  // Built by the code (src/user-agent.ts), with the project's address only
  // when PROJECT_URL gives a well-formed one.
  const userAgent = projectUserAgent(env);
  if (!userAgent.ok) {
    return {
      enabled: false,
      reason: `SpaceX fetching is on but ${userAgent.reason} Nothing is fetched.`,
    };
  }
  return { enabled: true, baseUrl, userAgent: userAgent.userAgent };
}

/**
 * One line on fetching for the maintainer, shown by `alerts:undelivered`:
 * whether it is on, and if not, or if the planner can schedule nothing,
 * which setting says why.
 */
export function fetchingLine(
  env: Readonly<Record<string, string | undefined>>,
): string {
  const settings = readSpaceXFetchSettings(env);
  if (!settings.enabled) return settings.reason;
  const scheduled = readScheduledFiles(env);
  if (!scheduled.ok) return `SpaceX fetching is on but ${scheduled.reason}`;
  return `SpaceX fetching is on; the planner schedules ${[...scheduled.files].join(", ")}.`;
}
