/**
 * What the publisher stores about each published file, and the Convex
 * validators for it. A type check at the end keeps each validator in step
 * with the type it stores.
 */
import { v, type GenericId, type Infer } from "convex/values";
import type {
  MissionListEntry,
  TrajectoryUpgrade,
} from "@open-launch-tracker/flight-model";
import type { PublishedFileKind } from "../cloudflare";

/**
 * Where the latest write of a file stands:
 *
 * - `begun`: recorded just before its request was sent. The run may have
 *   stopped there, before or after sending it, so the bytes may or may not
 *   be in the bucket.
 * - `unconfirmed`: the request was sent and no status came back
 *   (`writeUnconfirmed`): the bytes may or may not be in the bucket.
 * - `written`: R2 took the bytes.
 * - `notWritten`: R2 answered with an error, or nothing was requested: the
 *   bytes are not in the bucket.
 */
export type WriteState = "begun" | "unconfirmed" | "written" | "notWritten";

/** What a status file names, which the next publish numbers its revisions from. */
export interface StatusNames {
  trajectoryFile: {
    path: string;
    revision: number;
    upgraded: TrajectoryUpgrade[];
  } | null;
  missionFileRevision: number;
}

/** One content of a file: its digest and size, and what the next publish needs of it. */
export interface FileContent {
  /** SHA-256 of the UTF-8 bytes, in hexadecimal. */
  sha256: string;
  bytes: number;
  /** The file's revision: a mission file's or a trajectory file's; `null` for the others. */
  revision: number | null;
  /**
   * A status file's: what it names, and its text (at most 8,192 bytes), to
   * check the next one against; and the change of the mission's settings
   * that the latest publish to build these very bytes built them from,
   * `null` for none: recorded with the write itself (`beginWrite`), and,
   * when a later publish builds the same bytes from another change and
   * finds them confirmed in the bucket, by that publish (`listEntries`), so
   * that every content that may be in the bucket says which change it now
   * stands for. Absent for a content written before that was recorded.
   */
  status: {
    names: StatusNames;
    text: string;
    settingsChange?: GenericId<"missionSettingsChanges"> | null;
  } | null;
  /**
   * A mission list's, as written before `listedSha256`: the lifecycle state
   * it gives each mission, so that the command of mission settings can
   * tell whether a change reached the list. Still read where it is stored,
   * and never written now: at 220 missions it was about 17 to 25 KB, in
   * each of the latest, the confirmed and every perhaps-landed content,
   * which every list write read and wrote again.
   */
  listed?: ListedMission[];
  /**
   * A mission list's: the SHA-256 of what it lists, each mission's id and
   * lifecycle state (`listedSha256`), so that two contents can be told to
   * list every mission alike. What the confirmed list gives each mission is
   * kept on its `publishedListEntries` document (`confirmedListState`).
   * Absent for any other file, and for a list written before it.
   */
  listedSha256?: string;
  /**
   * A mission list's latest content only: each mission whose lifecycle
   * state in it is not the one its `publishedListEntries` document records
   * as the confirmed list's, when it was built, with that state; recorded
   * on those documents once R2 takes the content, or once a publish finds
   * these very bytes confirmed. Usually none or one; every mission once,
   * at the first list write after a deployment kept `listed`.
   */
  listedChanges?: ListedMission[];
}

/** One mission as a mission list gives it, as far as its settings bear on it. */
export interface ListedMission {
  missionId: string;
  lifecycleState: "Upcoming" | "Active" | "Ended";
}

/** The latest write begun for a path, as it stands. */
export interface LatestWrite extends FileContent {
  begunAt: number;
  state: WriteState;
  /**
   * Whether, when it began, these bytes were already ones that may be at
   * the path: confirmed there, or among the writes that may have landed.
   * Only then is a create-only write refused because the key is taken read
   * as written, and only then does an error from R2 leave the bytes counted
   * as perhaps in the bucket.
   */
  earlierAttempt: boolean;
}

/**
 * A content whose write may have landed: begun, or sent with no answer,
 * and not since followed by a write R2 took. Kept until one is.
 */
