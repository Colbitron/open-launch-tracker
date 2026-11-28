/**
 * The publisher's rules, pure, over what it stores of each published file
 * (stored-values.ts): which contents may be in the bucket, which revisions
 * a publish takes, whether a file needs writing, and when a superseded
 * trajectory file may be removed. convex/publisherRecords.ts stores what
 * they decide, and convex/publisher.ts runs a publish with them.
 */
import type {
  Revisions,
  TrajectoryUpgrade,
} from "@open-launch-tracker/flight-model";
import {
  STATUS_FILE_MAX_AGE_S,
  STATUS_FILE_STALE_WHILE_REVALIDATE_S,
  type PublishedFileKind,
} from "../cloudflare";
import { LATE_COMMIT_MS } from "./limits";
import type {
  ConfirmedWrite,
  FileContent,
  LatestWrite,
  MaybeWrite,
  VehicleBasis,
  VehicleDigest,
} from "./stored-values";

const HOUR_MS = 3_600_000;

/**
 * At most this many contents of one path may be waiting to be known as
 * landed or not; a write that would add another is refused. Each stays
 * past a confirmed write only while a request of it may still commit
 * (`LATE_COMMIT_MS`), and joins only when R2 gives no answer or a
 * publish dies, so reaching it takes R2 failing for a long while.
 */
export const MAX_POSSIBLY_LANDED = 20;

/** What the store holds for one published path. */
export interface StoredFile {
  /** The path within the published area, such as `missions/roman/status.json`. */
  path: string;
  kind: PublishedFileKind;
  /** The mission whose file it is; `null` for the mission list. */
  missionId: string | null;
  /** The latest write begun, as it stands. */
  latest: LatestWrite;
  confirmed: ConfirmedWrite | null;
  /**
   * Every content whose write may have landed since R2 last took one for
   * this path: kept until a later write to the path is confirmed.
   */
  maybe: MaybeWrite[];
  /** When R2 first took a content for this path. */
  firstWrittenAt: number | null;
  /** The confirmed content's purge was not taken, and is retried at the next publish. */
  purgeOwed: boolean;
  /** Trajectory files: each trajectory's digest, to tell which a new file upgrades. */
  vehicleDigests: VehicleDigest[] | null;
  /**
   * Trajectory files: the SHA-256 of the data the latest publish that
   * built this file built it from (`FromDataFolder.data`); `null` where
   * the store has none.
   */
  dataSha256: string | null;
  /** Trajectory files: when a status file naming another trajectory file was written. */
  supersededAt: number | null;
  /** Trajectory files: from when the retention rule lets it be removed from the bucket. */
  removableFrom: number | null;
}

/**
 * The contents of a path that may be in the bucket now: the one R2 last
 * took, and every one whose write may have landed after it. A write that
 * stopped part-way, or got no answer, may have landed; one R2 refused, or
 * that was never sent, did not, unless the same bytes had been sent
 * before.
 */
export function possiblyInBucket(file: StoredFile): FileContent[] {
  const contents: FileContent[] =
    file.confirmed === null ? [] : [file.confirmed];
  for (const maybe of file.maybe) {
    if (!contents.some(({ sha256 }) => sha256 === maybe.sha256)) {
      contents.push(maybe);
    }
  }
  return contents;
}

/** A mission's files as the store holds them, before a publish. */
export interface StoredMissionFiles {
  missionFile: StoredFile | null;
  statusFile: StoredFile | null;
  /** Every trajectory file of the mission the store knows of. */
  trajectoryFiles: readonly StoredFile[];
}

/** What a publish numbers its revisions from. */
export interface StartingPoint {
  /**
   * The highest mission-file revision that may be in the bucket, and the
   * digests of the contents at it that may be.
   */
  missionFile: { revision: number; sha256s: string[] } | null;
  /**
   * The trajectory file with the highest revision that a status file in
   * the bucket may name, with the upgrades that status file gives and its
   * trajectories' digests.
   */
  trajectoryFile: {
    path: string;
    revision: number;
    upgraded: TrajectoryUpgrade[];
    /** `null` where the store has no digests of it, as for a file it does not hold. */
    vehicleDigests: VehicleDigest[] | null;
    /** The SHA-256 of the data it was built from, where the store has it. */
    dataSha256: string | null;
  } | null;
  /** The texts of the status files that may be in the bucket, to check a new one against. */
  previousStatusTexts: string[];
}

