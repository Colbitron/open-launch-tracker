/**
 * The marks the timeline draws for a mission's events.
 *
 * A moment with events has one mark. Where the scale in force leaves
 * marks closer together than can be told apart, as it does for a whole
 * ascent on a long mission drawn to scale, the ticks would run into a
 * smear; so a run of ticks each less than {@link MERGE_WITHIN_PX} from the
 * one before is one mark, a block from the first to the last, which shows
 * where the events are and that there are several. The jump buttons still
 * reach every one of them.
 *
 * A block says that events crowd at one moment, so a tick more than
 * {@link MERGE_WITHIN_SECONDS} after the one before on the mission clock
 * joins it only where the two could not be told apart anyway, less than
 * {@link ALWAYS_MERGE_WITHIN_PX} from it. Two events minutes apart that the
 * scale draws two or three pixels apart, as a phone does with a payload
 * deployment's end and a check ten minutes later in the long coast, stay
 * two ticks, with a clear pixel or more between them: two thin lines read
 * as two events, where one block reads as one.
 *
 * Only ticks join a run. An event not flown, or flown differently from
 * the plan, keeps a mark of its own, and ends the run before it: its
 * cross or its diamond is what says so, and must not be lost in a block.
 */
import type { FlownState } from "@open-launch-tracker/flight-model";
import type { MissionClockSpan } from "#lib/replay/clock.js";
import type { TimelineScale } from "#lib/replay/timeline-scale.js";

/**
 * How near the one before a tick joins it in one mark, in CSS pixels.
 * A tick is at most two wide, so ticks left apart by this have one clear
 * pixel or more between them. Ticks more than {@link MERGE_WITHIN_SECONDS}
 * apart are left apart from {@link ALWAYS_MERGE_WITHIN_PX} on, and so can
 * touch where a tick is two wide.
 */
export const MERGE_WITHIN_PX = 3;

/**
 * How near the one before on the mission clock a tick must also be to join
 * it, in seconds: the events of one stage of a flight, such as staging and
 * the burn after it, or a landing burn's steps, are seconds apart.
 */
export const MERGE_WITHIN_SECONDS = 60;

/**
 * How near the one before a tick joins it however long between them, in
 * CSS pixels: nearer than this, ticks touch on a wide screen, where they
 * are two wide, and leave less than a pixel between them on a phone, where
 * they are one.
 */
export const ALWAYS_MERGE_WITHIN_PX = 2;

export interface TimelineMark {
  /** The mission-clock time of its first moment, in seconds: what tells it from every other mark. */
  readonly seconds: number;
  /** Where it starts along the timeline, from 0 to 1. */
  readonly place: number;
  /** Where it ends: the same place unless it is a run of ticks. */
  readonly endPlace: number;
  readonly state: "flown" | FlownState;
}

interface EventOnTimeline {
  readonly missionClockSeconds: number;
  readonly flownState?: FlownState | undefined;
}

/**
 * The marks for the events inside the span, in order, on a timeline
 * `lengthPx` CSS pixels long. A moment with an event flown as planned is
 * marked as flown; one whose events are known not to have been is marked
 * flown differently if any was, and not flown otherwise. With no length
 * yet, before the timeline is laid out, no ticks are joined.
 */
export function timelineMarks(
  events: readonly EventOnTimeline[],
  span: MissionClockSpan,
  scale: TimelineScale,
  lengthPx: number,
): TimelineMark[] {
  const rank = { "not-flown": 0, "flown-differently": 1, flown: 2 };
  const moments: { seconds: number; state: "flown" | FlownState }[] = [];
  const inOrder = events
    .filter(
      ({ missionClockSeconds }) =>
        missionClockSeconds >= span.startSeconds &&
        missionClockSeconds <= span.endSeconds,
    )
    .sort((a, b) => a.missionClockSeconds - b.missionClockSeconds);
  for (const { missionClockSeconds: seconds, flownState } of inOrder) {
    const state = flownState ?? "flown";
    const last = moments.at(-1);
    if (last?.seconds !== seconds) moments.push({ seconds, state });
    else if (rank[state] > rank[last.state]) last.state = state;
  }

  const marks: { -readonly [Key in keyof TimelineMark]: TimelineMark[Key] }[] =
    [];
  // The moment before, the last one of the last mark.
  let before: number | undefined;
  for (const { seconds, state } of moments) {
    const place = scale.placeOf(seconds);
    const last = marks.at(-1);
    const apartPx = last === undefined ? 0 : (place - last.endPlace) * lengthPx;
    const soon =
      before !== undefined && seconds - before <= MERGE_WITHIN_SECONDS;
    if (
      last?.state === "flown" &&
      state === "flown" &&
      lengthPx > 0 &&
      apartPx < (soon ? MERGE_WITHIN_PX : ALWAYS_MERGE_WITHIN_PX)
    ) {
      last.endPlace = place;
    } else {
      marks.push({ seconds, place, endPlace: place, state });
    }
    before = seconds;
  }
  return marks;
}
