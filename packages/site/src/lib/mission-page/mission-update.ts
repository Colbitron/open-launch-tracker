/**
 * Mission updates held back on the mission page (docs/spec/site.md,
 * "Mission updates"), as plain functions.
 *
 * An update is a status file that names a trajectory file or mission
 * file revision newer than the files on show. The two files are one
 * update: downloaded, shown and held back together. The status file itself
 * is never held back. It is applied at every read to the files on show
 * (`withStatus`), so T-zero, holds, the lifecycle state and reported
 * outcomes are always the newest, unless the files on show cannot be shown
 * honestly with it: then the update is shown at once
 * (`mustShowAtOnce`), whatever the viewer chose.
 *
 * The notice's states and what each event leads to are
 * `updateNoticeAfter`; mission-loader.svelte.ts joins them to the reads,
 * and the page to the viewer and the clock.
 */
import { crossFileInconsistencies } from "@open-launch-tracker/flight-model";
import type {
  MissionDescription,
  MissionStatus,
} from "@open-launch-tracker/flight-model";
import { equalByValue } from "#lib/mission/mission-to-show.js";
import {
  planMissionVehicles,
  vehiclePositionAt,
} from "#lib/mission/vehicle-position.js";
import {
  missionFromFiles,
  replaySpan,
} from "#lib/mission-page/mission-from-files.js";
import type { MissionFiles } from "#lib/mission-page/mission-from-files.js";

/** Why an update is shown at once, whatever the viewer chose. */
export type ShownAtOnceBecause =
  /** These vehicles are newly reported lost. */
  | { readonly kind: "lost"; readonly vehicleIds: readonly string[] }
  /** These vehicles are newly reported not to have got to their planned end. */
  | { readonly kind: "report"; readonly vehicleIds: readonly string[] }
  /** The files on show cannot be shown honestly with the new status file. */
  | { readonly kind: "cannot-show" };

/**
 * The files on show with a newer status file: its every fact, but naming
 * the trajectory file and mission file revision on show, so that what is
 * shown is one set and nothing says it is behind.
 */
export function withStatus(
  files: MissionFiles,
  status: MissionStatus,
): MissionFiles {
  if (status === files.status) return files;
  const rest = Object.fromEntries(
    Object.entries(status).filter(([key]) => key !== "trajectoryFile"),
  ) as Omit<MissionStatus, "trajectoryFile">;
  const named = files.status.trajectoryFile;
  return {
    mission: files.mission,
    trajectories: files.trajectories,
    status: {
      ...rest,
      missionFileRevision: files.status.missionFileRevision,
      ...(named === undefined ? {} : { trajectoryFile: named }),
    },
  };
}

/**
 * Whether there are files newer than these to download: `mission`, the
 * newest mission file read, is a later revision, or the status file names
 * a later trajectory file.
 */
export function namesNewerFiles(
  status: MissionStatus,
  files: MissionFiles,
  mission: MissionDescription,
): boolean {
  return (
    mission.revision > files.mission.revision ||
    (status.trajectoryFile?.revision ?? 0) >
      (files.status.trajectoryFile?.revision ?? 0)
  );
}

/**
 * Whether a set of files disagree, by the library's check, as the loader
 * checks them (load-mission.ts): a mission file behind its status file
 * is only an older copy.
 */
export function filesDisagree(
  files: MissionFiles,
  presentMs: number | undefined,
): boolean {
  return crossFileInconsistencies({
    mission: files.mission,
    status: files.status,
    ...(files.trajectories === undefined
      ? {}
      : { trajectories: files.trajectories }),
    ...(presentMs === undefined ? {} : { presentMs }),
  }).some(({ path }) => path !== "statusFile.missionFileRevision");
}

/**
 * The vehicles reported lost, or else reported not to have got to their
 * planned end, by a status file or a mission file.
 */
function reported(
  status: MissionStatus,
  mission: MissionDescription,
  lost: boolean,
): Set<string> {
  return new Set([
    ...status.outcomes.flatMap((outcome) =>
      outcome.kind === (lost ? "vehicle-lost" : "vehicle-not-as-planned")
        ? [outcome.vehicleId]
        : [],
    ),
    ...(lost
      ? []
      : (mission.reportedNotSuccessful ?? []).map(
          ({ vehicleId }) => vehicleId,
        )),
  ]);
}

/** The vehicles in `after` and not in `before`, in `after`'s order. */
function added(before: Set<string>, after: Set<string>): string[] {
  return [...after].filter((vehicleId) => !before.has(vehicleId));
}

/**
 * Whether an update must be shown at once, and why: the one place that
 * decides it. `onShow` is what is shown now, with the status file applied
 * last; `status` is the status file just read, and `mission` the newest
 * mission file read; `presentMs` is the latest the server's time can be,
 * where known.
 *
 * At once, where a vehicle is newly reported lost, or not to have got to
 * its planned end, and wherever the files on show can no longer be shown
 * honestly with the new status file: the files disagree with it, or no
 * mission can be made of them where one was.
 */
