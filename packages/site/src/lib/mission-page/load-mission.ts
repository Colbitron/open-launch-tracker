/**
 * Loading a mission's published files, and reading them again while its
 * page stays open: which files to ask for, in what order, and what each
 * answer means for the page. Plain functions over a `PublishedArea`, so
 * they are tested with files in memory and no network.
 *
 * In the fewest requests the formats allow. A mission's files are found
 * one through the other: the mission file by the mission's identity, the
 * status file by the mission file's `statusFile`, the trajectory file by
 * the status file's `trajectoryFile.path`. So loading is three requests,
 * one after the other, or two before the mission's first trajectory file.
 * Reading again is one request, for the status file; the mission file or
 * the trajectory file is asked for again only when the status file names a
 * revision the page does not hold.
 *
 * Files are held and replaced together. What a page holds is always one
 * set that the library's `crossFileInconsistencies` found to agree. A read
 * that cannot give a whole such set changes nothing: the page keeps the
 * last good set, as docs/published-files.md asks of it, and reads again at
 * the next poll.
 *
 * Never backwards. A cache can serve an older copy of a file for up to its
 * lifetime. A status file that names an earlier trajectory file or mission
 * file revision than the status file held is such a copy, and changes
 * nothing; a mission file read again that is an earlier revision than the
 * one held is kept out. A mission file held that is behind the revision
 * its status file names is shown, since it is the best there is, with the
 * notice that what is shown may be out of date, until a read brings it
 * level.
 *
 * The present. A caller that knows the server's time hands it over
 * (`present`), and it goes to the library's check with the files: an
 * outcome reported at a time still to come is then a disagreement between
 * the files like any other, since a report cannot come from the future. So
 * such a set is never shown: a load fails with "the files do not agree"
 * and is tried again, and a read keeps the last good set. The present is
 * asked for after the status file has been read, since the server's time
 * comes with that answer. Without one, nothing is judged against a clock.
 */
import { crossFileInconsistencies } from "@open-launch-tracker/flight-model";
import type {
  MissionDescription,
  MissionStatus,
  MissionTrajectories,
} from "@open-launch-tracker/flight-model";
import { equalByValue } from "#lib/mission/mission-to-show.js";
import type { MissionFiles } from "#lib/mission-page/mission-from-files.js";
import { isInMissionFolder, missionFilePath } from "#lib/published/area.js";
import {
  MISSION_FILE,
  STATUS_FILE,
  TRAJECTORY_FILE,
} from "#lib/published/read-file.js";
import type {
  FileKind,
  FileRead,
  PublishedArea,
} from "#lib/published/read-file.js";

/** The kinds of file a mission is made of. */
export type MissionFileKind = Exclude<FileKind, "mission-list" | "sources">;

/** Why a mission could not be loaded, as the page tells a viewer. */
export type Problem =
  /** No mission is published under that identity. */
  | { readonly kind: "not-found" }
  /** The published area gave no answer. */
  | { readonly kind: "unreachable" }
  /** A file is not in the form its reader accepts. */
  | { readonly kind: "malformed"; readonly file: MissionFileKind }
  /** A file's version is newer than this build understands. */
  | { readonly kind: "newer-version" }
  /** The mission's files do not belong together. */
  | { readonly kind: "inconsistent" }
  /**
   * The trajectory file the status file names is not there: the status
   * file is out of date, and is read again at the next poll.
   */
  | { readonly kind: "trajectories-not-found" };

/** What came of loading a mission. */
export type LoadOutcome =
  | { readonly outcome: "loaded"; readonly files: MissionFiles }
  | { readonly outcome: "failed"; readonly problem: Problem };

/** What came of reading a held mission's files again. */
export type RefreshOutcome =
  /** Nothing the page holds has changed: nothing on screen may change. */
  | { readonly outcome: "unchanged" }
  /** A new set of files that agree, to hold in place of the last. */
  | { readonly outcome: "changed"; readonly files: MissionFiles }
  /** No whole new set could be read, so the last good one is kept. */
  | { readonly outcome: "kept"; readonly why: KeptBecause };

