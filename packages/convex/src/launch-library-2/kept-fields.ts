/**
 * What is kept of a Launch Library 2 answer: only the fields the project has
 * a use for, by an allow-list, and nothing else. The answers name people in
 * many places, not only in fields one could list: the editors' usernames
 * and pictures on their `updates`, the crew, crew members' names in webcast
 * titles and descriptions (`vid_urls`), agency heads in `administrator`, a
 * photographer in an image's `credit`, and social media accounts among the
 * links. Keeping by allow-list leaves all of those out, and anything else
 * Launch Library 2 may add.
 *
 * The job applies `keptAnswer` to every parsed answer before it is hashed,
 * read or stored, so the raw answer kept is this and never the body as
 * received.
 */
import { isJsonObject } from "../read-result";

/**
 * A field kept as it is (`true`), an object of which only the named fields
 * are kept, or a list each of whose items is kept by `each`.
 */
type Kept = true | KeptFields | KeptList;
interface KeptFields {
  readonly [field: string]: Kept;
}
interface KeptList {
  readonly each: Kept;
}

const isList = (kept: KeptFields | KeptList): kept is KeptList =>
  Object.keys(kept).length === 1 && "each" in kept;

const term = { id: true, name: true } as const;
const landing = {
  attempt: true,
  success: true,
  description: true,
  landing_location: {
    id: true,
    name: true,
    abbrev: true,
    latitude: true,
    longitude: true,
  },
  type: { id: true, name: true, abbrev: true },
  downrange_distance: true,
} as const;

/**
 * Exactly the fields `readLaunchLibrary2Launches` reads, which are those the
 * README says the match, the fallback T-zero and the outcomes will need, plus
 * the page's `count` and `previous`. The links in `info_urls` and `updates`
 * are kept only when they are SpaceX's own (`spaceXLinksOnly`).
 */
const KEPT: Kept = {
  count: true,
  next: true,
  previous: true,
  results: {
    each: {
      id: true,
      name: true,
      status: term,
      last_updated: true,
      net: true,
      net_precision: term,
      window_start: true,
      window_end: true,
      pad: { id: true, name: true, latitude: true, longitude: true },
      failreason: true,
      launch_designator: true,
      rocket: {
        configuration: { name: true },
        launcher_stage: {
          each: { launcher: { serial_number: true }, landing },
        },
        spacecraft_stage: {
          each: { spacecraft: { serial_number: true }, landing },
        },
      },
      mission: { name: true, type: true, orbit: { ...term, abbrev: true } },
      info_urls: { each: { url: true } },
      updates: { each: { info_url: true } },
    },
  },
};

// The host is spacex.com or one of its subdomains, and ends there: not
// spacex.com.example.org, and no user name before it.
const SPACEX_ADDRESS =
  /^https?:\/\/(?:[a-z0-9-]+\.)*spacex\.com(?::\d{1,5})?(?:[/?#]|$)/i;

/** Whether `value` is an address on SpaceX's own site, spacex.com or a subdomain. */
export function isSpaceXAddress(value: string): boolean {
  return SPACEX_ADDRESS.test(value);
}

/**
 * A value of another type than `kept` expects keeps its type, so the reader
 * still reports the change, but none of its contents: a string becomes "",
 * an object `{}` and a list `[]`. Numbers, booleans and `null` say nothing
 * about anyone and are kept.
 */
function emptied(value: unknown): unknown {
  if (typeof value === "string") return "";
  if (Array.isArray(value)) return [];
  if (typeof value === "object" && value !== null) return {};
  return value;
}

function keep(value: unknown, kept: Kept): unknown {
  if (kept === true) {
    return typeof value === "object" && value !== null ? emptied(value) : value;
  }
  if (isList(kept)) {
    if (!Array.isArray(value)) return emptied(value);
    const items: readonly unknown[] = value;
    return items.map((item) => keep(item, kept.each));
  }
  if (!isJsonObject(value)) return emptied(value);
  const result: Record<string, unknown> = {};
  for (const [field, inner] of Object.entries(kept)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (descriptor && "value" in descriptor) {
      result[field] = keep(descriptor.value, inner);
    }
  }
  return result;
}

/**
 * Leaves out of each launch's `info_urls` and `updates` every entry whose
 * link is a string that is not SpaceX's own, and every update whose link is
 * `null`, as the reader does. An entry whose link is missing or of another
 * type is kept, so the reader reports it.
 */
function spaceXLinksOnly(answer: unknown): unknown {
  if (!isJsonObject(answer) || !Array.isArray(answer.results)) return answer;
  const results: readonly unknown[] = answer.results;
  return {
    ...answer,
    results: results.map((launch) => {
      if (!isJsonObject(launch)) return launch;
      const filtered: Record<string, unknown> = { ...launch };
      for (const [list, field] of [
        ["info_urls", "url"],
        ["updates", "info_url"],
      ] as const) {
        const entries = launch[list];
        if (!Array.isArray(entries)) continue;
        const items: readonly unknown[] = entries;
        filtered[list] = items.filter((entry) => {
          if (!isJsonObject(entry)) return true;
          const link = entry[field];
          if (typeof link === "string") return isSpaceXAddress(link);
          return !(link === null && list === "updates");
        });
      }
      return filtered;
    }),
  };
}

/** What is kept of a parsed answer: the allow-listed fields and SpaceX's links. */
export function keptAnswer(parsed: unknown): unknown {
  return spaceXLinksOnly(keep(parsed, KEPT));
}