export function mustShowAtOnce(
  onShow: MissionFiles,
  status: MissionStatus,
  mission: MissionDescription,
  presentMs?: number,
): ShownAtOnceBecause | undefined {
  for (const lost of [true, false]) {
    const vehicleIds = added(
      reported(onShow.status, onShow.mission, lost),
      reported(status, mission, lost),
    );
    if (vehicleIds.length > 0) {
      return { kind: lost ? "lost" : "report", vehicleIds };
    }
  }
  const next = withStatus(onShow, status);
  if (filesDisagree(next, presentMs)) return { kind: "cannot-show" };
  if (
    missionFromFiles(onShow).show === "mission" &&
    missionFromFiles(next).show !== "mission"
  ) {
    return { kind: "cannot-show" };
  }
  return undefined;
}

/** Where the notice stands (docs/spec/site.md, "Mission updates"). */
export type UpdateNotice =
  | { readonly state: "none" }
  /**
   * An update is being downloaded. `asked`: the viewer asked for it, so it
   * is said at once and shown when it arrives.
   */
  | {
      readonly state: "downloading";
      readonly asked: boolean;
      readonly forced: ShownAtOnceBecause | undefined;
    }
  /** An update is held, and waits for the countdown or the viewer. */
  | { readonly state: "ready" }
  /** An update was just shown. */
  | {
      readonly state: "shown";
      readonly forced: ShownAtOnceBecause | undefined;
    }
  /** The viewer chose "Not now". */
  | { readonly state: "waiting" }
  /** The download failed; the loader keeps trying. */
  | {
      readonly state: "failed";
      readonly asked: boolean;
      readonly forced: ShownAtOnceBecause | undefined;
    };

export const NO_UPDATE: UpdateNotice = { state: "none" };

/** What happened. */
export type UpdateEvent =
  /**
   * A status file was read. `newer`: it names files newer than those
   * downloaded. `held`: downloaded files newer than those on show are held.
   * `forced`: `mustShowAtOnce`.
   */
  | {
      readonly kind: "read";
      readonly newer: boolean;
      readonly held: boolean;
      readonly forced: ShownAtOnceBecause | undefined;
    }
  | { readonly kind: "downloaded" }
  | { readonly kind: "download-failed" }
  | { readonly kind: "not-now" }
  /** "Show it now" or "Try again"; `newer` and `held` as for a read. */
  | {
      readonly kind: "show-now";
      readonly newer: boolean;
      readonly held: boolean;
    }
  | { readonly kind: "countdown-over" }
  /** The shown notice's time is up. */
  | { readonly kind: "gone" };

/**
 * What the loader does: download the newest files, show those held, or
 * give up the download in hand.
 */
export type UpdateAct = "download" | "apply" | "abort" | undefined;

const stay = (notice: UpdateNotice) => ({ notice, act: undefined });

/** The notice after an event, and what the loader is to do. */
export function updateNoticeAfter(
  notice: UpdateNotice,
  event: UpdateEvent,
): { readonly notice: UpdateNotice; readonly act: UpdateAct } {
  switch (event.kind) {
    case "read": {
      const { newer, held, forced } = event;
      if (!newer && !held) return stay(notice);
      if (forced !== undefined) {
        return newer
          ? {
              notice: { state: "downloading", asked: false, forced },
              act: "download",
            }
          : { notice: { state: "shown", forced }, act: "apply" };
      }
      // Later updates do not ask again, and change nothing on screen.
      if (notice.state === "waiting") return stay(notice);
      if (!newer) return stay(notice);
      if (notice.state === "none" || notice.state === "shown") {
        return held
          ? { notice: { state: "ready" }, act: "download" }
          : {
              notice: { state: "downloading", asked: false, forced: undefined },
              act: "download",
            };
      }
      return { notice, act: "download" };
    }
    case "downloaded":
      if (
        (notice.state === "downloading" || notice.state === "failed") &&
        (notice.asked || notice.forced !== undefined)
      ) {
        return {
          notice: { state: "shown", forced: notice.forced },
          act: "apply",
        };
      }
      // Also where an earlier update was shown while this one came, so
      // that it is never left held with nothing to offer it.
      return notice.state === "waiting"
        ? stay(notice)
        : stay({ state: "ready" });
    case "download-failed":
      return notice.state === "downloading"
        ? stay({ state: "failed", asked: notice.asked, forced: notice.forced })
        : stay(notice);
    case "not-now":
      if (notice.state === "downloading" && notice.forced === undefined) {
        return { notice: { state: "waiting" }, act: "abort" };
      }
      return notice.state === "ready"
        ? stay({ state: "waiting" })
        : stay(notice);
    case "show-now":
      if (
        notice.state !== "ready" &&
        notice.state !== "waiting" &&
        notice.state !== "failed"
      ) {
        return stay(notice);
      }
      if (event.newer) {
        return {
          notice: {
            state: "downloading",
            asked: notice.state !== "failed" || notice.asked,
            forced: notice.state === "failed" ? notice.forced : undefined,
          },
          act: "download",
        };
      }
      return event.held
        ? { notice: { state: "shown", forced: undefined }, act: "apply" }
        : stay(NO_UPDATE);
    case "countdown-over":
      return notice.state === "ready"
        ? { notice: { state: "shown", forced: undefined }, act: "apply" }
        : stay(notice);
    case "gone":
      return notice.state === "shown" ? stay(NO_UPDATE) : stay(notice);
  }
}

