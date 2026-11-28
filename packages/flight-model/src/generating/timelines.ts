// SpaceX's two timelines for a mission, as its mission detail file gives
// them, and the way a generated event or report points back at one entry:
// of those, or of Launch Library 2's timeline for the launch, where SpaceX
// gives none (launch-library-2-timeline.ts).

/** The two timelines of a mission detail file, by their keys there. */
export type TimelineName = "preLaunchTimeline" | "postLaunchTimeline";

export const TIMELINE_NAMES: readonly TimelineName[] = [
  "preLaunchTimeline",
  "postLaunchTimeline",
];

/** One timeline entry exactly as SpaceX wrote it: raw strings, untrimmed. */
export interface SpaceXTimelineEntry {
  readonly id: number;
  readonly time: string;
  readonly description: string;
}

/**
 * A mission's timelines, each the `timelineEntries` of its timeline in the
 * mission detail file, in the order listed there; `null` where the file
 * has no such timeline.
 */
export interface SpaceXTimelines {
  readonly preLaunchTimeline: readonly SpaceXTimelineEntry[] | null;
  readonly postLaunchTimeline: readonly SpaceXTimelineEntry[] | null;
}

/**
 * The name the generator gives Launch Library 2's timeline for a launch,
 * its `timeline` field, read only where SpaceX's detail has no timeline.
 */
export const LAUNCH_LIBRARY_2_TIMELINE = "launchLibrary2Timeline";

/** A timeline an entry can come from: one of SpaceX's two, or Launch Library 2's. */
export type EntryTimelineName = TimelineName | typeof LAUNCH_LIBRARY_2_TIMELINE;

/**
 * Where something came from: one timeline entry, with its wording and time
 * exactly as written, as a mission record keeps them (`timeline`,
 * `entryId`, `wording`, `spacexTime`). For an entry of Launch Library 2's
 * timeline, which has no ids, `entryId` is its place in the launch's
 * `timeline` list, from 0; `wording` its type's `abbrev`; and `spacexTime`,
 * named for SpaceX's timelines, which were the only ones before, its
 * `relative_time`, as the service writes it. A record writes that one as
 * `relativeTime` instead.
 */
export interface TimelineEntryReference {
  readonly timeline: EntryTimelineName;
  readonly entryId: number;
  readonly wording: string;
  readonly spacexTime: string;
}

export function entryReference(
  timeline: TimelineName,
  entry: SpaceXTimelineEntry,
): TimelineEntryReference {
  return {
    timeline,
    entryId: entry.id,
    wording: entry.description,
    spacexTime: entry.time,
  };
}
