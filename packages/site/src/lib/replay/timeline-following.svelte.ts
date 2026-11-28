/**
 * The timeline following the moment on show, for a component: the rules
 * of timeline-following.ts joined to the scrolling element's own events.
 *
 * A timeline longer than its room shows a part of itself at a time, in an
 * element that scrolls sideways. This keeps the thumb in that part: it
 * scrolls the element by its own offset, only when the rules say a step is
 * due, and never as the clock counts. It moves no focus.
 *
 * It is the list of events' following (events-following.svelte.ts) with
 * another thing kept in view, and it tells the page's scrolls from the
 * viewer's the same way: before the page moves the timeline, in a step's
 * frame or to a new place, it looks whether the timeline is where it last
 * put it. If it is not, and how far the timeline can scroll has not
 * changed, the viewer has scrolled it. An animated step is the page's own
 * work, a frame at a time; the browser's animated scroll is never used
 * (events-following.ts says why).
 *
 * What the two do not share:
 *
 * - The keyboard's focus on the timeline holds nothing. The timeline is a
 *   slider, and its keys move the thumb: the timeline must follow it.
 * - A pointer down on the timeline holds it, as on the list, and here the
 *   reason is the drag: the thumb is under the pointer, and a timeline
 *   that stepped then would pull it away. It catches up when the pointer
 *   is let go.
 * - A change of scale, of the timeline's length or of its room moves the
 *   thumb without the mission having moved: the timeline is then placed at
 *   once, with no animation.
 *
 * The scrolling element must not let the browser keep its content in place
 * (`overflow-anchor: none` in Timeline.svelte), which would move it by
 * itself.
 */
import {
  followingResumed,
  FOLLOWING_FROM_START,
  listKnownAt,
  listPutAt,
  samePlace,
  stepPlace,
  stepStarted,
  stepStopped,
} from "#lib/mission/events-following.js";
import {
  followStep,
  thumbMoved,
  timelineScrolled,
  whereThumbIs,
} from "#lib/replay/timeline-following.js";
import type { Moving, TimelineInView } from "#lib/replay/timeline-following.js";
import { timelineMargin } from "#lib/replay/timeline-length.js";
import { reducedMotion } from "#lib/reduced-motion.js";
import { tick } from "svelte";

export interface TimelineFollowing {
  /** Whether the timeline keeps the thumb in view by itself. */
  readonly following: boolean;
  /**
   * Which edge of the part in view the thumb is beyond, out of view:
   * "start" for the earlier one. Undefined while the thumb is in view, and
   * where there is none.
   */
  readonly thumbBeyond: "start" | "end" | undefined;
  /** Whether the timeline goes on before the part in view, and after it. */
  readonly moreBefore: boolean;
  readonly moreAfter: boolean;
  /**
   * Where the part in view starts: how far the timeline is scrolled from
   * its start, in CSS pixels, as the page last found it.
   */
  readonly start: number;
  /**
   * When the page last found the timeline scrolled by the viewer, not by
   * itself, in milliseconds by the clock of `performance.now()`: a swipe,
   * its momentum, a wheel. Not reactive: it is read when a pointer goes
   * down.
   */
  readonly viewerScrolledAt: number;
  /** Follows again, after the viewer scrolled the timeline away. */
  resume(): void;
  /**
   * The viewer has moved the thumb on the timeline itself, with the
   * pointer or the keys: the timeline follows it again, wherever it is.
   */
  thumbMovedByViewer(): void;
  /**
   * Moves the timeline under a pointer that has hold of the thumb, to
   * `to` or as near as it scrolls, at once: the scroll at an edge while
   * dragging. It is the page's doing, and stops nothing. The pointer says
   * which way the page runs, read when it was pressed.
   */
  dragTo(to: number, rightToLeft?: boolean): void;
  /**
   * Scrolls the timeline to `to` or as near as it scrolls, at once, for
   * the viewer: a turn of the wheel the browser would not have scrolled it
   * by, or the box in the overview pressed or dragged. It is the viewer's
   * scroll, and stops the timeline following as any other of theirs does.
   */
  scrollByViewer(to: number, rightToLeft?: boolean): void;
}

/**
 * The part of the timeline in view, for what shows it beside the timeline:
 * the overview. Lengths are CSS pixels along the timeline's line.
 */
export interface PartInView {
  /** Whether the timeline is longer than its room, and so shows a part of itself at a time. */
  readonly scrolls: boolean;
  /** How long the timeline is, and how long its room. */
  readonly lengthPx: number;
  readonly roomPx: number;
  /** Where the part in view starts: how far the timeline is scrolled from its start. */
  readonly start: number;
  /**
   * Scrolls the timeline, for the viewer and at once, so that the part in
   * view starts at `start` or as near as it scrolls. A pointer says which
   * way the page runs, read when it was pressed.
   */
  scrollTo(start: number, rightToLeft?: boolean): void;
  /** Says whether a pointer is down on what shows the part in view: the timeline does not step under it. */
  hold(down: boolean): void;
}

