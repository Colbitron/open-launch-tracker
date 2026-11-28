/**
 * Where each SpaceX file is fetched from and how long and how large an
 * answer may be. The paths are those in "SpaceX website files" in
 * docs/spec/data-sources.md; the origin is a deployment setting.
 */
import type { ShapeDifference } from "../read-result";
import { spaceXFileNames, type SpaceXFile } from "./spacex-file";

export interface RequestLimits {
  /** The whole request, body included, must finish within this. */
  timeoutMs: number;
  /** A body larger than this is not read: the answer is unusable. */
  maxBytes: number;
}

const MIB = 1024 * 1024;

/**
 * Limits chosen from the sizes seen on 2026-11-14 (README, "What is
 * stored"), with room for growth but below what one action can parse in
 * Convex's 64 MiB of memory.
 */
export const requestLimits: Readonly<Record<SpaceXFile, RequestLimits>> = {
  // 2,849,666 bytes with 743 missions on 2026-11-14.
  missionList: { timeoutMs: 30_000, maxBytes: 8 * MIB },
  // 16.5 KB for Flight 15.
  missionDetail: { timeoutMs: 15_000, maxBytes: 1 * MIB },
  // 2 KB with four missions. Read in the last three seconds, so it must
  // answer quickly or not at all.
  countdown: { timeoutMs: 10_000, maxBytes: 1 * MIB },
  // 2 bytes when off; 2.8 KB in the one copy seen with data.
  vehicleTracker: { timeoutMs: 15_000, maxBytes: 8 * MIB },
};

const PATHS: Readonly<Record<Exclude<SpaceXFile, "missionDetail">, string>> = {
  missionList: "/api/spacex-website/launches-page-tiles",
  countdown: "/cms-assets/future_missions.json",
  vehicleTracker: "/cms-assets/starship_tracker_public.json",
};

/**
 * Why a mission's `link` cannot be put in an address, as a shape
 * difference, or `null`. `encodeURIComponent` leaves "." and ".." as they
 * are, and an address ending in them names another path on the same host.
 */
export function linkDifference(link: string): ShapeDifference | null {
  if (link !== "." && link !== "..") return null;
  const found = `the string ${JSON.stringify(link)}`;
  return {
    pattern: "link",
    firstPath: "link",
    occurrences: 1,
    expected: 'a link other than "." or ".."',
    found,
    message: `${spaceXFileNames.missionDetail}, link: expected a link other than "." or "..", found ${found}.`,
  };
}

/**
 * The address of a file. A mission's `link` is kept exactly as SpaceX gives
 * it, trailing space included, and encoded only here, where it enters the
 * address. A `link` that `linkDifference` refuses must not reach here.
 */
export function spaceXAddress(
  baseUrl: string,
  request:
    | { file: Exclude<SpaceXFile, "missionDetail"> }
    | { file: "missionDetail"; link: string },
): string {
  if (request.file === "missionDetail") {
    if (linkDifference(request.link) !== null) {
      throw new Error('A link of "." or ".." cannot be fetched.');
    }
    return `${baseUrl}/api/spacex-website/missions/${encodeURIComponent(request.link)}`;
  }
  return `${baseUrl}${PATHS[request.file]}`;
}
