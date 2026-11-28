// The rules that join a mission's published files, which no reader can
// check alone because each reads one file. See the package README, "How the
// files refer to each other".

import type {
  MissionEvent,
  MissionTrajectories,
} from "../trajectory/trajectory";
import type {
  DisplayedEvent,
  MissionDescription,
} from "./mission-file/mission-description";
import type {
  MissionStatus,
  VehicleOutcome,
} from "./status-file/mission-status";
import { reportedTimeEndMs } from "./status-file/reported-time";

/** One way a mission's files disagree. */
export interface FileInconsistency {
  /**
   * Where, starting with the file: `missionFile`, `statusFile` or
   * `trajectoryFile`, such as `statusFile.outcomes[0].vehicleId`.
   */
  readonly path: string;
  /** What disagrees with what. */
  readonly message: string;
}

/** One mission's files, each as its reader returned it. */
export interface MissionFiles {
  readonly mission: MissionDescription;
  readonly status?: MissionStatus;
  /** The trajectory file the status file names. */
  readonly trajectories?: MissionTrajectories;
  /**
   * A status file read earlier, to check that a trajectory file's address
   * was not used again for another revision.
   */
  readonly previousStatus?: MissionStatus;
  /**
   * The present as the page knows it, in UTC milliseconds since the Unix
   * epoch: the server's time from the status file's response. Given it, an
   * outcome reported at a time still to come is reported, since a report
   * cannot come from the future; without it, that is not checked.
   */
  readonly presentMs?: number;
}

const sameVehicles = (
  first: readonly string[],
  second: readonly string[],
): boolean => {
  const firstSet = new Set(first);
  return (
    firstSet.size === new Set(second).size &&
    second.every((id) => firstSet.has(id))
  );
};

const quoted = (ids: readonly string[]): string =>
  ids.map((id) => `"${id}"`).join(", ");

/** The mission-file events of a vehicle, by name, with where each is. */
function eventsOf(
  mission: MissionDescription,
  vehicleId: string,
): Map<string, { readonly event: DisplayedEvent; readonly index: number }> {
  const byName = new Map<
    string,
    { readonly event: DisplayedEvent; readonly index: number }
  >();
  mission.events.forEach((event, index) => {
    if (event.vehicleIds.includes(vehicleId)) {
      byName.set(event.name, { event, index });
    }
  });
  return byName;
}

/** What the rules for a vehicle's outcome read, beside the outcome. */
interface OutcomeContext {
  readonly mission: MissionDescription;
  readonly trajectories: MissionTrajectories | undefined;
  readonly tZeroMs: number | undefined;
  readonly presentMs: number | undefined;
  readonly report: (path: string, message: string) => void;
}

/** The mission-clock time a vehicle's trajectory ends at, if it has points. */
function trajectoryEnd(
  trajectories: MissionTrajectories,
  vehicleId: string,
): number | undefined {
  return trajectories.trajectories
    .find((one) => one.vehicleId === vehicleId)
    ?.phases.at(-1)
    ?.points.at(-1)?.missionClockSeconds;
}

const instant = (ms: number): string => new Date(ms).toISOString();

/**
 * The rules for a reported time, of a vehicle as planned or not as
 * planned. Its span must not end at or before the end of the vehicle's
 * trajectory, since the vehicle is drawn flying until then: a report that
 * it was down sooner contradicts what the page draws. And, given the
 * present, its span must not start after it: a report cannot come from the
 * future. A loss carries no reported time; its `missionClockSeconds` is
 * where its trajectory ends, which the publisher and the page each check.
 */
function checkReportedTime(
  path: string,
  outcome: Extract<
    VehicleOutcome,
    { kind: "vehicle-as-planned" | "vehicle-not-as-planned" }
  >,
  { trajectories, tZeroMs, presentMs, report }: OutcomeContext,
): void {
  const time = outcome.reportedTime;
  if (time === undefined) return;
  const timePath = `${path}.reportedTime`;
  if (presentMs !== undefined && time.startMs > presentMs) {
    report(
      timePath,
      `starts at ${instant(time.startMs)}, after the present, ${instant(presentMs)}; a report cannot come from the future`,
    );
  }
  if (trajectories === undefined || tZeroMs === undefined) return;
  const end = trajectoryEnd(trajectories, outcome.vehicleId);
  if (end === undefined) return;
  const endMs = tZeroMs + Math.round(end * 1000);
  if (reportedTimeEndMs(time) <= endMs) {
    report(
      timePath,
      `ends at ${instant(reportedTimeEndMs(time))}, but the trajectory of "${outcome.vehicleId}" runs on to ${instant(endMs)} (${String(end)} s): the vehicle is drawn flying after it is reported to have ended`,
    );
  }
}

