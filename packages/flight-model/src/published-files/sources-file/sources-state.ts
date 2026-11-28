import type { SourceId } from "../status-file/mission-status";

/**
 * What the publisher knows of one source, as the status page uses it to
 * say how the source stands ("SpaceX timing: OK, updated 4 sec ago").
 * Times are UTC milliseconds since the Unix epoch.
 */
export interface SourceRecord {
  /**
   * When the source last gave an answer that read, as a mission's status
   * file says it in `sourcesLastAnswered`. Absent while none has been
   * recorded.
   */
  readonly lastAnsweredMs?: number;
  /**
   * When its job last ran and found nothing to ask. A job that asks only
   * when something is due, such as CelesTrak's, once for each launch, has
   * missed no read by staying silent, so the page judges it from the later
   * of this and its last answer. Absent for every other source.
   */
  readonly lastNothingToAskMs?: number;
  /**
   * True while the source's newest answer had changed shape, so that its
   * last good data is what the site shows (data-sources.md, "Rules for
   * every source": "show the change on the status page").
   */
  readonly shapeChanged?: boolean;
}

/** Every source's record; a source with none has had nothing recorded. */
export interface SourcesState {
  readonly sources: Readonly<Partial<Record<SourceId, SourceRecord>>>;
}