export function startingPoint(stored: StoredMissionFiles): StartingPoint {
  const missionContents =
    stored.missionFile === null ? [] : possiblyInBucket(stored.missionFile);
  const top = Math.max(
    0,
    ...missionContents.map(({ revision }) => revision ?? 0),
  );
  const statusContents =
    stored.statusFile === null ? [] : possiblyInBucket(stored.statusFile);
  const named = statusContents
    .map(({ status }) => status?.names.trajectoryFile ?? null)
    .filter((file) => file !== null)
    .toSorted((a, b) => b.revision - a.revision);
  const [latestNamed] = named;
  const namedFile = stored.trajectoryFiles.find(
    ({ path }) => path === latestNamed?.path,
  );
  return {
    missionFile:
      top === 0
        ? null
        : {
            revision: top,
            sha256s: missionContents
              .filter(({ revision }) => revision === top)
              .map(({ sha256 }) => sha256),
          },
    trajectoryFile:
      latestNamed === undefined
        ? null
        : {
            ...latestNamed,
            vehicleDigests: namedFile?.vehicleDigests ?? null,
            dataSha256: namedFile?.dataSha256 ?? null,
          },
    previousStatusTexts: statusContents.flatMap(({ status }) =>
      status === null ? [] : [status.text],
    ),
  };
}

/**
 * The revisions to build with first: those of the files that may be in the
 * bucket, or the first ones. If the files built with them are unchanged,
 * they are the revisions to publish under; otherwise `decideRevisions`
 * says which, and the files are built again with those.
 */
export function revisionsToTry(start: StartingPoint): Revisions {
  return {
    missionFile: start.missionFile?.revision ?? 1,
    trajectoryFile: start.trajectoryFile?.revision ?? 1,
    upgraded: start.trajectoryFile?.upgraded ?? [],
  };
}

/** What the files built with `revisionsToTry` were. */
export interface FirstBuild {
  missionFileSha256: string;
  trajectoryFilePath: string;
  /** Each trajectory's digest, in the file's order. */
  vehicleDigests: readonly VehicleDigest[];
  /** The SHA-256 of the data the trajectories were built from (`FromDataFolder.data`). */
  dataSha256: string;
}

export interface RevisionDecision {
  revisions: Revisions;
  missionFileChanged: boolean;
  trajectoryFileChanged: boolean;
}

/** What a vehicle with no trajectory was built from: nothing. */
const NO_BASIS: VehicleBasis = {
  tracked: null,
  measuredOrbit: false,
  correction: null,
};

/** Tracked where it was not, or Predicted to a measured orbit where it was not. */
function betterSource(before: VehicleBasis, now: VehicleBasis): boolean {
  const tracked =
    now.tracked !== null &&
    (before.tracked === null ||
      now.tracked.fromS < before.tracked.fromS ||
      now.tracked.untilS > before.tracked.untilS);
  return tracked || (now.measuredOrbit && !before.measuredOrbit);
}

/** A hand correction added or changed. */
function handCorrected(before: VehicleBasis, now: VehicleBasis): boolean {
  return now.correction !== null && now.correction !== before.correction;
}

