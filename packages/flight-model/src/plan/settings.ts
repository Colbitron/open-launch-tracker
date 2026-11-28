// The settings file (`data/settings.json`): the maintainer's overrides, written
// by hand, since the MVP has no admin screen (product.md, "What is
// followed"). So far it holds one kind, a mission's lifecycle (product.md,
// "Mission lifecycle"): kept Active until the maintainer ends it, or Ended from
// a stated moment. Follow overrides are not built, and where they will
// live is not decided.

import {
  describeValue,
  fail,
  readArray,
  readObject,
  readOneOf,
  readString,
} from "../trajectory-file/read-json";
import { at, readName } from "./read-data";

/**
 * The maintainer's word on a mission's lifecycle, which the lifecycle rule
 * applies over its own (`lifecycleStateAt`):
 *
 * - `keep-active`: Active from T-zero for as long as the entry stands,
 *   after everything the rocket flies has ended too, until the maintainer
 *   removes the entry or ends the mission;
 * - `end`: Ended from `endsAtMs`, and Active from T-zero until then,
 *   whether that is before the rule would end the mission (ending it
 *   early) or after it (how the maintainer ends a mission kept Active).
 */
export type LifecycleOverride =
  | { readonly kind: "keep-active" }
  | { readonly kind: "end"; readonly endsAtMs: number };

/** Who decided an entry, and when: required of every entry. */
export interface Decision {
  /** Who decided, such as "maintainer". */
  readonly by: string;
  /** The day, as an ISO 8601 date such as "2026-11-16". */
  readonly on: string;
  /** Their words, verbatim. */
  readonly words: string;
}

/** One mission's entry. */
export interface MissionSettings {
  readonly missionId: string;
  readonly lifecycle: LifecycleOverride;
  readonly decided: Decision;
}

/** The settings file, read: each mission's entry, by mission id. */
export type Settings = ReadonlyMap<string, MissionSettings>;

const ROOT = "settings";

const LIFECYCLE_KINDS = ["keep-active", "end"] as const;

/** A mission's identity, as the published files' paths use it. */
const MISSION_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** An ISO 8601 UTC date-time to the second. */
const UTC_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** An ISO 8601 date. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Only a real instant, one that reads back as the same text, so that a
 * date such as "2026-02-30" is refused rather than moved to March.
 */
function readInstantMs(value: unknown, path: string): number {
  const text = readString(value, path);
  const ms = Date.parse(text);
  const real =
    !Number.isNaN(ms) &&
    new Date(ms).toISOString().replace(".000Z", "Z") === text;
  if (!UTC_DATE_TIME.test(text) || !real) {
    fail(
      path,
      `expected a real UTC date-time to the second, such as "2026-12-08T00:00:00Z", got ${describeValue(text)}`,
    );
  }
  return ms;
}

function readDay(value: unknown, path: string): string {
  const text = readString(value, path);
  const ms = Date.parse(`${text}T00:00:00Z`);
  const real =
    !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === text;
  if (!DATE.test(text) || !real) {
    fail(
      path,
      `expected a real date such as "2026-11-16", got ${describeValue(text)}`,
    );
  }
  return text;
}

/** Words given verbatim: any length, but not none. */
function readWords(value: unknown, path: string): string {
  const words = readString(value, path);
  if (words.trim() === "") fail(path, "must give the words, verbatim");
  return words;
}

function readLifecycle(
  json: Readonly<Record<string, unknown>>,
  path: string,
): LifecycleOverride {
  const kind = readOneOf(json.lifecycle, `${path}.lifecycle`, LIFECYCLE_KINDS);
  if (kind === "keep-active") {
    if (json.endsAt !== undefined) {
      fail(
        `${path}.endsAt`,
        'a mission kept Active has no end; to end it, write "lifecycle": "end" with "endsAt"',
      );
    }
    return { kind };
  }
  if (json.endsAt === undefined) {
    fail(path, 'is missing "endsAt", the moment the mission is Ended from');
  }
  return { kind, endsAtMs: readInstantMs(json.endsAt, `${path}.endsAt`) };
}

/**
 * Reads the settings file (`data/settings.json`, parsed). Throws a
 * `MalformedTrajectoriesError` naming the first problem and where it is,
 * with paths starting `settings`, such as a mission given twice, a
 * lifecycle other than `keep-active` or `end`, an `end` with no `endsAt`,
 * or an entry with no `decided`, who decided it, on what day and in
 * whose words. Keys this reader does not need, such as `about` and
 * `note`, are ignored.
 */
export function readSettings(json: unknown): Settings {
  const file = readObject(json, ROOT, ["missions"]);
  const settings = new Map<string, MissionSettings>();
  readArray(file.missions, `${ROOT}.missions`).forEach((value, index) => {
    const path = at(`${ROOT}.missions`, index);
    const entry = readObject(
      value,
      path,
      ["missionId", "lifecycle", "decided"],
      ["endsAt"],
    );
    const missionId = readString(entry.missionId, `${path}.missionId`);
    if (!MISSION_ID.test(missionId)) {
      fail(
        `${path}.missionId`,
        `expected a mission's identity, lowercase letters and digits joined by single hyphens, got ${describeValue(missionId)}`,
      );
    }
    if (settings.has(missionId)) {
      fail(`${path}.missionId`, `"${missionId}" is given twice`);
    }
    const decided = readObject(entry.decided, `${path}.decided`, [
      "by",
      "on",
      "words",
    ]);
    settings.set(missionId, {
      missionId,
      lifecycle: readLifecycle(entry, path),
      decided: {
        by: readName(decided.by, `${path}.decided.by`),
        on: readDay(decided.on, `${path}.decided.on`),
        words: readWords(decided.words, `${path}.decided.words`),
      },
    });
  });
  return settings;
}
