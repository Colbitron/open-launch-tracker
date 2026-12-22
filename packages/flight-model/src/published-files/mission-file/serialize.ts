import { instantJson, roundedMissionClockSeconds } from "../read";
import type { MissionEventJson, MissionFileJson, VehicleJson } from "./format";
import { MISSION_FILE_FORMAT, MISSION_FILE_VERSION } from "./format";
import type {
  DisplayedEvent,
  MissionDescription,
  MissionVehicle,
} from "./mission-description";
import { parseMissionFile } from "./parse";

function vehicleJson(vehicle: MissionVehicle): VehicleJson {
  const { id, kind, name } = vehicle;
  switch (vehicle.kind) {
    case "payload":
      return {
        id,
        kind,
        name,
        followed: vehicle.followed,
        ...(vehicle.arrivesAtMs === undefined
          ? {}
          : {
              arrivesAt: instantJson(vehicle.arrivesAtMs, "arrivesAtMs"),
            }),
      };
    case "payload-batch":
      return { id, kind, name, shownAtEvent: vehicle.shownAtEvent };
    default:
      return { id, kind, name };
  }
}

function eventJson(event: DisplayedEvent): MissionEventJson {
  const { missionClockSeconds, wording, flownState } = event;
  return {
    name: event.name,
    vehicleIds: event.vehicleIds,
    ...(missionClockSeconds === undefined
      ? {}
      : {
          missionClockSeconds: roundedMissionClockSeconds(missionClockSeconds),
        }),
    ...(wording === undefined ? {} : { wording }),
    ...(flownState === undefined ? {} : { flownState }),
  };
}

/**
 * Writes a mission's description as a version-1 mission file: compact JSON,
 * with mission-clock times rounded to the millisecond.
 *
 * Throws a `MalformedTrajectoriesError` rather than write a file no reader
 * would accept, naming the path in the file, found by reading the finished
 * file back.
 */
export function serializeMissionFile(mission: MissionDescription): string {
  const {
    launchDirectionKnownOnlyAs,
    launchDirectionEstimatedAs,
    drawnOnlyToStaging,
    reportedNotSuccessful,
    orbitTakenFrom,
    orbitFromMeasurement,
    viewCenters,
    officialStream,
    stillRunByOperator,
  } = mission;
  const file: MissionFileJson = {
    format: MISSION_FILE_FORMAT,
    version: MISSION_FILE_VERSION,
    missionId: mission.missionId,
    revision: mission.revision,
    name: mission.name,
    launchSite: { name: mission.launchSite.name },
    ...(launchDirectionKnownOnlyAs === undefined
      ? {}
      : { launchDirectionKnownOnlyAs }),
    // Each present only where it says something, so that the files of
    // every mission before them are the same bytes as before they were
    // added.
    ...(launchDirectionEstimatedAs === undefined
      ? {}
      : { launchDirectionEstimatedAs }),
    ...(drawnOnlyToStaging === true ? { drawnOnlyToStaging } : {}),
    ...(reportedNotSuccessful === undefined ||
    reportedNotSuccessful.length === 0
      ? {}
      : {
          reportedNotSuccessful: reportedNotSuccessful.map(
            ({ vehicleId, reported, reportedBy }) => ({
              vehicleId,
              reported,
              reportedBy,
            }),
          ),
        }),
    ...(orbitTakenFrom === undefined
      ? {}
      : {
          orbitTakenFrom: {
            name: orbitTakenFrom.name,
            tZero: instantJson(
              orbitTakenFrom.tZeroMs,
              "orbitTakenFrom.tZeroMs",
            ),
          },
        }),
    ...(orbitFromMeasurement === undefined
      ? {}
      : {
          orbitFromMeasurement: {
            by: orbitFromMeasurement.by,
            epoch: instantJson(
              orbitFromMeasurement.epochMs,
              "orbitFromMeasurement.epochMs",
            ),
            ...(orbitFromMeasurement.figuresBy === undefined
              ? {}
              : { figuresBy: orbitFromMeasurement.figuresBy }),
          },
        }),
    ...(viewCenters === undefined || viewCenters.length === 0
      ? {}
      : { viewCenters: [...viewCenters] }),
    vehicles: mission.vehicles.map(vehicleJson),
    eventTimes: mission.eventTimes,
    events: mission.events.map(eventJson),
    generatedFromHistory: mission.generatedFromHistory,
    // Present only where false, so that a record written by hand publishes
    // the same bytes as before the key was added.
    ...(mission.reviewed ? {} : { reviewed: false }),
    ...(officialStream === undefined
      ? {}
      : { officialStream: { url: officialStream.url } }),
    ...(stillRunByOperator === undefined
      ? {}
      : {
          stillRunByOperator: {
            operatorSiteUrl: stillRunByOperator.operatorSiteUrl,
          },
        }),
    statusFile: mission.statusFile,
  };
  const text = JSON.stringify(file);
  parseMissionFile(text);
  return text;
}
