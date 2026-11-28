/**
 * Readers for SpaceX's website files: each takes a file's parsed JSON and
 * returns the typed record, the shape differences, or that the input is
 * unusable. Fetching, storage, schedules and alerts are built elsewhere.
 */
export { readCountdown, type CountdownEntry } from "./countdown";
export { GPS_MINUS_UTC_SECONDS, gpsSecondsToUtcMs } from "./gps-time";
export {
  readMissionDetail,
  type MissionDetail,
  type TimelineEntry,
  type Webcast,
} from "./mission-detail";
export { readMissionList, type MissionListEntry } from "./mission-list";
export type { ReadResult, ShapeDifference } from "../read-result";
export { spaceXFileNames, type SpaceXFile } from "./spacex-file";
export {
  readVehicleTracker,
  type CurrentTrackerSample,
  type TrackerVehicle,
  type TrackerSample,
  type VehicleTracker,
} from "./vehicle-tracker";