/**
 * The rules for how one vehicle's part ended, beyond its being one of the
 * mission's vehicles with a trajectory:
 *
 * - As planned names an event of the vehicle in the mission file that is
 *   not marked as not flown as planned, so never the end a hand correction
 *   replaced; and, with the trajectory file, that event is the last the
 *   trajectory file lists for the vehicle, and its trajectory ends at that
 *   event's time. A vehicle the trajectory file lists no event for has no
 *   planned end to reach.
 * - An outcome a hand correction reports, lost or not as planned, needs
 *   the correction in the mission file: an event of the vehicle marked not
 *   flown as planned, as every correction marks its replaced end.
 * - A reported time, as `checkReportedTime` says.
 */
function checkVehicleOutcome(
  path: string,
  outcome: VehicleOutcome,
  context: OutcomeContext,
): void {
  const { mission, trajectories, report } = context;
  const { vehicleId } = outcome;
  const events = eventsOf(mission, vehicleId);
  if (outcome.kind !== "vehicle-as-planned") {
    if (
      outcome.reportedBy === "hand-correction" &&
      ![...events.values()].some(({ event }) => event.flownState)
    ) {
      report(
        `${path}.reportedBy`,
        `is a hand correction, but the mission file marks no event of "${vehicleId}" not flown as planned, as a correction marks the end it replaced`,
      );
    }
    if (outcome.kind === "vehicle-not-as-planned") {
      checkReportedTime(path, outcome, context);
    }
    return;
  }
  const eventPath = `${path}.event`;
  const named = events.get(outcome.event);
  if (named === undefined) {
    report(
      eventPath,
      `names "${outcome.event}", which is not an event of "${vehicleId}" in the mission file`,
    );
    return;
  }
  if (named.event.flownState !== undefined) {
    report(
      eventPath,
      `names "${outcome.event}", which missionFile.events[${String(named.index)}] marks "${named.event.flownState}"; a vehicle did not reach a planned end that was not flown as planned`,
    );
    return;
  }
  if (trajectories !== undefined) {
    let last: MissionEvent | undefined;
    for (const event of trajectories.events) {
      if (
        event.vehicleIds.includes(vehicleId) &&
        (last === undefined ||
          event.missionClockSeconds >= last.missionClockSeconds)
      ) {
        last = event;
      }
    }
    if (last?.name !== outcome.event) {
      report(
        eventPath,
        last === undefined
          ? `names "${outcome.event}", but the trajectory file lists no event of "${vehicleId}", so it has no planned end to reach`
          : `names "${outcome.event}", but the last event of "${vehicleId}" in the trajectory file is "${last.name}"`,
      );
      return;
    }
    const end = trajectoryEnd(trajectories, vehicleId);
    if (
      end === undefined ||
      Math.round(end * 1000) !== Math.round(last.missionClockSeconds * 1000)
    ) {
      report(
        eventPath,
        `names "${outcome.event}", at ${String(last.missionClockSeconds)} s, but the trajectory of "${vehicleId}" ${end === undefined ? "has no points" : `ends at ${String(end)} s`}`,
      );
      return;
    }
  }
  checkReportedTime(path, outcome, context);
}

/**
 * Lists every way a mission's files disagree, in the order of the checks:
 * the status file against the mission file, the trajectory file against
 * both, and the status file against the one read before it. An empty list
 * means they agree. Each file must already have been read by its reader.
 * Takes time in proportion to the files' size.
 *
 * A mission-file revision other than the status file's means the copy of
 * the mission file is out of date: read it again. Anything else means the
 * publisher wrote files that do not belong together.
 */
