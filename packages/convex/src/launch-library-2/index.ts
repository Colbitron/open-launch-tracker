/**
 * The reader for Launch Library 2's launches response: it takes the parsed
 * JSON and returns the typed launches, the shape differences, or that the
 * input is unusable. Fetching, storage, schedules and alerts are built
 * elsewhere.
 */
export type { ReadResult, ShapeDifference } from "../read-result";
export {
  readLaunchLibrary2Launches,
  type LandingLocation,
  type LaunchLibrary2AbbreviatedTerm,
  type LaunchLibrary2File,
  type LaunchLibrary2Launch,
  type LaunchLibrary2LaunchesPage,
  type LaunchLibrary2Stage,
  type LaunchLibrary2Term,
  type StageLanding,
} from "./launches";
