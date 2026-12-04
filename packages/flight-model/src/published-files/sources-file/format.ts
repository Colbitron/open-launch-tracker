// The published sources file, version 1: when each source last answered,
// for the status page (docs/spec/site.md, "Pages"; docs/spec/live-mode.md,
// "Source state"). docs/published-files.md documents it for readers without
// this code ("The sources file"); change both together. The version policy
// is the other files': a reader ignores keys it does not know, so adding a
// key keeps the version, and any change that would make a version-1 reader
// misread a file raises it.

import type { SourceId } from "../status-file/mission-status";

export const SOURCES_FILE_FORMAT = "open-launch-tracker-sources";
export const SOURCES_FILE_VERSION = 1;

/** One source's entry. At least one key is present. */
export interface SourceEntryJson {
  /** An ISO 8601 UTC date-time: when the source last gave an answer that read. */
  readonly lastAnswered?: string;
  /**
   * An ISO 8601 UTC date-time: when its job last ran and found nothing to
   * ask, for a job that asks only when something is due (CelesTrak's, once
   * for each launch; Horizons', only while its mission is Active).
   */
  readonly lastNothingToAsk?: string;
  /** Present, and `true`, while the source's newest answer changed shape. */
  readonly shapeChanged?: true;
}

export interface SourcesFileJson {
  readonly format: typeof SOURCES_FILE_FORMAT;
  readonly version: typeof SOURCES_FILE_VERSION;
  /** Keyed by source; a source with no entry has had nothing recorded. */
  readonly sources: Readonly<Partial<Record<SourceId, SourceEntryJson>>>;
}