/** Why a read of a held mission's files kept the last good set. */
export type KeptBecause =
  /**
   * A file is newer than this build understands: only a newer copy of the
   * site can read on, so the page tells the viewer to reload, and reads
   * nothing more.
   */
  | "newer-version"
  /**
   * The status file is not there: the version of the files this build
   * reads may have been retired, so the page tells the viewer to reload.
   */
  | "status-gone"
  /** No good answer this time; what is held may be out of date. */
  | "no-good-answer";

/**
 * The present as the server tells it, in milliseconds since the Unix
 * epoch, or undefined where no answer has told it. Never this computer's
 * own clock: a clock set wrong must not make a true report look like one
 * from the future.
 */
export type Present = () => number | undefined;

/** A read that did not give its file, and what the page makes of it. */
interface Stopped {
  readonly stopped: Problem;
}

function stoppedAt(
  file: MissionFileKind,
  read: Exclude<FileRead<unknown>, { outcome: "read" }>,
  notFound: Problem,
): Stopped {
  switch (read.outcome) {
    case "not-found":
      return { stopped: notFound };
    case "unreachable":
      return { stopped: { kind: "unreachable" } };
    case "malformed":
      return { stopped: { kind: "malformed", file } };
    case "newer-version":
      return { stopped: { kind: "newer-version" } };
  }
}

/**
 * Follows a mission file to the rest of the mission's files, and checks
 * that they agree. With `held`, a file the status file still names at the
 * revision held is not asked for again.
 */
async function followMissionFile(
  area: PublishedArea,
  mission: MissionDescription,
  status: MissionStatus,
  held: MissionFiles | undefined,
  present: Present | undefined,
): Promise<MissionFiles | Stopped> {
  // A status file or trajectory file outside the mission's own folder
  // could be another mission's (area.ts): files that do not agree, and
  // nothing is asked for there.
  const { missionId } = mission;
  if (
    !isInMissionFolder(missionId, mission.statusFile) ||
    (status.trajectoryFile !== undefined &&
      !isInMissionFolder(missionId, status.trajectoryFile.path))
  ) {
    console.warn(
      `The published files of ${missionId} name a file outside its folder.`,
    );
    return { stopped: { kind: "inconsistent" } };
  }
  let trajectories: MissionTrajectories | undefined;
  const named = status.trajectoryFile;
  const heldNamed = held?.status.trajectoryFile;
  if (
    named !== undefined &&
    held?.trajectories !== undefined &&
    named.revision === heldNamed?.revision &&
    named.path === heldNamed.path
  ) {
    trajectories = held.trajectories;
  } else if (named !== undefined) {
    const read = await area.read(TRAJECTORY_FILE, named.path);
    if (read.outcome !== "read") {
      return stoppedAt("trajectory", read, { kind: "trajectories-not-found" });
    }
    trajectories = read.value;
  }

  // A mission-file revision other than the one the status file names means
  // only that one of the two copies is out of date, which a cache can
  // cause for up to its lifetime: the mission file is kept, and read again
  // at the next poll. Anything else means the files do not belong together.
  const presentMs = present?.();
  const disagreements = crossFileInconsistencies({
    mission,
    status,
    ...(trajectories === undefined ? {} : { trajectories }),
    ...(held === undefined ? {} : { previousStatus: held.status }),
    ...(presentMs === undefined ? {} : { presentMs }),
  }).filter(({ path }) => path !== "statusFile.missionFileRevision");
  if (disagreements.length > 0) {
    // For whoever looks into it; the page says only that they disagree.
    console.warn(
      `The published files of ${mission.missionId} do not agree.`,
      disagreements,
    );
    return { stopped: { kind: "inconsistent" } };
  }
  return { mission, status, trajectories };
}

/**
 * Loads the mission with the given identity: its mission file, then its
 * status file, then the trajectory file that names. `present` gives the
 * server's time, where it is known, for the check of the files.
 */
