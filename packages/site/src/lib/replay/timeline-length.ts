/**
 * How long the timeline is, in CSS pixels, and so whether it scrolls.
 *
 * The timeline scrolls depending on the number of events. So its length follows the mission's events and nothing else:
 * {@link PX_PER_MOMENT} for each moment that has an event, and never less
 * than the room, which is the length the timeline has on screen. A mission
 * with few events fits the room and does not scroll at all; one with many
 * is longer than the room, and the timeline shows a part of it at a time
 * (timeline-following.ts says which part).
 *
 * The length is the same on every scale. A scale says where along the
 * length a moment stands (timeline-scale.ts), and choosing another moves
 * the marks and the thumb and never changes how far there is to scroll.
 *
 * What the length cannot promise: the room for each event is an average.
 * On a scale in proportion to time near the events, events a second or two
 * apart stay joined at any length a viewer would scroll, so the rule that
 * joins marks (timeline-marks.ts) stays as it is, and the jump buttons
 * still reach every event.
 */
import type { MissionClockSpan } from "#lib/replay/clock.js";

/**
 * How long the timeline is for each moment with an event, in CSS pixels:
 * the smallest size WCAG 2.2 lets a target be. The one number to change
 * for a longer or a shorter timeline.
 */
export const PX_PER_MOMENT = 24;

/**
 * How many times the room the events must ask for before the timeline
 * scrolls. With less, it is the room's length: a timeline that scrolls by
 * a few pixels is a nuisance, not a help.
 */
export const SCROLLS_FROM_ROOMS = 1.25;

/** The margin at each edge of the part in view, at most, in CSS pixels. */
export const MARGIN_PX = 48;

/** The share of the room the margin is where that is less. */
export const MARGIN_SHARE_OF_ROOM = 1 / 8;

interface EventOnTimeline {
  readonly missionClockSeconds: number;
}

/**
 * How many moments inside the span have an event. Events in the same
 * second of the mission clock, the unit it shows, count once.
 */
export function momentsWithEvents(
  events: readonly EventOnTimeline[],
  span: MissionClockSpan,
): number {
  const moments = new Set<number>();
  for (const { missionClockSeconds } of events) {
    if (
      missionClockSeconds >= span.startSeconds &&
      missionClockSeconds <= span.endSeconds
    ) {
      moments.add(Math.floor(missionClockSeconds));
    }
  }
  return moments.size;
}

/**
 * How long the timeline is, in whole CSS pixels, for a mission with
 * `moments` moments that have an event, in a room `roomPx` long. It is the
 * room's length where the events ask for less than
 * {@link SCROLLS_FROM_ROOMS} times the room, and the timeline then does not
 * scroll. It is never longer than the room squared over
 * {@link PX_PER_MOMENT}: on a longer one, the share of the whole that is in
 * view at once would be narrower than {@link PX_PER_MOMENT} when the whole
 * is drawn at the room's length. With no room yet, before the timeline is
 * laid out, it has no length.
 */
export function timelineLength(moments: number, roomPx: number): number {
  if (!(roomPx > 0)) return 0;
  const asked = moments * PX_PER_MOMENT;
  if (asked < roomPx * SCROLLS_FROM_ROOMS) return roomPx;
  const longest = Math.floor((roomPx * roomPx) / PX_PER_MOMENT);
  return Math.max(Math.min(asked, longest), roomPx);
}

/**
 * How wide the margin at each edge of the part in view is, in CSS pixels:
 * the timeline steps on when the thumb comes into the one it is moving
 * toward (timeline-following.ts).
 */
export function timelineMargin(roomPx: number): number {
  return Math.max(Math.min(MARGIN_PX, roomPx * MARGIN_SHARE_OF_ROOM), 0);
}
