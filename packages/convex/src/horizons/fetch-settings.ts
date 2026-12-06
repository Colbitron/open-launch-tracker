/**
 * The deployment settings that let the Horizons job make a request.
 * Fetching is off unless the maintainer switches it on, as for every other
 * source, so a fresh deployment, including anyone's local one, makes no
 * request.
 */
import type { FetchSettings } from "../source-state";
import { isAllowedOrigin } from "../spacex/fetch-settings";
import {
  PRODUCT,
  projectUserAgent,
  PUBLIC_REPOSITORY_URL,
} from "../user-agent";
import {
  HORIZONS_ORIGIN,
  MAX_REQUESTS_PER_HOUR,
  MAX_REQUESTS_PER_RUN,
} from "./requests";

/** Must be exactly "on" for Horizons to be fetched. */
export const HORIZONS_FETCHING = "HORIZONS_FETCHING";
/**
 * Optional, for tests: where Horizons is fetched from. Unset means
 * `https://ssd.jpl.nasa.gov`; only a loopback address, for a stand-in, may
 * replace it.
 */
export const HORIZONS_BASE_URL = "HORIZONS_BASE_URL";

const LOOPBACK_ORIGIN =
  /^https?:\/\/(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|\[::1\])(?::\d{1,5})?$/;

/** Reads the settings from the deployment's environment variables. */
export function readHorizonsFetchSettings(
  env: Readonly<Record<string, string | undefined>>,
): FetchSettings {
  if (env[HORIZONS_FETCHING] !== "on") {
    return {
      enabled: false,
      reason: `Horizons fetching is off: the environment variable ${HORIZONS_FETCHING} is not "on".`,
    };
  }
  const set = env[HORIZONS_BASE_URL];
  const baseUrl =
    set === undefined || set === "" ? HORIZONS_ORIGIN : set.replace(/\/+$/, "");
  if (
    baseUrl !== HORIZONS_ORIGIN &&
    !(LOOPBACK_ORIGIN.test(baseUrl) && isAllowedOrigin(baseUrl))
  ) {
    return {
      enabled: false,
      reason: `Horizons fetching is on but ${HORIZONS_BASE_URL} is neither ${HORIZONS_ORIGIN} nor a loopback address for a stand-in, so nothing is fetched. Remove it to fetch from Horizons.`,
    };
  }
  const userAgent = projectUserAgent(env);
  if (!userAgent.ok) {
    return {
      enabled: false,
      reason: `Horizons fetching is on but ${userAgent.reason} Nothing is fetched.`,
    };
  }
  // JPL's API asks automated clients for a contact (https://ssd-api.jpl.nasa.gov/),
  // so with no address configured the public repository is sent.
  return {
    enabled: true,
    baseUrl,
    userAgent:
      userAgent.userAgent === PRODUCT
        ? `${PRODUCT} (+${PUBLIC_REPOSITORY_URL})`
        : userAgent.userAgent,
  };
}

/** One line on Horizons fetching for the maintainer, shown by `alerts:undelivered`. */
export function horizonsFetchingLine(
  env: Readonly<Record<string, string | undefined>>,
): string {
  const settings = readHorizonsFetchSettings(env);
  if (!settings.enabled) return settings.reason;
  return `Horizons fetching is on, from ${settings.baseUrl}: a cron job runs horizons:refreshTrackedPositions at 07:23 UTC each day; each run, scheduled or by hand, makes at most ${String(MAX_REQUESTS_PER_RUN)} requests, and no more than ${String(MAX_REQUESTS_PER_HOUR)} are made in any hour.`;
}