/** How long a ready update waits for a live viewer, in seconds. */
export const COUNTDOWN_S = 20;

/** How the viewer is viewing the mission, where it has a mission clock. */
export type Viewing = "live" | "replay" | "preview";

/**
 * Whether the countdown to showing a ready update runs: only while the
 * viewer is live (or the mission has no mission clock to be anywhere
 * else on), the tab is seen, and the pointer is not over the notice nor
 * the focus in it.
 */
export function countsDown(
  notice: UpdateNotice,
  conditions: {
    readonly viewing: Viewing | undefined;
    readonly seen: boolean;
    readonly hovered: boolean;
    readonly focused: boolean;
  },
): boolean {
  return (
    notice.state === "ready" &&
    (conditions.viewing === undefined || conditions.viewing === "live") &&
    conditions.seen &&
    !conditions.hovered &&
    !conditions.focused
  );
}

/** Under this a vehicle's change of position is not a move. */
const LEAST_MOVE_M = 1000;

/** What an update changes, for the notice's words. */
export interface UpdateChange {
  /** The vehicles with no position at the moment on show that get one. */
  readonly appearing: readonly string[];
  /** The vehicles with a position at the moment on show that lose it. */
  readonly leaving: readonly string[];
  /**
   * The vehicles that move at the moment on show, by at least 1 km,
   * farthest first.
   */
  readonly moved: readonly {
    readonly vehicleId: string;
    readonly name: string;
    readonly meters: number;
  }[];
  /** The trajectory file changed. */
  readonly trajectoryChanged: boolean;
  /** The replay span changed, so the view and the moment on show start over. */
  readonly startsOver: boolean;
}

/** Where a set of files has its vehicles; none before its first trajectory file. */
function plannedVehicles({ trajectories }: MissionFiles) {
  return trajectories === undefined ? [] : planMissionVehicles(trajectories);
}

/**
 * What showing `to` in place of `from` changes, at the moment on show
 * (`missionSeconds`, undefined where there is none).
 */
export function updateChange(
  from: MissionFiles,
  to: MissionFiles,
  missionSeconds: number | undefined,
): UpdateChange {
  const moved: { vehicleId: string; name: string; meters: number }[] = [];
  const appearing: string[] = [];
  const leaving: string[] = [];
  if (missionSeconds !== undefined && Number.isFinite(missionSeconds)) {
    const before = plannedVehicles(from);
    for (const positions of plannedVehicles(to)) {
      const { vehicleId } = positions.trajectory;
      const old = before.find(
        ({ trajectory }) => trajectory.vehicleId === vehicleId,
      );
      const name =
        to.mission.vehicles.find(({ id }) => id === vehicleId)?.name ??
        vehicleId;
      const a =
        old === undefined ? undefined : vehiclePositionAt(old, missionSeconds);
      const b = vehiclePositionAt(positions, missionSeconds);
      if (a === undefined || !("sample" in a)) {
        if ("sample" in b) appearing.push(name);
        continue;
      }
      if (!("sample" in b)) {
        leaving.push(name);
        continue;
      }
      const [x, y, z] = a.sample.earthFixed.positionM;
      const [u, v, w] = b.sample.earthFixed.positionM;
      const meters = Math.hypot(x - u, y - v, z - w);
      if (meters < LEAST_MOVE_M) continue;
      moved.push({ vehicleId, name, meters });
    }
  }
  moved.sort((a, b) => b.meters - a.meters);
  return {
    appearing,
    leaving,
    moved,
    trajectoryChanged:
      from.trajectories !== to.trajectories &&
      !equalByValue(from.trajectories, to.trajectories),
    startsOver: !equalByValue(
      replaySpan(from.mission, from.trajectories),
      replaySpan(to.mission, to.trajectories),
    ),
  };
}

/** A distance to two significant figures, in meters of the unit given. */
export function twoFigures(meters: number, unitM: number): number {
  const value = meters / unitM;
  if (value <= 0) return 0;
  const scale = 10 ** (Math.floor(Math.log10(value)) - 1);
  return Math.round(value / scale) * scale * unitM;
}
