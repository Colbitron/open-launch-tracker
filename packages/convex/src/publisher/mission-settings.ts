/**
 * The rules of the table of mission settings, pure: the decision on a
 * mission's lifecycle, to keep it Active or to end it, which the publisher
 * passes to the library as `lifecycleOverride`. The functions that store
 * and read it are convex/missionSettings.ts.
 *
 * A change is read with the flight-model library's own reader of the settings file
 * (`readSettings`), so the table holds nothing the file could not, and
 * nothing `publishMission` would refuse.
 */
import {
  readSettings,
  type LifecycleOverride,
  type Settings,
} from "@open-launch-tracker/flight-model";

/** Who decided a change, on what day and in their words, verbatim. */
export interface Decided {
  by: string;
  on: string;
  words: string;
}

/**
 * A change as stored: keep the mission Active, end it from `endsAt`, or
 * clear its entry, so that the lifecycle rule alone decides again.
 */
export type StoredLifecycle =
  | { kind: "keep-active" }
  | { kind: "end"; endsAt: string; endsAtMs: number }
  | { kind: "clear" };

/** A change as the command is given it. */
export interface ChangeAsked {
  missionId: string;
  lifecycle: StoredLifecycle["kind"];
  endsAt?: string | undefined;
  decided: Decided;
}

/** What a change is checked against. */
export interface Known {
  /** The missions of data/missions/. */
  missionIds: readonly string[];
  /** A mission's T-zero, from its record. */
  tZeroMsOf: (missionId: string) => number | null;
}

/**
 * Reads a change with the settings file's reader, as the file's own entry
 * would be read, and checks what `publishMission` checks of it. Throws an
 * `Error` saying what is wrong: a mission data/missions/ has no record of;
 * a lifecycle other than `keep-active`, `end` or `clear`; an `end` with no
 * `endsAt`, or one that is not a real UTC instant to the second, or is
 * before the mission's T-zero; an `endsAt` with `keep-active` or `clear`;
 * or an empty or missing `by`, `on` or `words`.
 */
export function readChange(
  asked: ChangeAsked,
  known: Known,
): { lifecycle: StoredLifecycle; decided: Decided } {
  const { missionId } = asked;
  if (!known.missionIds.includes(missionId)) {
    throw new Error(
      `data/missions/ has no record of "${missionId}"; the missions it has are ${known.missionIds.join(", ")}`,
    );
  }
  if (asked.lifecycle === "clear" && asked.endsAt !== undefined) {
    throw new Error(
      'a change that clears an entry has no "endsAt"; to end the mission, give "lifecycle": "end"',
    );
  }
  // A clear is read as the file would read the entry it removes, so that
  // its decision is held to the same rules as every other.
  const entry = {
    missionId,
    lifecycle: asked.lifecycle === "clear" ? "keep-active" : asked.lifecycle,
    ...(asked.endsAt === undefined ? {} : { endsAt: asked.endsAt }),
    decided: asked.decided,
  };
  let read;
  try {
    read = readSettings({ missions: [entry] }).get(missionId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `the change is refused: ${message.replaceAll("settings.missions[0]", "change")}`,
      { cause: error },
    );
  }
  if (read === undefined) throw new Error(`"${missionId}" was not read`);
  const decided = { ...read.decided };
  if (asked.lifecycle === "clear")
    return { lifecycle: { kind: "clear" }, decided };
  if (read.lifecycle.kind === "keep-active") {
    return { lifecycle: { kind: "keep-active" }, decided };
  }
  const tZeroMs = known.tZeroMsOf(missionId);
  if (tZeroMs !== null && read.lifecycle.endsAtMs < tZeroMs) {
    throw new Error(
      `the change is refused: it ends ${missionId} at ${asked.endsAt ?? ""}, before its T-zero, ${new Date(tZeroMs).toISOString()}; a mission is ended from a moment at or after its liftoff`,
    );
  }
  return {
    lifecycle: {
      kind: "end",
      endsAt: asked.endsAt ?? "",
      endsAtMs: read.lifecycle.endsAtMs,
    },
    decided,
  };
}

/** What the library is given for a stored change: none for a clear. */
export function lifecycleOverrideOf(
  stored: StoredLifecycle,
): LifecycleOverride | undefined {
  switch (stored.kind) {
    case "keep-active":
      return { kind: "keep-active" };
    case "end":
      return { kind: "end", endsAtMs: stored.endsAtMs };
    case "clear":
      return undefined;
  }
}

/** Whether two overrides give the library the same lifecycle. */
export function sameLifecycle(
  a: LifecycleOverride | undefined,
  b: LifecycleOverride | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.kind === "keep-active" || b.kind === "keep-active") {
    return a.kind === b.kind;
  }
  return a.endsAtMs === b.endsAtMs;
}

/** An override in words, for a result or an error. */
export function describeLifecycle(
  override: LifecycleOverride | undefined,
): string {
  if (override === undefined) return "no entry, so the lifecycle rule alone";
  return override.kind === "keep-active"
    ? "keep-active"
    : `end at ${new Date(override.endsAtMs).toISOString().replace(".000Z", "Z")}`;
}

/** One mission whose entries in the table and the settings file differ. */
export interface SettingsDifference {
  missionId: string;
  table: string;
  file: string;
  /** The table has never had an entry for the mission: it was not seeded. */
  neverInTable: boolean;
}

/** A mission's entry in the table, as the publisher reads it. */
export interface TableEntry {
  /** Whether the table has any change for the mission, a clear included. */
  ever: boolean;
  lifecycle: LifecycleOverride | undefined;
}

/**
 * Each mission of data/missions/ whose lifecycle the table and the
 * settings file give differently, in the order of `missionIds`. Only the
 * lifecycle is compared, as only it changes a published file: an entry
 * whose decision is worded differently in the two, with the same
 * lifecycle, agrees.
 */
export function settingsDifferences(
  table: ReadonlyMap<string, TableEntry>,
  file: Settings,
  missionIds: readonly string[],
): SettingsDifference[] {
  return missionIds.flatMap((missionId) => {
    const inTable = table.get(missionId);
    const inFile = file.get(missionId)?.lifecycle;
    if (sameLifecycle(inTable?.lifecycle, inFile)) return [];
    return [
      {
        missionId,
        table: describeLifecycle(inTable?.lifecycle),
        file: describeLifecycle(inFile),
        neverInTable: inTable?.ever !== true,
      },
    ];
  });
}

/**
 * The entries of a settings file, each as the file gives it, unread, with
 * its mission id: what the seed keeps verbatim. Read the file with
 * `readSettings` first; this assumes it is well formed.
 */
export function rawFileEntries(
  json: unknown,
): { missionId: string; entry: Record<string, unknown> }[] {
  const missions = (json as { missions: Record<string, unknown>[] }).missions;
  return missions.map((entry) => ({
    missionId: String(entry.missionId),
    entry,
  }));
}