/**
 * The revisions to publish under, from what may be in the bucket and the
 * files built first. As the flight-model README puts it, a publisher
 * "passes one more than its last for a file whose content changed, the
 * same for one that did not, and in `upgraded` its last list carried
 * forward, with each vehicle for which better data arrived given the new
 * revision, and without any vehicle that no longer has a trajectory"
 * ("What the caller passes").
 *
 * Its last is the highest revision that may be in the bucket, not only the
 * last R2 confirmed: a mission file whose write stopped part-way may be
 * there, and a page that read it holds that revision, so a different file
 * must have a higher one, or the page would never read it.
 *
 * A trajectory file whose content changed takes the next revision even
 * where no vehicle is upgraded at it, as when only its events changed or a
 * vehicle lost its trajectory, as the status file's reader allows. Which
 * vehicles are given the new revision: a trajectory is marked upgraded
 * only for a better source (such as Tracked positions or a measured orbit)
 * or a hand correction, and an event time or profile change redraws it
 * silently, so rerunning the generator over 200 missions does not announce
 * 200 upgrades (the package README, "When a rebuilt trajectory is
 * upgraded"). Each vehicle whose trajectory changed, or that
 * has one it did not have, and, by what each was built from
 * (`VehicleBasis`):
 *
 * - whose source got better: Tracked points where it had none, or over a
 *   wider span of the mission clock than before; or flying to a target
 *   orbit corrected from its payloads' measured orbit, where it did not;
 * - or whose hand correction was added or changed.
 *
 * None other: not a change of an event time, a profile or a record that
 * leaves the basis as it was, and none where the data is what the file
 * named before was built from, as when only the library changed. A vehicle
 * new to the file had no trajectory, so nothing it was built from before.
 * Where the store does not say what an earlier trajectory was built from,
 * as for a file stored before it was recorded, or holds no digests of the
 * file named before at all, the publisher cannot tell, and that vehicle,
 * or every vehicle, is not upgraded.
 */
export function decideRevisions(
  start: StartingPoint,
  first: FirstBuild,
): RevisionDecision {
  const tried = revisionsToTry(start);
  const missionFileChanged =
    start.missionFile !== null &&
    !start.missionFile.sha256s.includes(first.missionFileSha256);
  const missionFile = missionFileChanged
    ? tried.missionFile + 1
    : tried.missionFile;
  const previous = start.trajectoryFile;
  if (previous === null || previous.path === first.trajectoryFilePath) {
    return {
      revisions: { ...tried, missionFile },
      missionFileChanged,
      trajectoryFileChanged: false,
    };
  }
  const revision = previous.revision + 1;
  const before = new Map(
    (previous.vehicleDigests ?? []).map((digest) => [digest.vehicleId, digest]),
  );
  const sameData =
    previous.dataSha256 !== null && previous.dataSha256 === first.dataSha256;
  // With no digests of the file named before, no vehicle can be told new
  // or changed, so none is upgraded.
  const upgradedNow = new Set(
    sameData || previous.vehicleDigests === null
      ? []
      : first.vehicleDigests
          .filter((now) => {
            const was = before.get(now.vehicleId);
            if (was?.sha256 === now.sha256) return false;
            // A vehicle new to the file was built from nothing before.
            const basisBefore = was === undefined ? NO_BASIS : was.basis;
            return (
              now.basis !== undefined &&
              basisBefore !== undefined &&
              (betterSource(basisBefore, now.basis) ||
                handCorrected(basisBefore, now.basis))
            );
          })
          .map(({ vehicleId }) => vehicleId),
  );
  const upgradedBefore = new Map(
    previous.upgraded.map((upgrade) => [upgrade.vehicleId, upgrade.revision]),
  );
  // In the file's order, so only vehicles that still have a trajectory:
  // each upgraded now takes this revision, and each upgraded before keeps
  // its own.
  const upgraded = first.vehicleDigests.flatMap(({ vehicleId }) => {
    if (upgradedNow.has(vehicleId)) return [{ vehicleId, revision }];
    const earlier = upgradedBefore.get(vehicleId);
    return earlier === undefined ? [] : [{ vehicleId, revision: earlier }];
  });
  return {
    revisions: { missionFile, trajectoryFile: revision, upgraded },
    missionFileChanged,
    trajectoryFileChanged: true,
  };
}

export type WriteDecision =
  /** Every content that may be at the path is this one, and R2 took it: no write. */
  | { kind: "unchanged" }
  | { kind: "write" }
  /** The path was written with other bytes before, and is never written again with these. */
  | { kind: "refused"; reason: string };

