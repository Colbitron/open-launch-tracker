/**
 * The deployment settings that let the CelesTrak job make a request.
 * Fetching is off unless the maintainer switches it on, as for SpaceX and
 * Launch Library 2, so a fresh deployment, including anyone's local one,
 * makes no request. The User-Agent is built by the code (src/user-agent.ts).
 */
import type { FetchSettings } from "../source-state";
import { isAllowedOrigin } from "../spacex/fetch-settings";
import { projectUserAgent } from "../user-agent";
import { MAX_REQUESTS_PER_HOUR, MAX_REQUESTS_PER_RUN } from "./requests";

/** Must be exactly "on" for CelesTrak to be fetched. */
export const CELESTRAK_FETCHING = "CELESTRAK_FETCHING";
/**
 * Optional, for tests: where CelesTrak is fetched from. Unset means
 * `https://celestrak.org`. Any other address on the open Internet is
 * refused, because the usage policy says another domain is answered with a
 * redirect, an error to stop on: "HTTP 301 means the URL is being
 * redirected because it is either going to the wrong domain (i.e.,
 * something other than https://celestrak.org) or using legacy queries".
 * Only a loopback address, for a stand-in, may replace it.
 */
export const CELESTRAK_BASE_URL = "CELESTRAK_BASE_URL";
/** CelesTrak's one domain. */
export const CELESTRAK_ORIGIN = "https://celestrak.org";

const LOOPBACK_ORIGIN =
  /^https?:\/\/(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|\[::1\])(?::\d{1,5})?$/;

/** Reads the settings from the deployment's environment variables. */
export function readCelesTrakFetchSettings(
  env: Readonly<Record<string, string | undefined>>,
): FetchSettings {
  if (env[CELESTRAK_FETCHING] !== "on") {
    return {
      enabled: false,
      reason: `CelesTrak fetching is off: the environment variable ${CELESTRAK_FETCHING} is not "on".`,
    };
  }
  const set = env[CELESTRAK_BASE_URL];
  const baseUrl =
    set === undefined || set === ""
      ? CELESTRAK_ORIGIN
      : set.replace(/\/+$/, "");
  if (
    baseUrl !== CELESTRAK_ORIGIN &&
    !(LOOPBACK_ORIGIN.test(baseUrl) && isAllowedOrigin(baseUrl))
  ) {
    return {
      enabled: false,
      reason: `CelesTrak fetching is on but ${CELESTRAK_BASE_URL} is neither ${CELESTRAK_ORIGIN} nor a loopback address for a stand-in, so nothing is fetched. Remove it to fetch from CelesTrak.`,
    };
  }
  const userAgent = projectUserAgent(env);
  if (!userAgent.ok) {
    return {
      enabled: false,
      reason: `CelesTrak fetching is on but ${userAgent.reason} Nothing is fetched.`,
    };
  }
  return { enabled: true, baseUrl, userAgent: userAgent.userAgent };
}

/** One line on CelesTrak fetching for the maintainer, shown by `alerts:undelivered`. */
export function celesTrakFetchingLine(
  env: Readonly<Record<string, string | undefined>>,
): string {
  const settings = readCelesTrakFetchSettings(env);
  if (!settings.enabled) return settings.reason;
  return `CelesTrak fetching is on, from ${settings.baseUrl}: a cron job runs celestrak:fetchOrbitData at 09:17 and 21:17 UTC; each run, scheduled or by hand, makes at most ${String(MAX_REQUESTS_PER_RUN)} request, and no more than ${String(MAX_REQUESTS_PER_HOUR)} are made in any hour.`;
}