export interface MaybeWrite extends FileContent {
  begunAt: number;
  /**
   * Until when a request of these bytes to this path may still commit at
   * R2, so that the content is kept among those that may be in the bucket
   * even after a later write to the path is confirmed: the fence that
   * replaced the publisher's 10-minute lease (src/publisher/revisions.ts,
   * `writeEnded`). Absent for a content begun before the fence was built,
   * which leaves at the next confirmed write, as before.
   */
  mayCommitUntil?: number;
}

/** The latest content R2 took for a path. */
export interface ConfirmedWrite extends FileContent {
  writtenAt: number;
}

export interface VehicleDigest {
  vehicleId: string;
  /** SHA-256 of the vehicle's trajectory as the file gives it, read back. */
  sha256: string;
  /**
   * What its trajectory was built from, which tells whether a new one is
   * upgraded (`decideRevisions`); absent on a file stored before it was
   * recorded, until a publish that builds the same trajectory records it.
   */
  basis?: VehicleBasis;
}

/**
 * What a vehicle's trajectory was built from, as far as it decides whether
 * a new one is upgraded: a trajectory is marked upgraded only for a better
 * source (such as Tracked positions or a measured orbit) or a hand
 * correction.
 */
export interface VehicleBasis {
  /** The mission-clock seconds of its first and last Tracked points; `null` for none. */
  tracked: { fromS: number; untilS: number } | null;
  /** Whether it flies to a target orbit corrected from its payloads' measured orbit. */
  measuredOrbit: boolean;
  /** The SHA-256 of its hand correction as the plan gives it; `null` for none. */
  correction: string | null;
}

const upgradeValidator = v.object({
  vehicleId: v.string(),
  revision: v.number(),
});

export const statusNamesValidator = v.object({
  trajectoryFile: v.union(
    v.object({
      path: v.string(),
      revision: v.number(),
      upgraded: v.array(upgradeValidator),
    }),
    v.null(),
  ),
  missionFileRevision: v.number(),
});

export const lifecycleStateValidator = v.union(
  v.literal("Upcoming"),
  v.literal("Active"),
  v.literal("Ended"),
);

export const listedMissionValidator = v.object({
  missionId: v.string(),
  lifecycleState: lifecycleStateValidator,
});

const fileContentFields = {
  sha256: v.string(),
  bytes: v.number(),
  revision: v.union(v.number(), v.null()),
  status: v.union(
    v.object({
      names: statusNamesValidator,
      text: v.string(),
      settingsChange: v.optional(
        v.union(v.id("missionSettingsChanges"), v.null()),
      ),
    }),
    v.null(),
  ),
  listed: v.optional(v.array(listedMissionValidator)),
  listedSha256: v.optional(v.string()),
  listedChanges: v.optional(v.array(listedMissionValidator)),
};

export const fileContentValidator = v.object(fileContentFields);

export const writeStateValidator = v.union(
  v.literal("begun"),
  v.literal("unconfirmed"),
  v.literal("written"),
  v.literal("notWritten"),
);

export const latestWriteValidator = v.object({
  ...fileContentFields,
  begunAt: v.number(),
  state: writeStateValidator,
  earlierAttempt: v.boolean(),
});

export const maybeWriteValidator = v.object({
  ...fileContentFields,
  begunAt: v.number(),
  mayCommitUntil: v.optional(v.number()),
});

export const confirmedWriteValidator = v.object({
  ...fileContentFields,
  writtenAt: v.number(),
});

export const publishedFileKindValidator = v.union(
  v.literal("trajectoryFile"),
  v.literal("missionFile"),
  v.literal("statusFile"),
  v.literal("missionList"),
);

export const vehicleBasisValidator = v.object({
  tracked: v.union(
    v.object({ fromS: v.number(), untilS: v.number() }),
    v.null(),
  ),
  measuredOrbit: v.boolean(),
  correction: v.union(v.string(), v.null()),
});

export const vehicleDigestValidator = v.object({
  vehicleId: v.string(),
  sha256: v.string(),
  basis: v.optional(vehicleBasisValidator),
});

