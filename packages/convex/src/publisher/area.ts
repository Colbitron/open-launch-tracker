/**
 * Where a published file goes in the bucket: the published area's folder,
 * named for the major version of the files, and in it the file's path,
 * the layout the site reads (packages/site/README.md, "Where the
 * published files are"). This publisher writes version 1, so `v1/`.
 */
import {
  MISSION_FILE_VERSION,
  MISSION_LIST_VERSION,
  SOURCES_FILE_VERSION,
  STATUS_FILE_VERSION,
  TRAJECTORY_FILE_VERSION,
} from "@open-launch-tracker/flight-model";

/**
 * The published area's folder, such as `v1`. The five formats, the
 * sources file's among them, share one folder; if their versions ever
 * differ, nothing can be published to it, so this throws, as the site's
 * build stops.
 */
export function publishedAreaFolder(): string {
  const versions = new Set([
    TRAJECTORY_FILE_VERSION,
    MISSION_FILE_VERSION,
    STATUS_FILE_VERSION,
    MISSION_LIST_VERSION,
    SOURCES_FILE_VERSION,
  ]);
  const [version] = versions;
  if (versions.size !== 1 || version === undefined) {
    throw new Error(
      "the five published formats have different versions, so they no longer share one folder of the published area",
    );
  }
  return `v${String(version)}`;
}

/** The bucket key of a file at `path` within the published area. */
export function bucketKey(path: string): string {
  return `${publishedAreaFolder()}/${path}`;
}