/**
 * Whether a file needs writing. "No write when the bytes are unchanged":
 * only when R2 took these very bytes and no other content's write may have
 * landed since. A trajectory file's path is never written with bytes other
 * than those first sent to it: "An address is never used again for
 * different content" (the flight-model README).
 */
export function writeDecision(
  stored: StoredFile | null,
  kind: PublishedFileKind,
  sha256: string,
): WriteDecision {
  if (stored === null) return { kind: "write" };
  if (
    kind === "trajectoryFile" &&
    [
      stored.latest,
      ...(stored.confirmed === null ? [] : [stored.confirmed]),
      ...stored.maybe,
    ].some((content) => content.sha256 !== sha256)
  ) {
    return {
      kind: "refused",
      reason: `${stored.path} was written before with other content, and an address is never used again for different content`,
    };
  }
  const unchanged =
    stored.confirmed?.sha256 === sha256 &&
    possiblyInBucket(stored).every((content) => content.sha256 === sha256);
  return unchanged ? { kind: "unchanged" } : { kind: "write" };
}

/**
 * What the store holds once a write of `content` is recorded as begun,
 * before its request: the content joins the writes that may have landed,
 * since the publish may stop once it is sent. `earlierAttempt` says
 * whether these bytes were already ones that may be at the path, confirmed
 * or perhaps landed: only an earlier request that may have landed counts,
 * never one R2 refused. Refused, with nothing changed, past
 * `MAX_POSSIBLY_LANDED`.
 */
export function writeBegun(
  stored: StoredFile | null,
  content: FileContent,
  at: number,
):
  | { ok: true; latest: LatestWrite; maybe: MaybeWrite[] }
  | { ok: false; reason: string } {
  const before = stored === null ? [] : stored.maybe;
  const earlierAttempt =
    stored !== null &&
    possiblyInBucket(stored).some(({ sha256 }) => sha256 === content.sha256);
  const known = before.some(({ sha256 }) => sha256 === content.sha256);
  if (!known && before.length >= MAX_POSSIBLY_LANDED) {
    const path = stored?.path ?? "the path";
    return {
      ok: false,
      reason: `${path} has ${String(before.length)} writes that may have landed and none R2 has confirmed since, so no other is begun. To recover, read the object at its key in the bucket, take its SHA-256, and run: pnpm exec convex run publisherRecords:clearPossiblyLanded '{"path": "${path}", "bucketHolds": "<the SHA-256, or nothing>", "by": "<who>", "reason": "<why>"}' (the package README, "A path with too many writes that may have landed")`,
    };
  }
  return {
    ok: true,
    latest: { ...content, begunAt: at, state: "begun", earlierAttempt },
    // A request of these bytes is about to be sent, and may commit until
    // `LATE_COMMIT_MS` after it, whatever answer it gets in time.
    maybe: known
      ? before
      : [
          ...before,
          {
            ...keptContent(content),
            begunAt: at,
            mayCommitUntil: at + LATE_COMMIT_MS,
          },
        ],
  };
}

/**
 * A content as kept once it is not the latest write: everything but a
 * mission list's `listedChanges`, which only the latest needs, to record
 * on each mission's document once R2 takes it.
 */
export function keptContent(content: FileContent): FileContent {
  const { sha256, bytes, revision, status, listed, listedSha256 } = content;
  return {
    sha256,
    bytes,
    revision,
    status,
    ...(listed === undefined ? {} : { listed }),
    ...(listedSha256 === undefined ? {} : { listedSha256 }),
  };
}

/** Whether a content's request may still commit at `at`, by the fence. */
function mayStillCommit(write: MaybeWrite, at: number): boolean {
  return (write.mayCommitUntil ?? 0) > at;
}

