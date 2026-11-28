// Where the publisher puts each file in the published area, relative to its
// root, in the layout the site reads (packages/site/README.md, "Where the
// published files are"): the mission list and each mission file at fixed
// places, and everything else of a mission within its own folder.

/** The mission list's path. */
export const MISSION_LIST_PATH = "missions.json";

/** A mission's mission file: a fixed place, found from its identity alone. */
export function missionFilePath(missionId: string): string {
  return `missions/${missionId}/mission.json`;
}

/** A mission's status file, which its mission file names. */
export function statusFilePath(missionId: string): string {
  return `missions/${missionId}/status.json`;
}

/**
 * A trajectory file's path, which its status file names: its revision, as
 * the package README recommends, and a digest of its text. The digest is
 * what keeps an address from ever being used again for different content:
 * two publishers, or two builds, that each number their first file 1 still
 * write different trajectories to different addresses.
 */
export function trajectoryFilePath(
  missionId: string,
  revision: number,
  text: string,
): string {
  return `missions/${missionId}/trajectories-${String(revision)}-${contentDigest(text)}.json`;
}

/**
 * A digest of a text, as 14 hexadecimal digits: cyrb53, a 53-bit hash of
 * the text's UTF-16 code units placed in the public domain by its author
 * (https://github.com/bryc/code/blob/master/jshash/experimental/cyrb53.js).
 *
 * Two different texts share a digest with a chance of about 1 in 2⁵³, or
 * 1 in 9 × 10¹⁵. Among n different texts the chance that any two share one
 * is about n² / 2⁵⁴: for a hundred thousand files about 1 in 1.8 million,
 * for a thousand about 1 in 1.8 × 10¹⁰. Only files at the same path but for
 * the digest can collide, so only trajectory files of one mission at one
 * revision: for the static build, which publishes every one at revision 1,
 * the different trajectories a mission is ever built with, which is tens,
 * not thousands.
 *
 * A collision would put two different contents at one address, which the
 * format forbids: a browser or cache holding the earlier file would keep
 * showing it as current, since an address is never fetched again for new
 * content. At these odds that is accepted rather than prevented. It is not
 * cryptographic, so it can be forced on purpose, but only by someone who
 * can write the data folder, who can publish anything anyway. A publisher
 * that keeps its history, as the Convex publisher does, can rule it out by never
 * reusing a revision, or by checking a new path against those it has
 * published.
 */
export function contentDigest(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const digest = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return digest.toString(16).padStart(14, "0");
}
