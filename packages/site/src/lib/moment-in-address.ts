/**
 * The moment in a mission page's address: a mission-clock time in the `t`
 * query parameter, so a shared address opens at that moment
 * (docs/spec/site.md, "Pages").
 *
 * Format, written as the mission clock reads, in whole seconds:
 *
 *     t=00:02:19        2 min 19 s after T-zero
 *     t=-00:10:00       10 min before T-zero
 *     t=14:04:12:05     14 days, 4 h 12 min 5 s after T-zero
 *
 * - Fields are separated by colons and read from the right as seconds,
 *   minutes, hours and days. Days appear only from one day on, so a mission
 *   of weeks needs no other format.
 * - A time before T-zero starts with "-". A time at or after T-zero has no
 *   sign, because "+" in a query means a space and would not survive being
 *   copied; a "+", or the space it turns into, is still accepted.
 * - Rounded down to a whole second, as the mission clock is shown (see
 *   missionClockParts), so the address names the second on screen.
 *
 * Reading is forgiving, for addresses edited by hand: fields need not be
 * two digits, fewer fields are allowed ("t=139" is 139 s, "t=2:19" is
 * 2 min 19 s), and the leftmost field may exceed its usual limit
 * ("t=90:00" is 90 min). Anything else, such as letters, too many fields or
 * "00:75:00", means no moment was given. Reading never throws.
 *
 * Read the address only in the browser: pages are prerendered, and a
 * prerendered page has no query.
 */
import { missionClockParts } from "#lib/mission-clock-parts.js";

/** The name of the query parameter that carries the moment. */
const MOMENT_PARAMETER = "t";

/** Seconds per unit of each field, from the right. */
const FIELD_SECONDS = [1, 60, 3600, 86_400] as const;
/** The largest value of each field, from the right, when a field sits to its left. */
const FIELD_LIMITS = [59, 59, 23] as const;

const MOMENT_PATTERN = /^([+-]?)(\d+(?::\d+){0,3})$/;

/** Writes a mission-clock time, in seconds, as an address value. */
export function encodeMoment(missionSeconds: number): string {
  const { beforeTZero, days, hours, minutes, seconds } =
    missionClockParts(missionSeconds);
  const sign = beforeTZero ? "-" : "";
  const dayField = days > 0 ? `${String(days)}:` : "";
  return `${sign}${dayField}${twoDigits(hours)}:${twoDigits(minutes)}:${twoDigits(seconds)}`;
}

/**
 * Reads an address value as a mission-clock time in seconds; undefined if
 * there is none or it is not a moment.
 */
export function decodeMoment(
  value: string | null | undefined,
): number | undefined {
  const match = MOMENT_PATTERN.exec(value?.trim() ?? "");
  if (match === null) {
    return undefined;
  }
  const [, sign = "", body = ""] = match;
  const fields = body.split(":").map(Number).reverse();
  let size = 0;
  for (const [index, field] of fields.entries()) {
    const limit = FIELD_LIMITS[index];
    const isLeftmost = index === fields.length - 1;
    if (!isLeftmost && limit !== undefined && field > limit) {
      return undefined;
    }
    size += field * (FIELD_SECONDS[index] ?? 0);
  }
  if (!Number.isSafeInteger(size)) {
    return undefined;
  }
  return sign === "-" && size !== 0 ? -size : size;
}

/**
 * The moment in an address, if it has one. Only the query is read, so this
 * takes a `URL` or SvelteKit's `page.url`, whose query is read-only.
 */
export function momentFromAddress(address: {
  readonly searchParams: Pick<URLSearchParams, "get">;
}): number | undefined {
  return decodeMoment(address.searchParams.get(MOMENT_PARAMETER));
}

/**
 * A copy of an address pointing to a moment, or to none if `missionSeconds`
 * is undefined. Other query parameters are kept. The moment is written
 * without percent-encoding, which URLSearchParams would apply to its colons,
 * so the address stays readable.
 */
export function addressWithMoment(
  address: URL,
  missionSeconds: number | undefined,
): URL {
  const result = new URL(address);
  const others = new URLSearchParams(result.search);
  others.delete(MOMENT_PARAMETER);
  const parts = [others.toString()];
  if (missionSeconds !== undefined) {
    parts.push(`${MOMENT_PARAMETER}=${encodeMoment(missionSeconds)}`);
  }
  result.search = parts.filter((part) => part !== "").join("&");
  return result;
}

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}