export function crossFileInconsistencies(
  files: MissionFiles,
): readonly FileInconsistency[] {
  const { mission, status, trajectories, previousStatus, presentMs } = files;
  const found: FileInconsistency[] = [];
  const report = (path: string, message: string): void => {
    found.push({ path, message });
  };
  // Ids are data, and "__proto__" is an accepted one, so every index is a
  // Map, never a plain object.
  const vehicleKinds = new Map(
    mission.vehicles.map((vehicle) => [vehicle.id, vehicle.kind]),
  );
  const trajectoryIds = new Set(
    trajectories?.trajectories.map(({ vehicleId }) => vehicleId),
  );
  const checkVehicle = (path: string, vehicleId: string): void => {
    if (!vehicleKinds.has(vehicleId)) {
      report(path, `names "${vehicleId}", not a vehicle of the mission file`);
    } else if (trajectories !== undefined && !trajectoryIds.has(vehicleId)) {
      report(
        path,
        `names "${vehicleId}", which the trajectory file has no trajectory for`,
      );
    }
  };

  if (status !== undefined) {
    if (status.missionFileRevision !== mission.revision) {
      report(
        "statusFile.missionFileRevision",
        `is ${String(status.missionFileRevision)}, but the mission file is revision ${String(mission.revision)}`,
      );
    }
    status.outcomes.forEach((outcome, index) => {
      if (
        outcome.kind === "vehicle-lost" ||
        outcome.kind === "vehicle-as-planned" ||
        outcome.kind === "vehicle-not-as-planned"
      ) {
        const path = `statusFile.outcomes[${String(index)}]`;
        const before = found.length;
        checkVehicle(`${path}.vehicleId`, outcome.vehicleId);
        if (found.length === before) {
          checkVehicleOutcome(path, outcome, {
            mission,
            trajectories,
            tZeroMs: status.tZeroMs,
            presentMs,
            report,
          });
        }
      }
    });
    status.trajectoryFile?.upgraded.forEach(({ vehicleId }, index) => {
      checkVehicle(
        `statusFile.trajectoryFile.upgraded[${String(index)}].vehicleId`,
        vehicleId,
      );
    });
    if (status.trajectoryFile?.path === mission.statusFile) {
      report(
        "statusFile.trajectoryFile.path",
        "is the status file's own address, the mission file's statusFile",
      );
    }
  }

  if (trajectories !== undefined) {
    trajectories.trajectories.forEach(({ vehicleId }, index) => {
      const path = `trajectoryFile.trajectories[${String(index)}].vehicleId`;
      const kind = vehicleKinds.get(vehicleId);
      if (kind === undefined) {
        report(path, `names "${vehicleId}", not a vehicle of the mission file`);
      } else if (kind === "payload-batch") {
        report(
          path,
          `names "${vehicleId}", a payload batch, which has no trajectory`,
        );
      }
    });
    // A vehicle's events have distinct names in both files, so an event's
    // name and its first vehicle find it.
    const missionEvents = new Map<string, Map<string, number>>();
    mission.events.forEach((event, index) => {
      for (const vehicleId of event.vehicleIds) {
        let byName = missionEvents.get(vehicleId);
        if (byName === undefined) {
          byName = new Map();
          missionEvents.set(vehicleId, byName);
        }
        byName.set(event.name, index);
      }
    });
    const listed = new Set<number>();
    trajectories.events.forEach((event, index) => {
      const path = `trajectoryFile.events[${String(index)}]`;
      const first = event.vehicleIds[0] ?? "";
      const missionIndex = missionEvents.get(first)?.get(event.name);
      const match: DisplayedEvent | undefined =
        missionIndex === undefined ? undefined : mission.events[missionIndex];
      if (missionIndex === undefined || match === undefined) {
        report(
          path,
          `"${event.name}" for "${first}" is not in the mission file`,
        );
        return;
      }
      listed.add(missionIndex);
      const missionPath = `missionFile.events[${String(missionIndex)}]`;
      if (!sameVehicles(match.vehicleIds, event.vehicleIds)) {
        report(
          path,
          `"${event.name}" concerns ${quoted(event.vehicleIds)}, but ${missionPath} concerns ${quoted(match.vehicleIds)}`,
        );
      }
      if (match.missionClockSeconds !== undefined) {
        report(
          `${missionPath}.missionClockSeconds`,
          `gives a time for "${event.name}", which the trajectory file lists with its own`,
        );
      }
    });
    mission.events.forEach((event, index) => {
      if (event.missionClockSeconds === undefined && !listed.has(index)) {
        report(
          `missionFile.events[${String(index)}]`,
          `gives no time for "${event.name}", which the trajectory file does not list`,
        );
      }
    });
  }

  const current = status?.trajectoryFile;
  const previous = previousStatus?.trajectoryFile;
  if (current !== undefined && previous !== undefined) {
    if (
      current.path === previous.path &&
      current.revision !== previous.revision
    ) {
      report(
        "statusFile.trajectoryFile.path",
        `was revision ${String(previous.revision)} and is now revision ${String(current.revision)}; an address is never used for other content`,
      );
    }
    if (
      current.revision === previous.revision &&
      current.path !== previous.path
    ) {
      report(
        "statusFile.trajectoryFile.path",
        `was "${previous.path}" for revision ${String(current.revision)} and is now "${current.path}"`,
      );
    }
  }
  return found;
}
