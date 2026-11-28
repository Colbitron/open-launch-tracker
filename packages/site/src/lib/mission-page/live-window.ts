/**
 * A mission's live window, and how often its page reads the status file
 * again (docs/spec/live-mode.md, "The live window", "How it works").
 *
 * The live window runs from one hour before T-zero until the last planned
 * event of the mission's boosters, stages and ships. The page works it out
 * from the mission's own files: T-zero from the status file, the vehicles'
 * kinds from the mission file, and each event's time from whichever file
 * gives it. An Ended mission has no live window. The glossary's Ended says
 * that the pipeline no longer refreshes it; its page still reads its status
 * file again, at the slow cadence, which is a different thing, so that a
 * page left open learns of what is published later, such as the note that
 * the operator still runs the mission. A mission in a hold is in its live window however long the hold lasts:
 * its T-zero is the one planned when the mission clock stopped, and the
 * status file is where the hold's end will be read.
 *
 * "The present" is always passed in, in milliseconds since the Unix epoch,
 * so that the caller can give the server's time (server-time.ts, which
 * works it out from the status file's responses) and nothing here reads a
 * clock.
 */
import type {
  MissionDescription,
  MissionTrajectories,
  VehicleKind,
} from "@open-launch-tracker/flight-model";
import type { MissionFiles } from "#lib/mission-page/mission-from-files.js";

/** How long before T-zero the live window opens, in seconds. */
export const OPENS_BEFORE_T_ZERO_SECONDS = 3600;

/** How long to wait between reads of the status file, in milliseconds. */
export const POLL_INTERVAL_MS = {
  /** Inside the live window. */
  inLiveWindow: 5_000,
  /** Outside it, and while a mission could not be loaded. */
  otherwise: 60_000,
} as const;

/** The kinds of vehicle whose last planned event ends the live window. */
const ENDS_LIVE_WINDOW: ReadonlySet<VehicleKind> = new Set([
  "booster",
  "upper-stage",
  "ship",
]);

/**
 * The mission-clock time at which the live window ends: the last planned
 * event of the mission's boosters, stages and ships, wherever its time is
 * given, and never before T-zero. An event planned and not flown still
 * counts: the window is set by the plan.
 */
export function liveWindowEndSeconds(
  mission: MissionDescription,
  trajectories: MissionTrajectories | undefined,
): number {
  // Ids are data, so the index is a Map, never a plain object.
  const kinds = new Map(mission.vehicles.map(({ id, kind }) => [id, kind]));
  const endsWindow = (vehicleIds: readonly string[]) =>
    vehicleIds.some((id) => {
      const kind = kinds.get(id);
      return kind !== undefined && ENDS_LIVE_WINDOW.has(kind);
    });
  let end = 0;
  for (const event of mission.events) {
    if (
      event.missionClockSeconds !== undefined &&
      endsWindow(event.vehicleIds)
    ) {
      end = Math.max(end, event.missionClockSeconds);
    }
  }
  for (const event of trajectories?.events ?? []) {
    if (endsWindow(event.vehicleIds)) {
      end = Math.max(end, event.missionClockSeconds);
    }
  }
  return end;
}

/** Whether a mission is in its live window at `presentMs`. */
export function inLiveWindow(files: MissionFiles, presentMs: number): boolean {
  const { mission, status, trajectories } = files;
  if (status.lifecycleState === "Ended") return false;
  if (status.hold !== undefined) return true;
  if (status.tZeroMs === undefined) return false;
  const seconds = (presentMs - status.tZeroMs) / 1000;
  return (
    seconds >= -OPENS_BEFORE_T_ZERO_SECONDS &&
    seconds <= liveWindowEndSeconds(mission, trajectories)
  );
}

/**
 * The next instant, after `presentMs`, at which the mission enters or
 * leaves its live window; undefined when it never will by the files held:
 * Ended, in a hold, with no T-zero, or past the window's end. What the page
 * shows of the window, such as the stream's link, changes then, whether or
 * not a read falls due.
 */
export function nextLiveWindowEdgeMs(
  files: MissionFiles,
  presentMs: number,
): number | undefined {
  const { mission, status, trajectories } = files;
  if (
    status.lifecycleState === "Ended" ||
    status.hold !== undefined ||
    status.tZeroMs === undefined
  ) {
    return undefined;
  }
  const opensMs = status.tZeroMs - OPENS_BEFORE_T_ZERO_SECONDS * 1000;
  const endsMs =
    status.tZeroMs + liveWindowEndSeconds(mission, trajectories) * 1000;
  if (presentMs < opensMs) return opensMs;
  // The window includes its last moment; it is left a millisecond after.
  if (presentMs <= endsMs) return endsMs + 1;
  return undefined;
}

/**
 * How long to wait before reading a mission's status file again: 5 seconds
 * inside its live window and 60 seconds outside it.
 */
export function pollIntervalMs(files: MissionFiles, presentMs: number): number {
  return inLiveWindow(files, presentMs)
    ? POLL_INTERVAL_MS.inLiveWindow
    : POLL_INTERVAL_MS.otherwise;
}

/** The longest wait between reads while they fail: five minutes. */
export const BACK_OFF_CEILING_MS = 300_000;

/**
 * How long to wait before the next read, after `failuresInARow` reads in a
 * row that gave no good answer, from the usual wait, `usualMs`.
 *
 * With none, the usual wait. Otherwise the wait doubles with each failure,
 * up to {@link BACK_OFF_CEILING_MS}, and is then drawn at random from its
 * upper half: every viewer of a mission meets an outage of the published
 * area together, and without the draw they would all come back together
 * too, every few seconds, while it lasts. The first good answer brings the
 * usual wait back.
 *
 * @param random A number from 0 up to 1, as `Math.random` gives.
 */
export function waitBeforeReadingMs(
  usualMs: number,
  failuresInARow: number,
  random: number,
): number {
  if (failuresInARow <= 0) return usualMs;
  const backedOffMs = Math.min(
    BACK_OFF_CEILING_MS,
    usualMs * 2 ** Math.min(failuresInARow, 30),
  );
  return backedOffMs / 2 + (backedOffMs / 2) * random;
}
