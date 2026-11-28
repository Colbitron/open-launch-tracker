/**
 * Each trajectory's digest, from a trajectory file's text read back with
 * the library's reader, so that two files compare by what they publish,
 * after its rounding, and a trajectory changed only below it is not
 * counted as upgraded; and what each was built from (`VehicleBasis`),
 * which tells whether a changed one is upgraded. The hash is passed in:
 * Convex's runtime gives SHA-256 through Web Crypto, which this folder's
 * types leave out.
 */
import {
  parseTrajectoryFile,
  type MissionListEntry,
  type MissionToPublish,
} from "@open-launch-tracker/flight-model";
import type {
  ListedMission,
  VehicleBasis,
  VehicleDigest,
} from "./stored-values";

/** What a mission list lists, as far as mission settings bear on it: each mission's id and lifecycle state, ordered by id. */
export function listedOf(
  entries: readonly Pick<MissionListEntry, "missionId" | "lifecycleState">[],
): ListedMission[] {
  return entries
    .map(({ missionId, lifecycleState }) => ({ missionId, lifecycleState }))
    .toSorted((a, b) =>
      a.missionId < b.missionId ? -1 : a.missionId > b.missionId ? 1 : 0,
    );
}

/**
 * The SHA-256 of what a mission list lists (`listedOf`), a list's
 * `listedSha256`: two contents with the same one give every mission the
 * same lifecycle state, whatever order the entries come in. It is taken of
 * a list already serialized, which the library's reader refuses with a
 * second entry for a mission, so each mission is in it once.
 */
export async function listedSha256(
  entries: readonly Pick<MissionListEntry, "missionId" | "lifecycleState">[],
  sha256Hex: (text: string) => Promise<string>,
): Promise<string> {
  return await sha256Hex(JSON.stringify(listedOf(entries)));
}

export async function vehicleDigests(
  trajectoryFileText: string,
  sha256Hex: (text: string) => Promise<string>,
  /** What the file was built from: its plan and display. */
  input: Pick<MissionToPublish, "plan" | "display">,
): Promise<VehicleDigest[]> {
  const { trajectories } = parseTrajectoryFile(trajectoryFileText);
  return await Promise.all(
    trajectories.map(async (trajectory) => {
      const { vehicleId } = trajectory;
      // A loop, not Math.min over a spread: a trajectory has thousands of points.
      let fromS = Infinity;
      let untilS = -Infinity;
      for (const { points } of trajectory.phases) {
        for (const { label, missionClockSeconds } of points) {
          if (label.kind !== "Tracked") continue;
          fromS = Math.min(fromS, missionClockSeconds);
          untilS = Math.max(untilS, missionClockSeconds);
        }
      }
      const vehicle = input.plan.vehicles.find(({ id }) => id === vehicleId);
      const corrections = input.plan.handCorrections.filter(
        (correction) => correction.vehicleId === vehicleId,
      );
      const basis: VehicleBasis = {
        tracked: fromS > untilS ? null : { fromS, untilS },
        measuredOrbit:
          input.display.orbitFromMeasurement !== undefined &&
          vehicle?.plannedEnd?.kind === "orbit",
        correction:
          corrections.length === 0
            ? null
            : await sha256Hex(JSON.stringify(corrections)),
      };
      return {
        vehicleId,
        sha256: await sha256Hex(JSON.stringify(trajectory)),
        basis,
      };
    }),
  );
}