/**
 * Whether an element runs right to left, as the timeline does where text
 * does. It asks for the element's style, so a pointer reads it once, when
 * it is pressed.
 */
export const readsRightToLeft = (element: Element): boolean =>
  getComputedStyle(element).direction === "rtl";

/** What following is told of the timeline, each read when it is wanted. */
export interface TimelineToFollow {
  /** The element that scrolls; undefined until it is in the page. */
  scroller(): HTMLElement | undefined;
  /** Where the thumb is along the timeline, from 0 to 1; undefined before the mission clock starts. */
  place(): number | undefined;
  /** How long the timeline is, and how long its room, in CSS pixels. */
  lengthPx(): number;
  roomPx(): number;
  /** The scale in force: a change of it moves the thumb, and the mission has not moved. */
  scale(): unknown;
  /** Whether a pointer is down on the timeline. */
  held(): boolean;
}

/**
 * Makes the timeline follow the moment on show. Call it while the
 * component initializes.
 */
export function createTimelineFollowing(
  timeline: TimelineToFollow,
): TimelineFollowing {
  let state = FOLLOWING_FROM_START;
  let following = $state(true);
  // How far the timeline is scrolled, for what is drawn around it.
  let start = $state(0);
  let placedOnce = false;
  // How far the timeline could scroll when the page last looked.
  let knownExtent: number | undefined;
  // When the viewer last scrolled it, by the clock of `performance.now()`.
  let viewerScrolledAt = -Infinity;
  // The next frame of an animated step, while one is under way.
  let stepFrame: number | undefined;
  // Which way the thumb last moved, and what it was last placed by.
  let moving: Moving = "later";
  let last:
    | { thumb: number; lengthPx: number; roomPx: number; scale: unknown }
    | undefined;

  function know(next: typeof state) {
    state = next;
    following = next.following;
    if (next.step === undefined && stepFrame !== undefined) {
      cancelAnimationFrame(stepFrame);
      stepFrame = undefined;
    }
  }

  // The offset counts from the earlier end either way the page reads:
  // where text runs right to left the browser counts it down from zero.
  const startOf = (scroller: HTMLElement) => Math.abs(scroller.scrollLeft);

  /**
   * Puts the timeline at a place, at once, and says where it then is. A
   * pointer that scrolls it says which way it runs, read when it was
   * pressed, so that it is not read again at each frame and each move.
   */
  function put(
    scroller: HTMLElement,
    to: number,
    rightToLeft = readsRightToLeft(scroller),
  ): number {
    scroller.scrollLeft = rightToLeft ? -to : to;
    start = startOf(scroller);
    return start;
  }

  /** The thumb and the part in view, with the timeline scrolled to `at`. */
  function inView(at: number): TimelineInView | undefined {
    const place = timeline.place();
    if (place === undefined) return undefined;
    const lengthPx = timeline.lengthPx();
    const roomPx = timeline.roomPx();
    return {
      thumb: place * lengthPx,
      start: at,
      viewSize: roomPx,
      margin: timelineMargin(roomPx),
      maxStart: Math.max(lengthPx - roomPx, 0),
    };
  }

  /**
   * Looks at how far the timeline can scroll, and says whether that has
   * changed. Where less of it is left to scroll through, the browser moves
   * it back to its new end, and that is not the viewer's doing; it may be
   * reported before or after the change in size is. So every place that
   * reads the timeline's scroll looks here first.
   */
  function extentChanged(scroller: HTMLElement): boolean {
    const extent = scroller.scrollWidth - scroller.clientWidth;
    if (extent === knownExtent) return false;
    knownExtent = extent;
    know(listKnownAt(state, startOf(scroller)));
    return true;
  }

  /**
   * Looks whether the timeline is where the page last put it, before the
   * page moves it: a scroll of the viewer's may stop it following.
   */
  function look(scroller: HTMLElement) {
    start = startOf(scroller);
    if (extentChanged(scroller)) return;
    if (!samePlace(start, state.knownTop)) viewerScrolledAt = performance.now();
    const view = inView(start);
    know(
      view === undefined
        ? listKnownAt(stepStopped(state), start)
        : timelineScrolled(state, view),
    );
  }

  /** One frame of an animated step: the timeline is put where the step has it. */
  function stepOn(scroller: HTMLElement) {
    stepFrame = undefined;
    look(scroller);
    const { step } = state;
    if (step === undefined) return;
    const place = stepPlace(step, performance.now());
    const at = put(scroller, place.top);
    if (place.over) {
      know(listPutAt(state, at));
      return;
    }
    know(listKnownAt(state, at));
    stepFrame = requestAnimationFrame(() => {
      stepOn(scroller);
    });
  }

  /** Places the timeline, if a step is due and no pointer is down on it. */
  function follow() {
    const scroller = timeline.scroller();
    const place = timeline.place();
    const lengthPx = timeline.lengthPx();
    const roomPx = timeline.roomPx();
    const scale = timeline.scale();
    if (scroller === undefined || place === undefined || !(roomPx > 0)) return;
    if (lengthPx <= roomPx) {
      // It fits its room: nothing scrolls, so there is nothing to follow
      // and nothing to measure as the clock counts. Should it grow longer
      // than its room again, it is placed as for the first time.
      know(listPutAt(followingResumed(state), 0));
      start = 0;
      knownExtent = undefined;
      last = undefined;
      return;
    }
    const thumb = place * lengthPx;
    // Placed by something else than before: where the thumb was says
    // nothing of which way the mission is going.
    const anew =
      last?.lengthPx !== lengthPx ||
      last.roomPx !== roomPx ||
      last.scale !== scale;
    if (last !== undefined && !anew && thumb !== last.thumb) {
      moving = thumb > last.thumb ? "later" : "earlier";
    }
    last = { thumb, lengthPx, roomPx, scale };

    look(scroller);
    const view = inView(startOf(scroller));
    if (view === undefined) return;
    know(thumbMoved(state, view));
    if (timeline.held()) {
      // Nothing moves under the pointer, a step under way included.
      know(stepStopped(state));
      return;
    }
    const step = followStep(state, view, moving, {
      viewSize: roomPx,
      firstPlacing: !placedOnce || anew,
      reducedMotion: reducedMotion().matches,
    });
    placedOnce = true;
    if (step === undefined) return;
    if (step.how === "at-once") {
      know(listPutAt(state, put(scroller, step.to)));
      return;
    }
    know(stepStarted(state, step.to, performance.now()));
    stepFrame = requestAnimationFrame(() => {
      stepOn(scroller);
    });
  }

  // The scrolling element's own events, for as long as it is in the page.
  $effect(() => {
    const scroller = timeline.scroller();
    if (scroller === undefined) return;
    const onScroll = () => {
      look(scroller);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      know(stepStopped(state));
    };
  });

  // Following: whenever the thumb is at a new place, whatever put it
  // there, or the pointer is let go. What it reads of the timeline here is
  // what places it again when it changes.
  //
  // The timeline is placed once the page is drawn as it now is, not in the
  // effect itself. An effect can run before the element has been given its
  // new length: it did when the room was first measured, and the timeline,
  // still as short as its room in the page, could not be scrolled to where
  // the thumb was.
  $effect(() => {
    const placedBy = [
      timeline.scroller(),
      timeline.place(),
      timeline.lengthPx(),
      timeline.roomPx(),
      timeline.scale(),
      timeline.held(),
    ];
    if (placedBy.includes(undefined)) return;
    let wanted = true;
    void tick().then(() => {
      if (wanted) follow();
    });
    return () => {
      wanted = false;
    };
  });

  const viewNow = () => inView(start);

  return {
    get following() {
      return following;
    },
    get thumbBeyond() {
      const view = viewNow();
      if (view === undefined) return undefined;
      const where = whereThumbIs(view);
      if (where === "before") return "start";
      return where === "after" ? "end" : undefined;
    },
    get moreBefore() {
      return start > 0 && !samePlace(start, 0);
    },
    get moreAfter() {
      const max = Math.max(timeline.lengthPx() - timeline.roomPx(), 0);
      return start < max && !samePlace(start, max);
    },
    get start() {
      return start;
    },
    get viewerScrolledAt() {
      return viewerScrolledAt;
    },
    // Asked for, it is placed then, not when the thumb next moves.
    resume() {
      know(followingResumed(state));
      follow();
    },
    thumbMovedByViewer() {
      know(followingResumed(state));
      follow();
    },
    dragTo(to, rightToLeft) {
      const scroller = timeline.scroller();
      if (scroller === undefined) return;
      // A scroll of the viewer's just before is theirs still.
      look(scroller);
      know(listPutAt(state, put(scroller, to, rightToLeft)));
    },
    scrollByViewer(to, rightToLeft) {
      const scroller = timeline.scroller();
      if (scroller === undefined) return;
      look(scroller);
      put(scroller, to, rightToLeft);
      // Found where the page did not put it by itself: the viewer's.
      look(scroller);
    },
  };
}