export async function loadMission(
  area: PublishedArea,
  missionId: string,
  present?: Present,
): Promise<LoadOutcome> {
  const failed = ({ stopped }: Stopped): LoadOutcome => ({
    outcome: "failed",
    problem: stopped,
  });
  const missionRead = await area.read(MISSION_FILE, missionFilePath(missionId));
  if (missionRead.outcome !== "read") {
    return failed(stoppedAt("mission", missionRead, { kind: "not-found" }));
  }
  const mission = missionRead.value;
  // The file at a mission's address must describe that mission, and name a
  // status file in its own folder.
  if (
    mission.missionId !== missionId ||
    !isInMissionFolder(missionId, mission.statusFile)
  ) {
    return failed({ stopped: { kind: "inconsistent" } });
  }
  const statusRead = await area.read(STATUS_FILE, mission.statusFile);
  if (statusRead.outcome !== "read") {
    // A mission file that names a status file which is not there.
    return failed(stoppedAt("status", statusRead, { kind: "inconsistent" }));
  }
  const files = await followMissionFile(
    area,
    mission,
    statusRead.value,
    undefined,
    present,
  );
  return "stopped" in files ? failed(files) : { outcome: "loaded", files };
}

/** What came of reading a held mission's status file again. */
export type StatusReadOutcome =
  /** The same status file as the latest read. */
  | { readonly outcome: "unchanged" }
  | { readonly outcome: "kept"; readonly why: KeptBecause }
  /** A newer status file. */
  | { readonly outcome: "read"; readonly status: MissionStatus };

/**
 * Reads a held mission's status file again, against `latest`, the newest
 * status file read before, which is the held files' own unless a page has
 * held an update back (mission-update.ts).
 */
export async function readStatusAgain(
  area: PublishedArea,
  held: MissionFiles,
  latest: MissionStatus = held.status,
): Promise<StatusReadOutcome> {
  const statusRead = await area.read(STATUS_FILE, held.mission.statusFile);
  if (statusRead.outcome === "not-found") {
    // The status file is gone: this version of the files may be retired.
    return { outcome: "kept", why: "status-gone" };
  }
  if (statusRead.outcome !== "read") {
    return keptFor(stoppedAt("status", statusRead, { kind: "unreachable" }));
  }
  const status = statusRead.value;
  if (namesEarlierRevision(status, latest)) {
    // A cache's older copy: what is held is newer.
    return { outcome: "kept", why: "no-good-answer" };
  }
  return equalByValue(status, latest)
    ? { outcome: "unchanged" }
    : { outcome: "read", status };
}

function keptFor({ stopped }: Stopped): {
  readonly outcome: "kept";
  readonly why: KeptBecause;
} {
  return {
    outcome: "kept",
    why: stopped.kind === "newer-version" ? "newer-version" : "no-good-answer",
  };
}

/**
 * Reads a held mission's files again: the status file, and then only what
 * it says has changed. `present` is as for {@link loadMission}.
 */
export async function refreshMission(
  area: PublishedArea,
  held: MissionFiles,
  present?: Present,
): Promise<RefreshOutcome> {
  const statusRead = await readStatusAgain(area, held);
  if (statusRead.outcome === "kept") return statusRead;
  // The usual poll: the same status file, and nothing waiting to be read.
  if (
    statusRead.outcome === "unchanged" &&
    held.status.missionFileRevision <= held.mission.revision
  ) {
    return { outcome: "unchanged" };
  }
  return followStatus(
    area,
    held,
    statusRead.outcome === "read" ? statusRead.status : held.status,
    present,
  );
}

/**
 * Reads a held mission's mission file again, for a later revision than
 * `known`: that file, where it came; "newer-version" where the file is
 * newer than this build understands; and otherwise undefined, as for a
 * cache's older copy, to be tried again at a later read.
 */
export async function readMissionFileAgain(
  area: PublishedArea,
  known: MissionDescription,
): Promise<MissionDescription | "newer-version" | undefined> {
  const read = await area.read(MISSION_FILE, missionFilePath(known.missionId));
  if (read.outcome === "newer-version") return "newer-version";
  return read.outcome === "read" &&
    read.value.missionId === known.missionId &&
    read.value.revision > known.revision
    ? read.value
    : undefined;
}

