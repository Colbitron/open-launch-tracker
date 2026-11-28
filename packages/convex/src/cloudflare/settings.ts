/**
 * The settings for writing published files to R2 and purging them from
 * Cloudflare's cache. With any required one missing or malformed nothing is
 * written, as nothing is fetched while a fetching setting is missing; the
 * reason names settings, never their values.
 */

/** The Cloudflare account's id, 32 hexadecimal digits, which names R2's endpoint. */
export const R2_ACCOUNT_ID = "R2_ACCOUNT_ID";
/** The bucket the published files go to. */
export const R2_BUCKET = "R2_BUCKET";
/** An R2 API token's Access Key ID. */
export const R2_ACCESS_KEY_ID = "R2_ACCESS_KEY_ID";
/** The same token's Secret Access Key. Secret. */
export const R2_SECRET_ACCESS_KEY = "R2_SECRET_ACCESS_KEY";
/** The id of the Cloudflare zone the bucket's custom domain is on. */
export const CLOUDFLARE_ZONE_ID = "CLOUDFLARE_ZONE_ID";
/** A Cloudflare API token with the Cache Purge permission. Secret. */
export const CLOUDFLARE_PURGE_TOKEN = "CLOUDFLARE_PURGE_TOKEN";
/** The origin viewers read the files from: the bucket's custom domain. */
export const PUBLISHED_FILES_ORIGIN = "PUBLISHED_FILES_ORIGIN";
/**
 * The origins of the sites whose pages read the files, comma-separated:
 * Cloudflare keeps a copy of a file for each `Origin` it is asked with,
 * so a purge must name each of them (README, "The purge").
 */
export const SITE_ORIGINS = "SITE_ORIGINS";
/** At most this many site origins, so that a purge stays a few requests. */
export const MAX_SITE_ORIGINS = 5;
/**
 * Optional, for tests: where R2's S3-compatible API is. Unset or empty means the
 * account's own endpoint; anything else but a loopback address is refused.
 */
export const R2_ENDPOINT = "R2_ENDPOINT";
/**
 * Optional, for tests: where Cloudflare's API is. Unset or empty means
 * `https://api.cloudflare.com`; anything else but a loopback address is
 * refused.
 */
export const CLOUDFLARE_API_BASE_URL = "CLOUDFLARE_API_BASE_URL";
export const CLOUDFLARE_API_ORIGIN = "https://api.cloudflare.com";

export interface CloudflareSettings {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  zoneId: string;
  purgeToken: string;
  /** Without a trailing slash. */
  publishedFilesOrigin: string;
  /**
   * The `Origin` each site's pages send when they read the files, at
   * least one, lowercased and without duplicates, in the order given.
   */
  siteOrigins: readonly string[];
  /** R2's S3-compatible endpoint, an origin. */
  r2Endpoint: string;
  /** Cloudflare's API, an origin. */
  apiOrigin: string;
}

export type CloudflareSettingsRead =
  | { enabled: true; settings: CloudflareSettings }
  | { enabled: false; reason: string };

const REQUIRED = [
  R2_ACCOUNT_ID,
  R2_BUCKET,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  CLOUDFLARE_ZONE_ID,
  CLOUDFLARE_PURGE_TOKEN,
  PUBLISHED_FILES_ORIGIN,
  SITE_ORIGINS,
] as const;

const CLOUDFLARE_ID = /^[0-9a-f]{32}$/;
// R2's bucket names: 3 to 63 lowercase letters, digits and hyphens,
// beginning and ending with a letter or digit.
const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const TOKEN = /^[\x21-\x7E]{1,200}$/;
const HTTPS_ORIGIN = /^https:\/\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const LOOPBACK_ORIGIN =
  /^https?:\/\/(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])(?::([1-9]\d{0,4}))?$/;

/** Whether `value` is an origin on this machine's loopback address, as a stand-in's is. */
export function isLoopbackOrigin(value: string): boolean {
  const port = LOOPBACK_ORIGIN.exec(value)?.[1];
  return (
    LOOPBACK_ORIGIN.test(value) && (port === undefined || Number(port) <= 65535)
  );
}

