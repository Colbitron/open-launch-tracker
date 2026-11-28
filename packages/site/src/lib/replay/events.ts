/**
 * Jumping between events. An event is a named moment on the mission clock;
 * here only its time matters, as seconds on the mission clock, in any order.
 * Any event the mission's data covers can be jumped to. One later than the
 * live moment is still to come, and jumping to it shows a preview, so
 * "next" from live leads into the plan (clock.ts).
 */
import {
  advance,
  seek,
  wasShownRecently,
  type ReplayClock,
} from "#lib/replay/clock.js";

/**
 * The first event after the moment on show, within the coverage.
 *
 * There is no grace here, unlike {@link previousEventSeconds}: at a high
 * speed, events the clock passes between a jump and the next press are
 * behind the moment on show by then, so "next" goes past them. That is
 * left as it is.
 */
export function nextEventSeconds(
  clock: ReplayClock,
  eventSeconds: readonly number[],
): number | undefined {
  let next: number | undefined;
  for (const event of eventSeconds) {
    if (
      event > clock.missionSeconds &&
      event <= clock.coverage.endSeconds &&
      (next === undefined || event < next)
    ) {
      next = event;
    }
  }
  return next;
}

/**
 * The last event before the moment on show, within the coverage.
 * If the viewer reached or passed that event within the last second of
 * viewing, it is skipped, and the one before it is taken: pressing
 * "previous" just after jumping to an event, while the clock runs on, goes
 * to the event before it rather than back to the same one. Only that one
 * event is skipped, whatever the speed.
 */
export function previousEventSeconds(
  clock: ReplayClock,
  eventSeconds: readonly number[],
): number | undefined {
  const lastBefore = (limit: number) => {
    let previous: number | undefined;
    for (const event of eventSeconds) {
      if (
        event < limit &&
        event >= clock.coverage.startSeconds &&
        (previous === undefined || event > previous)
      ) {
        previous = event;
      }
    }
    return previous;
  };
  const latest = lastBefore(clock.missionSeconds);
  return latest !== undefined && wasShownRecently(clock, latest)
    ? lastBefore(latest)
    : latest;
}

/** Seeks to the next event; unchanged, apart from advancing, if there is none. */
export function jumpToNextEvent(
  clock: ReplayClock,
  eventSeconds: readonly number[],
  instantMs: number,
): ReplayClock {
  const current = advance(clock, instantMs);
  const target = nextEventSeconds(current, eventSeconds);
  return target === undefined ? current : seek(current, target, instantMs);
}

/** Seeks to the previous event; unchanged, apart from advancing, if there is none. */
export function jumpToPreviousEvent(
  clock: ReplayClock,
  eventSeconds: readonly number[],
  instantMs: number,
): ReplayClock {
  const current = advance(clock, instantMs);
  const target = previousEventSeconds(current, eventSeconds);
  return target === undefined ? current : seek(current, target, instantMs);
}
