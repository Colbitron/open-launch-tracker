/**
 * Times written as text in ISO 8601's extended form, such as Launch Library
 * 2's `2026-11-13T22:47:36Z` and CelesTrak's `EPOCH`, which has no zone
 * designator and is in UTC by the definition of its format.
 *
 * Each field is checked against the calendar rather than left to
 * `Date.parse`, which turns 30 February into 2 March. A second of 60 is
 * refused: none of these sources writes leap seconds, and a UTC instant in
 * milliseconds since the Unix epoch cannot hold one.
 */
import { REJECTED, type Rule } from "./read-result";

const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z?)$/;

/** From the first launch, Sputnik 1 in 1957, to the end of the century. */
const FIRST_YEAR = 1957;
const LAST_YEAR = 2099;

/**
 * `text` as a UTC instant in milliseconds since the Unix epoch, keeping any
 * fraction of a millisecond, or `undefined` if it is not a valid time
 * written `YYYY-MM-DDTHH:MM:SS`, with up to six decimal places of a second,
 * between 1957 and 2099. `zone` says whether the text must end with "Z" or
 * must have no zone designator.
 */
export function utcMsFromIsoText(
  text: string,
  zone: "Z" | "none",
): number | undefined {
  const match = ISO_TIME.exec(text);
  if (!match) return undefined;
  const [, year, month, day, hour, minute, second, fraction = "", z] = match;
  if ((z === "Z") !== (zone === "Z")) return undefined;
  const fields = [year, month, day, hour, minute, second].map(Number);
  const [y = 0, mo = 0, d = 0, h = 0, mi = 0, s = 0] = fields;
  if (y < FIRST_YEAR || y > LAST_YEAR) return undefined;
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 59) return undefined;
  // Day 0 of the next month is the last day of this one.
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d < 1 || d > daysInMonth) return undefined;
  const fractionMs = fraction === "" ? 0 : Number(`0.${fraction}`) * 1000;
  return Date.UTC(y, mo - 1, d, h, mi, s) + fractionMs;
}

/** A rule for a time written as `utcMsFromIsoText` reads it. */
export function utcTime(zone: "Z" | "none"): Rule<number> {
  const example =
    zone === "Z" ? "2026-11-13T22:47:36Z" : "2026-11-13T22:47:36.123456";
  return {
    expected: `a UTC time written like ${example}, between ${String(FIRST_YEAR)} and ${String(LAST_YEAR)}`,
    accept: (value) => {
      if (typeof value !== "string") return REJECTED;
      return utcMsFromIsoText(value, zone) ?? REJECTED;
    },
    fallback: 0,
  };
}