export const missionListEntryValidator = v.object({
  missionId: v.string(),
  name: v.string(),
  lifecycleState: v.union(
    v.literal("Upcoming"),
    v.literal("Active"),
    v.literal("Ended"),
  ),
  tZeroMs: v.optional(v.number()),
  liveWindowEndMissionClockSeconds: v.optional(v.number()),
  missionFile: v.string(),
  // Together or not at all, which the validator cannot say, so
  // `listEntries` refuses an entry with only some (`partlyDescribed`); an
  // entry stored before the list carried them has none.
  rocket: v.optional(v.object({ name: v.string() })),
  launchSite: v.optional(v.object({ name: v.string() })),
  reviewed: v.optional(v.boolean()),
});

/**
 * Why an entry may not be stored, or `null`: it gives some of `rocket`,
 * `launchSite` and `reviewed` but not all, which the mission list's reader
 * refuses, so that every later write of the list would fail.
 */
export function partlyDescribed(entry: MissionListEntry): string | null {
  const keys = ["rocket", "launchSite", "reviewed"] as const;
  const given = keys.filter((key) => entry[key] !== undefined);
  const missing = keys.filter((key) => entry[key] === undefined);
  return given.length === 0 || missing.length === 0
    ? null
    : `the entry of ${entry.missionId} gives "${given.join('", "')}" without "${missing.join('", "')}"; an entry gives "rocket", "launchSite" and "reviewed" together or none of them`;
}

/** Whether two mission-list entries are the same, field by field, whatever order the store gives their keys in. */
export function sameListEntry(
  a: MissionListEntry,
  b: MissionListEntry,
): boolean {
  return (
    a.missionId === b.missionId &&
    a.name === b.name &&
    a.lifecycleState === b.lifecycleState &&
    a.tZeroMs === b.tZeroMs &&
    a.liveWindowEndMissionClockSeconds === b.liveWindowEndMissionClockSeconds &&
    a.missionFile === b.missionFile &&
    a.rocket?.name === b.rocket?.name &&
    a.launchSite?.name === b.launchSite?.name &&
    a.reviewed === b.reviewed
  );
}

/**
 * The publisher's alert conditions: one open condition at most of each
 * kind, or, where a condition carries a `key`, of each key, as the status
 * composer's notices do (`statusNotice`), one for each thing it tells of.
 */
export type PublisherAlertKind =
  "publishRefused" | "notWritten" | "notPurged" | "statusNotice";

export interface PublisherConditions {
  open: {
    kind: PublisherAlertKind;
    key?: string;
    signature: string;
    since: number;
  }[];
  recentlyClosed: {
    kind: PublisherAlertKind;
    key?: string;
    closedAt: number;
  }[];
}

export const NO_PUBLISHER_CONDITIONS: PublisherConditions = {
  open: [],
  recentlyClosed: [],
};

const publisherAlertKindValidator = v.union(
  v.literal("publishRefused"),
  v.literal("notWritten"),
  v.literal("notPurged"),
  v.literal("statusNotice"),
);

export const publisherConditionsValidator = v.object({
  open: v.array(
    v.object({
      kind: publisherAlertKindValidator,
      key: v.optional(v.string()),
      signature: v.string(),
      since: v.number(),
    }),
  ),
  recentlyClosed: v.array(
    v.object({
      kind: publisherAlertKindValidator,
      key: v.optional(v.string()),
      closedAt: v.number(),
    }),
  ),
});

// Each validator must accept exactly the type it stores: this type fails to
// compile when one drifts from its type.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type PublisherStoredValueChecks = [
  Assert<Same<Infer<typeof statusNamesValidator>, StatusNames>>,
  Assert<Same<Infer<typeof fileContentValidator>, FileContent>>,
  Assert<Same<Infer<typeof latestWriteValidator>, LatestWrite>>,
  Assert<Same<Infer<typeof maybeWriteValidator>, MaybeWrite>>,
  Assert<Same<Infer<typeof confirmedWriteValidator>, ConfirmedWrite>>,
  Assert<Same<Infer<typeof writeStateValidator>, WriteState>>,
  Assert<Same<Infer<typeof publishedFileKindValidator>, PublishedFileKind>>,
  Assert<Same<Infer<typeof vehicleDigestValidator>, VehicleDigest>>,
  Assert<Same<Infer<typeof listedMissionValidator>, ListedMission>>,
  Assert<
    Same<Infer<typeof missionListEntryValidator>, Mutable<MissionListEntry>>
  >,
  Assert<Same<Infer<typeof publisherConditionsValidator>, PublisherConditions>>,
];
