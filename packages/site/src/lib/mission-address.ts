/**
 * The mission in a mission page's address: the mission's identity in the
 * `id` query parameter of the one mission page, such as
 *
 *     /mission/?id=starship-flight-15
 *     /mission/?id=starship-flight-15&t=00:02:19
 *
 * The site is static files and missions appear without it being rebuilt,
 * so there is no file for each mission. One prerendered page serves them
 * all, and a query is the one part of an address that every static host
 * hands to that page untouched: nothing has to be configured for a shared
 * link to open (the README's "The mission page's address" gives the
 * choices weighed). The moment on the mission clock stays in `t`, beside
 * it (moment-in-address.ts), and each is read and written without
 * disturbing the other.
 *
 * Read the address only in the browser: pages are prerendered, and a
 * prerendered page has no query.
 */

/** The name of the query parameter that carries the mission's identity. */
const MISSION_PARAMETER = "id";

/** The longest mission id the published files hold, in UTF-16 code units. */
const MAX_MISSION_ID_LENGTH = 200;

/**
 * A mission id as the mission file defines it: lowercase letters and
 * digits in runs joined by single hyphens. Nothing in one needs escaping
 * in an address or can leave a folder of the published area.
 */
const MISSION_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Whether text is a mission id, such as `starship-flight-15`. */
export function isMissionId(text: string): boolean {
  return text.length <= MAX_MISSION_ID_LENGTH && MISSION_ID.test(text);
}

/**
 * The mission an address names; undefined if it names none, names
 * something that is not a mission id, or names more than one, even the same
 * one twice: an address that gives `id` more than once is malformed, and
 * opening the first would hide that. Only the query is read, so this takes
 * a `URL` or SvelteKit's `page.url`. Reading never throws.
 */
export function missionIdFromAddress(address: {
  readonly searchParams: Pick<URLSearchParams, "getAll">;
}): string | undefined {
  const values = address.searchParams.getAll(MISSION_PARAMETER);
  const [value] = values;
  return values.length === 1 && value !== undefined && isMissionId(value)
    ? value
    : undefined;
}

/**
 * The query that names a mission, to put after the mission page's path:
 * `?id=starship-flight-15`.
 *
 * @throws {RangeError} if `missionId` is not a mission id. Ids come from
 *   the published files' readers, which accept nothing else, so such a
 *   value is a bug.
 */
export function missionQuery(missionId: string): `?id=${string}` {
  if (!isMissionId(missionId)) {
    throw new RangeError("A mission's address needs a mission id.");
  }
  return `?${MISSION_PARAMETER}=${missionId}`;
}