/**
 * What the store holds once the latest write has ended. `answeredAll`
 * says whether every request of this write got an answer from R2, so that
 * none of them can commit later.
 *
 * Written: it is the confirmed content, as R2's latest write to a key is
 * what it holds. Every other content that may have landed is forgotten,
 * except while a request of it may still commit, the fence: a request that
 * got no answer may commit at R2 after a later one, and its bytes would
 * then be what the key holds. Such a content stays among those that may be
 * in the bucket until `mayCommitUntil`, so that every publish meanwhile
 * writes the path again (`writeDecision`), and a late commit is written
 * over at the next publish, rather than every publish waiting it out. The
 * confirmed content's entry stays too where a request of it got no
 * answer, or where it was begun by an earlier write.
 *
 * Unconfirmed: the content stays among those that may have landed, and
 * may commit until `LATE_COMMIT_MS` from now. Not written: R2 refused it,
 * or it was never sent, so it leaves that list, unless the same bytes may
 * have landed from an earlier request.
 */
export function writeEnded(
  stored: StoredFile,
  result: "written" | "notWritten" | "unconfirmed",
  at: number,
  answeredAll = true,
): Pick<StoredFile, "latest" | "confirmed" | "maybe" | "firstWrittenAt"> {
  // Its `listedChanges` are recorded by now, where R2 took it, and are
  // never needed after: a content not taken is never confirmed by itself.
  const { begunAt, earlierAttempt } = stored.latest;
  const latest: LatestWrite = {
    ...keptContent(stored.latest),
    begunAt,
    state: result,
    earlierAttempt,
  };
  const extended = (write: MaybeWrite): MaybeWrite =>
    write.sha256 === stored.latest.sha256 && !answeredAll
      ? {
          ...write,
          mayCommitUntil: Math.max(
            write.mayCommitUntil ?? 0,
            at + LATE_COMMIT_MS,
          ),
        }
      : write;
  if (result === "written") {
    const { sha256 } = stored.latest;
    // This write's own entry, added when it began, leaves once every
    // request of it was answered; one from an earlier write of the same
    // bytes stays while it may still commit.
    const own = (write: MaybeWrite) =>
      answeredAll &&
      write.sha256 === sha256 &&
      write.begunAt === stored.latest.begunAt;
    return {
      latest,
      confirmed: { ...keptContent(stored.latest), writtenAt: at },
      maybe: stored.maybe
        .map(extended)
        .filter((write) => mayStillCommit(write, at) && !own(write)),
      firstWrittenAt: stored.firstWrittenAt ?? at,
    };
  }
  return {
    latest,
    confirmed: stored.confirmed,
    maybe:
      result === "notWritten" && !stored.latest.earlierAttempt
        ? stored.maybe.filter(({ sha256 }) => sha256 !== stored.latest.sha256)
        : stored.maybe.map(extended),
    firstWrittenAt: stored.firstWrittenAt,
  };
}

/**
 * The status file to send again before any newer one, or `null` for none:
 * the latest begun, while its write is unsettled, `begun` by a publish that
 * stopped or `unconfirmed` after no answer, and is not what R2 last took,
 * and it differs from `builtSha256`, the one just built. A status file
 * changes every minute in a live window, so beginning each new one while R2
 * gives no answer would add one content a minute to those that may have
 * landed, and the path would reach `MAX_POSSIBLY_LANDED` in 20 minutes,
 * after which no new content can begin and nothing settles it while the
 * chain holds the lease. Sending the same bytes again adds none: the path
 * keeps at most the one confirmed and the one unsettled, and once R2 takes
 * it the next publish writes the newer one.
 */
export function statusToResend(
  stored: StoredFile | null,
  builtSha256: string,
): FileContent | null {
  if (stored === null) return null;
  const { latest } = stored;
  if (latest.state !== "begun" && latest.state !== "unconfirmed") return null;
  if (latest.sha256 === stored.confirmed?.sha256) return null;
  if (latest.sha256 === builtSha256 || latest.status === null) return null;
  const { sha256, bytes, revision, status } = latest;
  return { sha256, bytes, revision, status };
}

