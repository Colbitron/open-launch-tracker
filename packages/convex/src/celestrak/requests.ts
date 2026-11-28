/**
 * What the CelesTrak job asks for, and the limits it keeps. Each limit
 * says which rule of CelesTrak's it keeps: its usage policy,
 * https://celestrak.org/usage-policy.php (updated 2026-11-16), and its GP
 * documentation, https://celestrak.org/NORAD/documentation/gp-data-formats.php
 * (updated 2026-06-23), both read on 2026-11-17. The package README
 * ("The CelesTrak job") quotes them. A limit marked "the project's" is
 * stricter than anything CelesTrak states.
 */
import { LAUNCH_DESIGNATOR } from "../launch-library-2/launches";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Whether `value` is a launch designator CelesTrak can be asked by: `yyyy-nnn`, as its GP documentation gives `INTDES`. */
export function isLaunchDesignator(value: unknown): value is string {
  return typeof value === "string" && LAUNCH_DESIGNATOR.test(value);
}

/**
 * Which of CelesTrak's GP queries gave a launch's element sets: `first`,
 * `gp-first.php`, each object's first element set, or `latest`, `gp.php`,
 * each object's latest. The GP documentation: "There are also queries to
 * show the first or last GP data available." The job asks `first`, so that
 * the sets are near insertion, before satellites raise their orbits. A
 * stored value with no query was asked with `gp.php`, before 2026-11-18,
 * and reads as `latest` (`queryOrLatest`).
 */
export type GpQuery = "first" | "latest";

/** The query a stored value was asked with: `latest` when it records none, as before 2026-11-18. */
export function queryOrLatest(query: GpQuery | undefined): GpQuery {
  return query ?? "latest";
}

/** The query the job asks. */
export const GP_QUERY: GpQuery = "first";

const QUERY_FILE: Record<GpQuery, string> = {
  first: "gp-first.php",
  latest: "gp.php",
};

/**
 * The GP query for every object of one launch, in CSV, the form the GP
 * documentation gives: `gp.php?{QUERY}=VALUE[&FORMAT=VALUE]`, `{QUERY}`
 * uppercase, `INTDES` "International Designator (yyyy-nnn). Allows return
 * of data for all objects associated with a particular launch.", asked of
 * `gp-first.php`, as its example `gp-first.php?INTDES=2024-149&FORMAT=JSON-PRETTY`
 * is, for each object's first element set. The usage policy asks for CSV:
 * "FORMAT=json is ~3 times the size of FORMAT=csv—please use FORMAT=csv."
 * A designator of another form is a programming error, refused rather
 * than sent.
 */
export function gpQueryPath(
  designator: string,
  query: GpQuery = GP_QUERY,
): string {
  if (!isLaunchDesignator(designator)) {
    throw new Error(
      "A CelesTrak query needs a launch designator of the form yyyy-nnn.",
    );
  }
  return `/NORAD/elements/${QUERY_FILE[query]}?INTDES=${designator}&FORMAT=CSV`;
}

/** The address of the GP query for a launch. */
export function gpQueryAddress(
  baseUrl: string,
  designator: string,
  query: GpQuery = GP_QUERY,
): string {
  return `${baseUrl}${gpQueryPath(designator, query)}`;
}

/** How a launch's query is named for the maintainer, in alerts and results. */
export function queryName(designator: string): string {
  return `CelesTrak's GP data for launch ${designator}`;
}

/**
 * The headers sent with every request besides the User-Agent. The usage
 * policy: "We support web compression (gzip & brotli). Please request
 * compressed data whenever possible." gzip only: Convex's runtime decoded
 * a gzip answer on the local backend, but not a brotli one, which would
 * spend the launch's one request and leave it unreadable.
 */
export const ACCEPT = "text/csv, text/plain;q=0.9";
export const ACCEPT_ENCODING = "gzip";

/**
 * At most one request per run (the project's): a run, scheduled twice a
 * day or by hand, asks about one launch, and nothing it does can become a
 * loop.
 */
export const MAX_REQUESTS_PER_RUN = 1;
/**
 * At most this many requests from the deployment in any hour (the
 * project's, as for Launch Library 2). CelesTrak states no rate for small
 * queries; this bounds a mistake, such as runs started over and over.
 */
export const MAX_REQUESTS_PER_HOUR = 6;
export const REQUEST_COUNT_WINDOW_MS = HOUR;
/**
 * At least this long between any two requests from the deployment (the
 * project's), so that no two are ever in flight together: CelesTrak states
 * no limit on parallel requests, and the job never makes any.
 */
export const MIN_REQUEST_INTERVAL_MS = MINUTE;
/**
 * One launch's query is never repeated within this: "only download data
 * once per update. For GP data, updates are once every 2 hours." Ten
 * minutes more, so a request just after ours cannot fall in the same
 * update.
 */
export const MIN_REPEAT_INTERVAL_MS = 2 * HOUR + 10 * MINUTE;
/**
 * A launch's query is tried at most this many times without an answer (a
 * network failure, or a status that stopped the source and was cleared),
 * then given up. A launch whose query answered, with data or with "no
 * data", is never asked again.
 */
export const MAX_TRIES_PER_LAUNCH = 3;
/**
 * The window of launches asked about, by T-zero. Not before 72 hours after
 * T-zero: official element sets appear 10 to 65 hours after liftoff
 * (docs/spec/data-sources.md), and asking before they exist gets the 404
 * that stops the source. Not after 30 days (the project's), which bounds
 * the launches asked about when the job is first switched on; a launch
 * the maintainer has had asked again (`celestrakRecords:askAgain`) is asked
 * however long ago its T-zero was, never sooner than 72 hours after it.
 */
export const FIRST_ASK_AFTER_T_ZERO_MS = 72 * HOUR;
export const LAST_ASK_AFTER_T_ZERO_MS = 30 * DAY;
/** At most this many stored launches are looked at to find the next to ask about. */
export const MAX_LAUNCHES_CONSIDERED = 200;
/**
 * HTTP errors in the last 2 hours past which no request is made (the
 * project's): the GP documentation says "we now set a limit on HTTP errors
 * (301, 403, or 404) of 50 in a 2-hour period, at which point the IP
 * address is sent to the firewall". Each error stops the source until the
 * maintainer clears it, so reaching this takes several clears; it is a tenth of
 * CelesTrak's limit because other callers may share the deployment's
 * address, and nothing here can count theirs.
 */
export const MAX_ERRORS_PER_TWO_HOURS = 5;
export const ERROR_COUNT_WINDOW_MS = 2 * HOUR;

/** The whole request must finish within this. */
export const REQUEST_TIMEOUT_MS = 30_000;
/**
 * A body larger than this is not read. A launch's GP answer is about 160
 * bytes an object: 4,595 bytes for 29 objects on 2026-11-17.
 */
export const MAX_ANSWER_BYTES = 1024 * 1024;
/**
 * At most this many element sets are stored from one answer, so storing
 * stays within one mutation's limits; a larger answer is kept raw and
 * reported. The largest rideshare launches carry some hundreds of objects.
 */
export const MAX_ELEMENT_SETS_PER_ANSWER = 2000;
