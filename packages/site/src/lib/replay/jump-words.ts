// Where a jump to an event leads, in the words that name it: the names of
// the events at that moment, each saying so if it was not flown as planned,
// the moment on the mission clock, and whether it is later than live, where
// it leads into a preview. The replay controls name the jump buttons with
// it, and the text view's line for the next event says the same, so the two
// never differ.
import type { Formatters } from "#lib/format.js";
import type { Translator } from "#lib/i18n.js";
import { missionClockText } from "#lib/mission-clock-text.js";
import { eventNameWithStanding } from "#lib/mission/event-words.js";
import type { EventToShow } from "#lib/mission/mission-to-show.js";

export interface JumpTarget {
  /** The names of the events at the moment, in the list's order. */
  readonly events: readonly string[];
  /** The moment, as the mission clock shows it. */
  readonly clock: string;
  /** Whether the moment is later than live, so that it is shown in preview. */
  readonly inPreview: boolean;
}

/**
 * Where a jump to the events at `seconds` on the mission clock leads.
 * `liveSeconds` is the live moment, undefined for a mission that cannot be
 * viewed live.
 */
export function jumpTarget(
  t: Translator,
  formatters: Formatters,
  events: readonly EventToShow[],
  seconds: number,
  liveSeconds: number | undefined,
): JumpTarget {
  return {
    events: events
      .filter((event) => event.missionClockSeconds === seconds)
      .map((event) => eventNameWithStanding(t, event)),
    clock: missionClockText(t, formatters, seconds),
    inPreview: liveSeconds !== undefined && seconds > liveSeconds,
  };
}