/**
 * The latest instant until which a request of any content of the path may
 * still commit at R2 and differ from the confirmed one, or `null` for
 * none: while it lasts, the path is written again at each publish.
 */
export function fencedUntil(file: StoredFile, at: number): number | null {
  const guarded = file.maybe.filter(
    (write) =>
      mayStillCommit(write, at) && write.sha256 !== file.confirmed?.sha256,
  );
  return guarded.length === 0
    ? null
    : Math.max(...guarded.map((write) => write.mayCommitUntil ?? 0));
}

/**
 * What the store holds of a path once the maintainer has looked at the bucket
 * and found `bucketHolds` at its key: the SHA-256 of the bytes there, or
 * `"nothing"`. The writes that may have landed are then known, and
 * forgotten: the one found, if it is among them, becomes the confirmed
 * content, so revisions go on from it, and its address is purged at the
 * next publish of its mission, since a cache may hold the content
 * confirmed before. Refused where what was found is none of the contents
 * the store says may be there, and for a trajectory file: its path is only
 * ever sent one content, so it cannot reach `MAX_POSSIBLY_LANDED`, and a
 * wrong SHA-256 would have the store call confirmed a trajectory file that
 * is not in the bucket, which a status file would then name.
 */
export function clearedPossiblyLanded(
  stored: StoredFile,
  bucketHolds: string,
  at: number,
):
  | { ok: true; patch: Pick<StoredFile, "confirmed" | "maybe" | "purgeOwed"> }
  | { ok: false; reason: string } {
  if (stored.kind === "trajectoryFile") {
    return {
      ok: false,
      reason: `${stored.path} is a trajectory file: its path is only ever sent one content, so it never has too many writes that may have landed, and is not cleared by hand`,
    };
  }
  const { purgeOwed } = stored;
  if (bucketHolds === "nothing") {
    return stored.confirmed === null
      ? { ok: true, patch: { confirmed: null, maybe: [], purgeOwed } }
      : {
          ok: false,
          reason: `the store says R2 took a content for ${stored.path}; nothing at its key is not something this repair can record`,
        };
  }
  if (stored.confirmed?.sha256 === bucketHolds) {
    return {
      ok: true,
      patch: { confirmed: stored.confirmed, maybe: [], purgeOwed },
    };
  }
  const found = stored.maybe.find(({ sha256 }) => sha256 === bucketHolds);
  if (found === undefined) {
    return {
      ok: false,
      reason: `${bucketHolds} is none of the contents the store says may be at ${stored.path}`,
    };
  }
  return {
    ok: true,
    patch: {
      confirmed: { ...keptContent(found), writtenAt: at },
      maybe: [],
      purgeOwed: true,
    },
  };
}

/**
 * How long a superseded trajectory file is kept after the status file
 * stops naming it: "Keep each superseded trajectory revision for at least
 * the status file's longest cache lifetime (`max-age` plus
 * `stale-while-revalidate`) plus one hour after the status file stops
 * naming it, and never remove the revision the current status file names"
 * (the flight-model README, "Publishing and reading").
 */
export const SUPERSEDED_TRAJECTORY_KEPT_MS =
  (STATUS_FILE_MAX_AGE_S + STATUS_FILE_STALE_WHILE_REVALIDATE_S) * 1000 +
  HOUR_MS;

/**
 * The trajectory files a status file now in the bucket supersedes: every
 * other one of the mission's not yet superseded, with when each may be
 * removed. That covers one a status file named that may never have
 * landed, and one never named at all, written by a publish that stopped
 * before its status file: no page can be reading either, but they are
 * kept as long as any other.
 */
export function supersededBy(
  trajectoryFiles: readonly StoredFile[],
  namedPath: string | null,
  at: number,
): { path: string; supersededAt: number; removableFrom: number }[] {
  return trajectoryFiles
    .filter(
      ({ path, supersededAt }) => path !== namedPath && supersededAt === null,
    )
    .map(({ path }) => ({
      path,
      supersededAt: at,
      removableFrom: at + SUPERSEDED_TRAJECTORY_KEPT_MS,
    }));
}
