/**
 * The reader for CelesTrak's orbit data in JSON, the step that turns its
 * CSV into the same records, and the perigee and apogee altitudes derived
 * from an element set. The reader takes the parsed records and returns the
 * typed element sets, the shape differences, or that the input is
 * unusable. The CelesTrak job's rules are in orbit-data-job.ts and
 * requests.ts; its Convex functions are convex/celestrak.ts and
 * convex/celestrakRecords.ts.
 */
export type { ReadResult, ShapeDifference } from "../read-result";
export {
  MAX_MEAN_MOTION_REV_PER_DAY,
  MIN_MEAN_MOTION_REV_PER_DAY,
  twoBodyApsisAltitudesM,
} from "./apsis-altitudes";
export { csvRecords, type CsvRecords } from "./csv";
export {
  readCelesTrakOrbitData,
  type CelesTrakFile,
  type ElementSet,
  type ElementSetFields,
  type OfficialElementSet,
  type SupplementalElementSet,
} from "./orbit-data";
export {
  launchWithMeasuredOrbitOf,
  measuredOrbitDocument,
  spacexLinkOfLaunch,
  type StoredMeasuredOrbit,
  type StoredOrbitMeasurement,
} from "./measured-orbit";