/**
 * Reads what a status file names that the held files are not: the mission
 * file, the trajectory file, or both, and checks the whole set. `newest`
 * is a mission file already read since the held one, if any.
 */
export async function followStatus(
  area: PublishedArea,
  held: MissionFiles,
  status: MissionStatus,
  present?: Present,
  newest: MissionDescription = held.mission,
): Promise<RefreshOutcome> {
  // The mission file is read again when the status file names a later
  // revision than the copy held, including a copy that was already behind
  // when it was read. A status file naming an earlier one is itself behind.
  let mission = newest;
  if (status.missionFileRevision > mission.revision) {
    const missionRead = await area.read(
      MISSION_FILE,
      missionFilePath(mission.missionId),
    );
    if (missionRead.outcome !== "read") {
      return keptFor(
        stoppedAt("mission", missionRead, { kind: "unreachable" }),
      );
    }
    if (missionRead.value.missionId !== mission.missionId) {
      return keptFor({ stopped: { kind: "inconsistent" } });
    }
    // A cache may serve an earlier revision than the one held; keep ours.
    if (missionRead.value.revision >= mission.revision) {
      mission = equalByValue(missionRead.value, mission)
        ? mission
        : missionRead.value;
    }
  }

  const files = await followMissionFile(area, mission, status, held, present);
  if ("stopped" in files) return keptFor(files);
  return files.mission === held.mission &&
    files.trajectories === held.trajectories &&
    equalByValue(files.status, held.status)
    ? { outcome: "unchanged" }
    : { outcome: "changed", files };
}

/**
 * Whether a status file names an earlier revision of the trajectory file
 * or the mission file than the status file held: an older copy. A status
 * file that names no trajectory file names revision 0 of it.
 */
function namesEarlierRevision(
  status: MissionStatus,
  held: MissionStatus,
): boolean {
  return (
    status.missionFileRevision < held.missionFileRevision ||
    (status.trajectoryFile?.revision ?? 0) <
      (held.trajectoryFile?.revision ?? 0)
  );
}

/**
 * Whether the mission file held is an earlier revision than the one its
 * status file names: the page shows it, saying it may be out of date.
 */
export function missionFileBehind({ mission, status }: MissionFiles): boolean {
  return status.missionFileRevision > mission.revision;
}

/** What the page tells a viewer about the files it holds. */
export type HeldFilesNotice =
  /** Files newer than this build were met: reload for a newer copy of the site. */
  | "reload"
  /** The status file is not there any more: reloading may find it. */
  | "status-gone"
  /** Reads in a row gave no good answer. */
  | "may-be-out-of-date"
  /** The mission file held is behind the revision its status file names. */
  | "mission-file-behind"
  | undefined;

/**
 * How many reads in a row must keep the last good files before the page
 * says that what it shows may be out of date. One missed read, of a file
 * read every few seconds, is not worth telling anyone.
 */
const KEPT_READS_BEFORE_TELLING = 2;

/**
 * What the page tells the viewer about the files it holds after a read.
 * `kept` says why the last read kept them, and how many reads in a row
 * have; it is undefined after a good read.
 *
 * To reload at once, where only a newer copy of the site can read on; that
 * the status file is gone; that what is shown may be out of date, once
 * enough reads in a row have kept it, and until then whatever it told
 * before; and otherwise, after a good read, that what is shown may be out
 * of date while the mission file held is behind its status file.
 */
export function heldFilesNotice(
  held: MissionFiles,
  kept: { readonly why: KeptBecause; readonly inARow: number } | undefined,
  before: HeldFilesNotice,
): HeldFilesNotice {
  if (kept?.why === "newer-version") return "reload";
  if (kept?.why === "status-gone") return "status-gone";
  if (kept !== undefined) {
    if (kept.inARow >= KEPT_READS_BEFORE_TELLING) return "may-be-out-of-date";
    if (before !== undefined) return before;
  }
  return missionFileBehind(held) ? "mission-file-behind" : undefined;
}
