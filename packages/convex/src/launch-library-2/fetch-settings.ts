/**
 * The deployment settings that let the Launch Library 2 job make a
 * request. Fetching is off unless the maintainer switches it on, as for SpaceX
 * (src/spacex/fetch-settings.ts), so a fresh deployment, including anyone's
 * local one, makes no request. The User-Agent is built by the code
 * (src/user-agent.ts).
 */
import type { FetchSettings } from "../source-state";
import { isAllowedOrigin } from "../spacex/fetch-settings";
import { projectUserAgent } from "../user-agent";
import {
  LIVE_QUERY_INTERVAL_MS,
  MAX_REQUESTS_PER_HOUR,
  QUERY_INTERVAL_MS,
} from "./cadence";

/** Must be exactly "on" for Launch Library 2 to be fetched. */
export const LAUNCH_LIBRARY_2_FETCHING = "LAUNCH_LIBRARY_2_FETCHING";
/**
 * Optional: where Launch Library 2 is fetched from, as an origin with no
 * path. Unset means the main service; a deployment can be pointed at the
 * development mirror, `https://lldev.thespacedevs.com`, which The Space
 * Devs say has "no rate limits and a limited, stale data set" and "should
 * be used during development and testing, but never in production".
 */
export const LAUNCH_LIBRARY_2_BASE_URL = "LAUNCH_LIBRARY_2_BASE_URL";
/** The main service, used when `LAUNCH_LIBRARY_2_BASE_URL` is unset. */
export const MAIN_SERVICE = "https://ll.thespacedevs.com";

/** Reads the settings from the deployment's environment variables. */
export function readLaunchLibrary2FetchSettings(
  env: Readonly<Record<string, string | undefined>>,
): FetchSettings {
  if (env[LAUNCH_LIBRARY_2_FETCHING] !== "on") {
    return {
      enabled: false,
      reason: `Launch Library 2 fetching is off: the environment variable ${LAUNCH_LIBRARY_2_FETCHING} is not "on".`,
    };
  }
  const set = env[LAUNCH_LIBRARY_2_BASE_URL];
  const baseUrl =
    set === undefined || set === "" ? MAIN_SERVICE : set.replace(/\/+$/, "");
  if (!isAllowedOrigin(baseUrl)) {
    return {
      enabled: false,
      reason: `Launch Library 2 fetching is on but ${LAUNCH_LIBRARY_2_BASE_URL} is not an https origin with no path, such as ${MAIN_SERVICE} (http only for a loopback address), so nothing is fetched. Remove it to fetch from the main service.`,
    };
  }
  const userAgent = projectUserAgent(env);
  if (!userAgent.ok) {
    return {
      enabled: false,
      reason: `Launch Library 2 fetching is on but ${userAgent.reason} Nothing is fetched.`,
    };
  }
  return { enabled: true, baseUrl, userAgent: userAgent.userAgent };
}

/** One line on Launch Library 2 fetching for the maintainer, shown by `alerts:undelivered`. */
export function launchLibrary2FetchingLine(
  env: Readonly<Record<string, string | undefined>>,
): string {
  const settings = readLaunchLibrary2FetchSettings(env);
  if (!settings.enabled) return settings.reason;
  return `Launch Library 2 fetching is on, from ${settings.baseUrl}: the planner asks for upcoming and previous SpaceX launches every ${String(QUERY_INTERVAL_MS / 3_600_000)} hours each between missions and every ${String(LIVE_QUERY_INTERVAL_MS / 60_000)} minutes each inside a live window, and no more than ${String(MAX_REQUESTS_PER_HOUR)} requests are made in any hour.`;
}
