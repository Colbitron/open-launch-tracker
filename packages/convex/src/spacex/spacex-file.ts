/**
 * What the SpaceX readers share beyond the checking in `../read-result`:
 * the names of SpaceX's files and the rule for a `correlationId`.
 */
import {
  readSourceFile,
  REJECTED,
  type ReadResult,
  type Rule,
  type ShapeCheck,
} from "../read-result";

export type SpaceXFile =
  "missionList" | "missionDetail" | "countdown" | "vehicleTracker";

/** How each file is named in messages meant for the maintainer. */
export const spaceXFileNames: Readonly<Record<SpaceXFile, string>> = {
  missionList: "SpaceX mission list",
  missionDetail: "SpaceX mission detail",
  countdown: "SpaceX countdown file",
  vehicleTracker: "SpaceX vehicle tracker",
};

/** Runs a reader for one of SpaceX's files; see `readSourceFile`. */
export function readSpaceXFile<T>(
  file: SpaceXFile,
  input: unknown,
  read: (check: ShapeCheck<SpaceXFile>, input: unknown) => T,
): ReadResult<T, SpaceXFile> {
  return readSourceFile(file, spaceXFileNames[file], input, read);
}

const CORRELATION_ID = /^[0-9A-F]{64}$/;

/**
 * A `correlationId`, which joins a mission list entry to its countdown file
 * entry. All 210 in the mission list of 2026-11-14 had this form.
 */
export const correlationId: Rule<string> = {
  expected: "64 uppercase hexadecimal digits",
  accept: (value) =>
    typeof value === "string" && CORRELATION_ID.test(value) ? value : REJECTED,
  fallback: "",
};
