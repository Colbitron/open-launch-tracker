// When a change of the way a mission is viewed, live, in replay or in
// preview, is announced, decided without a component.
//
// A change is announced once it has held for a moment, and only the way
// that holds then: dragging the timeline's thumb across the live mark, which
// it snaps to, passes through live and out again many times a second, and
// each pass is no news. The same way is never announced twice in a row. A
// page that opens in a preview says so; one that opens live or in a replay
// says nothing, as a page always has. When live reaches the moment of a
// paused preview, the moment stays on show and is a replay from then on,
// which is said as that.
import type { Viewing } from "#lib/replay/clock.js";

/**
 * How long a way of viewing must hold before it is announced, in
 * milliseconds: about as long as the address waits before it follows the
 * moment (ShownMission.svelte).
 */
export const VIEWING_SETTLES_MS = 400;

/** A way of viewing as seen at one reading: and at which moment on the mission clock. */
export interface ViewingSeen {
  readonly viewing: Viewing;
  readonly seconds: number;
}

/** What to announce of the way of viewing. */
export type ViewingNews = Viewing | "live-reached-preview";

export interface ViewingAnnouncements {
  /** The way last announced, or the one the page opened in. */
  readonly said: Viewing | undefined;
  /** The latest reading. */
  readonly seen: ViewingSeen | undefined;
  /** The reading before the way of viewing last changed. */
  readonly left: ViewingSeen | undefined;
  /** When the way of viewing last changed, while that is not yet announced. */
  readonly changedAtMs: number | undefined;
}

export const NOTHING_SEEN: ViewingAnnouncements = {
  said: undefined,
  seen: undefined,
  left: undefined,
  changedAtMs: undefined,
};

/**
 * Takes in a reading as of `nowMs`, or none, when the settle time is up,
 * and says what to announce now, if anything, and how long until it should
 * be asked again.
 */
export function viewingNews(
  state: ViewingAnnouncements,
  reading: ViewingSeen | undefined,
  nowMs: number,
): {
  readonly say: ViewingNews | undefined;
  readonly next: ViewingAnnouncements;
  /** How long until a change still held may be announced; undefined when none is. */
  readonly waitMs: number | undefined;
} {
  let next = state;
  if (reading !== undefined) {
    if (state.seen === undefined) {
      // The page opens: in a preview that is said, as a change; live or in
      // a replay it is not.
      next =
        reading.viewing === "preview"
          ? { ...state, seen: reading, changedAtMs: nowMs }
          : { ...state, seen: reading, said: reading.viewing };
    } else if (reading.viewing === state.seen.viewing) {
      next = { ...state, seen: reading };
    } else {
      next = { ...state, seen: reading, left: state.seen, changedAtMs: nowMs };
    }
  }
  const { seen, changedAtMs } = next;
  if (seen === undefined || changedAtMs === undefined) {
    return { say: undefined, next, waitMs: undefined };
  }
  const heldMs = nowMs - changedAtMs;
  if (heldMs >= 0 && heldMs < VIEWING_SETTLES_MS) {
    return { say: undefined, next, waitMs: VIEWING_SETTLES_MS - heldMs };
  }
  const settled = { ...next, said: seen.viewing, changedAtMs: undefined };
  if (seen.viewing === next.said) {
    return { say: undefined, next: settled, waitMs: undefined };
  }
  const { left } = next;
  const say =
    seen.viewing === "replay" &&
    left?.viewing === "preview" &&
    left.seconds === seen.seconds
      ? "live-reached-preview"
      : seen.viewing;
  return { say, next: settled, waitMs: undefined };
}
