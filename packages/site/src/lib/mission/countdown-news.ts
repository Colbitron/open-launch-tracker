// What is announced to a screen reader when a mission's countdown changes,
// decided without a component: a hold that begins, moves or ends, a scrub,
// live timing that goes or comes back, and a T-zero that moves
// (docs/spec/live-mode.md, "Timing sources, in order", "Holds, scrubs and
// failures"). ShownMission.svelte puts each line into words and says it in
// the mission's log.
//
// Each change is said once, when the status file brings it, and nothing is
// said by a read that finds the countdown as it was. A status file is read
// again every five seconds at the soonest (live-window.ts), which is
// longer than the quiet the log keeps between two announcements
// (announcements.ts), so these are said at once, as a T-zero that moves
// always was.
//
// A page that opens on a countdown that is not counting says where it
// stands, once, as a page that opens in a preview says so: a clock that is
// stopped, or missing, is not what a viewer expects to find.
//
// A countdown that loses its mission clock, or gets one, starts the
// mission on show again (mission-to-show.ts, `missionKey`), so what was
// seen before is handed to what takes over, as the outcomes are
// (ShowMission.svelte).
import type {
  Countdown,
  MissionToShow,
  ReportedScrub,
} from "#lib/mission/mission-to-show.js";

/** What of a mission's countdown a change is judged by. */
export interface CountdownSeen {
  readonly countdown: Countdown;
  /** T-zero as shown, in milliseconds since the Unix epoch; undefined with no mission clock. */
  readonly tZeroMs: number | undefined;
  /** How many scrubs are on record, of the current attempt and of earlier ones. */
  readonly scrubs: number;
  /** The latest scrub of an earlier attempt, if there is one. */
  readonly latestEarlierScrub: ReportedScrub | undefined;
}

export function countdownSeen(mission: MissionToShow): CountdownSeen {
  const { countdown, earlierScrubs, tZeroMs } = mission;
  return {
    countdown,
    tZeroMs,
    scrubs: earlierScrubs.length + (countdown.state === "scrubbed" ? 1 : 0),
    latestEarlierScrub: earlierScrubs.at(-1),
  };
}

/** One line to say, before it is put into words. */
export type CountdownLine =
  /** The mission clock is in a hold at this value: one that began, or that the page opened on. */
  | { readonly kind: "hold"; readonly heldAtSeconds: number }
  /** The hold now stands at another value. */
  | { readonly kind: "hold-moved"; readonly heldAtSeconds: number }
  /** The hold ended: the clock runs again, from the T-zero the mission now has. */
  | { readonly kind: "hold-ended" }
  /** The current attempt was scrubbed: no countdown is running. */
  | { readonly kind: "scrubbed"; readonly scrub: ReportedScrub }
  /** A scrub came onto the record of an attempt before the one now counting. */
  | { readonly kind: "earlier-scrub"; readonly scrub: ReportedScrub }
  /** Live timing is unavailable: the clock and the animation are stopped. */
  | { readonly kind: "timing-unavailable" }
  /**
   * Live timing is back. With `tZero`, the countdown counts, and T-zero is
   * said with it; in a hold, the hold's own line follows.
   */
  | { readonly kind: "timing-returned"; readonly tZero: boolean }
  /** A scrubbed mission has its new T-zero, and counts down to it. */
  | { readonly kind: "new-t-zero" }
  /** T-zero moved under a countdown that was counting, and still is. */
  | { readonly kind: "t-zero-moved" };

/**
 * The lines to say when a mission's countdown is seen as `after`, having
 * last been seen as `before`; undefined for a mission newly on show.
 * Nothing when nothing changed.
 */
export function countdownNews(
  before: CountdownSeen | undefined,
  after: CountdownSeen,
): CountdownLine[] {
  const now = after.countdown;
  if (before === undefined) {
    switch (now.state) {
      case "counting":
        return [];
      case "holding":
        return [{ kind: "hold", heldAtSeconds: now.heldAtSeconds }];
      case "scrubbed":
        return [{ kind: "scrubbed", scrub: now.scrub }];
      case "timing-unavailable":
        return [{ kind: "timing-unavailable" }];
    }
  }
  const was = before.countdown;
  const lines: CountdownLine[] = [];

  // A scrub newly on record: of the current attempt, or, where the status
  // file brought the scrub and what followed it together, of an earlier one.
  if (now.state === "scrubbed") {
    if (was.state !== "scrubbed" || after.scrubs > before.scrubs) {
      lines.push({ kind: "scrubbed", scrub: now.scrub });
    }
    return lines;
  }
  if (after.scrubs > before.scrubs && after.latestEarlierScrub !== undefined) {
    lines.push({ kind: "earlier-scrub", scrub: after.latestEarlierScrub });
  }

  if (now.state === "timing-unavailable") {
    if (was.state !== "timing-unavailable") {
      lines.push({ kind: "timing-unavailable" });
    }
    return lines;
  }

  // The countdown has a mission clock: it counts, or holds.
  if (was.state === "timing-unavailable") {
    lines.push({ kind: "timing-returned", tZero: now.state === "counting" });
  } else if (was.state === "scrubbed" && now.state === "counting") {
    lines.push({ kind: "new-t-zero" });
  }
  if (now.state === "holding") {
    if (was.state !== "holding") {
      lines.push({ kind: "hold", heldAtSeconds: now.heldAtSeconds });
    } else if (was.heldAtSeconds !== now.heldAtSeconds) {
      lines.push({ kind: "hold-moved", heldAtSeconds: now.heldAtSeconds });
    }
    return lines;
  }
  if (was.state === "holding") {
    lines.push({ kind: "hold-ended" });
  } else if (
    was.state === "counting" &&
    before.tZeroMs !== undefined &&
    after.tZeroMs !== undefined &&
    before.tZeroMs !== after.tZeroMs
  ) {
    lines.push({ kind: "t-zero-moved" });
  }
  return lines;
}