/** R2's S3-compatible endpoint for an account. */
export function r2EndpointOf(accountId: string): string {
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

export function readCloudflareSettings(
  env: Readonly<Record<string, string | undefined>>,
): CloudflareSettingsRead {
  const missing = REQUIRED.filter((name) => (env[name] ?? "") === "");
  if (missing.length > 0) {
    return {
      enabled: false,
      reason: `Publishing is off: ${listOf(missing)} ${missing.length === 1 ? "is" : "are"} not set, so nothing is written.${missing.includes(SITE_ORIGINS) ? ` ${SITE_ORIGINS} names the origins of the sites whose pages read the published files, such as https://staging.openlaunchtracker.org; without it a purge could not clear the copy Cloudflare keeps for each of them.` : ""}`,
    };
  }
  const off = (problem: string): CloudflareSettingsRead => ({
    enabled: false,
    reason: `Publishing is off: ${problem}, so nothing is written.`,
  });
  const value = (name: (typeof REQUIRED)[number]) => env[name] ?? "";
  const accountId = value(R2_ACCOUNT_ID);
  const zoneId = value(CLOUDFLARE_ZONE_ID);
  // Lowercased, so that the address a purge names is the one Cloudflare's
  // cache keys the file by.
  const origin = value(PUBLISHED_FILES_ORIGIN)
    .replace(/\/+$/, "")
    .toLowerCase();
  if (!CLOUDFLARE_ID.test(accountId)) {
    return off(`${R2_ACCOUNT_ID} is not 32 lowercase hexadecimal digits`);
  }
  if (!BUCKET.test(value(R2_BUCKET))) {
    return off(
      `${R2_BUCKET} is not 3 to 63 lowercase letters, digits and hyphens beginning and ending with a letter or digit`,
    );
  }
  for (const name of [
    R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY,
    CLOUDFLARE_PURGE_TOKEN,
  ] as const) {
    if (!TOKEN.test(value(name))) {
      return off(`${name} is not 1 to 200 printable characters without spaces`);
    }
  }
  if (!CLOUDFLARE_ID.test(zoneId)) {
    return off(`${CLOUDFLARE_ZONE_ID} is not 32 lowercase hexadecimal digits`);
  }
  if (!HTTPS_ORIGIN.test(origin)) {
    return off(
      `${PUBLISHED_FILES_ORIGIN} is not an https origin with no port or path, such as https://data.example.org`,
    );
  }
  const siteOrigins = siteOriginsOf(value(SITE_ORIGINS));
  if (siteOrigins === null) {
    return off(
      `${SITE_ORIGINS} is not a comma-separated list of 1 to ${String(MAX_SITE_ORIGINS)} https origins with no port or path, such as https://staging.openlaunchtracker.org`,
    );
  }
  const r2Endpoint = optional(env[R2_ENDPOINT], r2EndpointOf(accountId));
  if (r2Endpoint !== r2EndpointOf(accountId) && !isLoopbackOrigin(r2Endpoint)) {
    return off(
      `${R2_ENDPOINT} is neither the account's own endpoint nor a loopback address`,
    );
  }
  const apiOrigin = optional(
    env[CLOUDFLARE_API_BASE_URL],
    CLOUDFLARE_API_ORIGIN,
  );
  if (apiOrigin !== CLOUDFLARE_API_ORIGIN && !isLoopbackOrigin(apiOrigin)) {
    return off(
      `${CLOUDFLARE_API_BASE_URL} is neither ${CLOUDFLARE_API_ORIGIN} nor a loopback address`,
    );
  }
  return {
    enabled: true,
    settings: {
      accountId,
      bucket: value(R2_BUCKET),
      accessKeyId: value(R2_ACCESS_KEY_ID),
      secretAccessKey: value(R2_SECRET_ACCESS_KEY),
      zoneId,
      purgeToken: value(CLOUDFLARE_PURGE_TOKEN),
      publishedFilesOrigin: origin,
      siteOrigins,
      r2Endpoint,
      apiOrigin,
    },
  };
}

/**
 * The site origins in `value`, or null if any entry is not an https
 * origin with no port or path, or there are none or too many. Each is
 * lowercased, as a browser sends its `Origin`, so that the purge names
 * the copy Cloudflare keeps for it; spaces around a comma and a repeated
 * origin are let pass.
 */
function siteOriginsOf(value: string): string[] | null {
  const origins = value.split(",").map((entry) => entry.trim().toLowerCase());
  if (origins.some((origin) => !HTTPS_ORIGIN.test(origin))) return null;
  const distinct = [...new Set(origins)];
  return distinct.length <= MAX_SITE_ORIGINS ? distinct : null;
}

/** An optional origin without trailing slashes; unset or empty means `fallback`. */
function optional(value: string | undefined, fallback: string): string {
  return (value === undefined || value === "" ? fallback : value).replace(
    /\/+$/,
    "",
  );
}

function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}
