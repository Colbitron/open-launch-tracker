// How a timeline longer than its room (timeline-length.ts) follows the
// moment on show, decided without a component: whether it steps, where to
// and how, when it stops and when it follows again.
// timeline-following.svelte.ts joins these to the browser's events.
//
// The timeline is a sibling of the list of events (the text view's, in
// src/lib/mission/events-following.ts): it follows the mission by itself,
// stops when the viewer scrolls it away, and follows again when asked. It
// keeps that module's account of scrolling, and its state, unchanged: a
// scroll is the viewer's unless the timeline is where the page last put
// it, and a step of the page's own that takes time is made by the page, a
// frame at a time (`howToStep`, `stepPlace`). Where that module says "top"
// this one means how far the timeline is scrolled from its start.
//
// What differs is what is kept in view and when. The list keeps the next
// event's row in view and moves when the rows change. The timeline keeps
// the thumb in view, and the thumb moves all the time, so the timeline
// must not: it steps only when the thumb comes into the margin at the edge
// it is moving toward, or is out of the part in view, as after a jump. And
// the two ways the viewer stops and restarts it are joined to the thumb:
// only a scroll that takes the thumb out of the clear middle stops it, and
// the thumb back there, however it got there, starts it again.
//
// Everything is measured along the timeline's line, in CSS pixels from its
// start, the earlier end, whichever way the page reads.
import { howToStep, samePlace } from "#lib/mission/events-following.js";
import type {
  Following,
  StepConditions,
} from "#lib/mission/events-following.js";

/** The thumb and the part of the timeline in view. */
export interface TimelineInView {
  /** Where the thumb is. */
  readonly thumb: number;
  /** Where the part in view starts: how far the timeline is scrolled. */
  readonly start: number;
  /** How long the part in view is: the room. */
  readonly viewSize: number;
  /** How wide the margin at each edge of the part in view is (timeline-length.ts, `timelineMargin`). */
  readonly margin: number;
  /** How far the timeline can scroll: its length less the room, and 0 where it fits. */
  readonly maxStart: number;
}

/**
 * Where the thumb is against the part in view: before it or after it, out
 * of view; in the margin at its start or at its end; or clear of both.
 */
export type ThumbIs =
  "before" | "start-margin" | "clear" | "end-margin" | "after";

/**
 * Where the thumb is against the part in view. An edge has a margin only
 * where the timeline goes on beyond it: with the part in view at one of
 * the timeline's two ends there is nothing further to show that way, so
 * the thumb is clear all the way to that end. A timeline that fits its
 * room has no margins at all.
 */
export function whereThumbIs(view: TimelineInView): ThumbIs {
  const { thumb, start, viewSize, margin, maxStart } = view;
  const end = start + viewSize;
  if (thumb < start && !samePlace(thumb, start)) return "before";
  if (thumb > end && !samePlace(thumb, end)) return "after";
  const moreBefore = start > 0 && !samePlace(start, 0);
  const moreAfter = start < maxStart && !samePlace(start, maxStart);
  if (moreBefore && thumb < start + margin) return "start-margin";
  if (moreAfter && thumb > end - margin) return "end-margin";
  return "clear";
}

/** Which way the thumb last moved along the timeline. */
export type Moving = "later" | "earlier";

/**
 * How far in from the edge the thumb is moving away from it stands after a
 * step, as a share of the part in view: a third, so that two thirds of
 * what is in view is what comes next.
 */
export const BEHIND_THE_THUMB = 1 / 3;

/**
 * Where the timeline is to be scrolled to, to follow the thumb, in whole
 * CSS pixels; undefined where it stays as it is.
 *
 * It is scrolled only when the thumb has come into the margin it is moving
 * toward, or is out of the part in view, as after a jump, a key, "Go to
 * live", an address with a moment or a moved T-zero. Never as the clock
 * counts, and not for a thumb in the margin it is moving away from. It is
 * then put so that the thumb stands a third of the way in from the edge it
 * is moving away from. Near one of the timeline's two ends the timeline
 * goes as far as it can and rests there.
 */
export function followStart(
  view: TimelineInView,
  moving: Moving,
): number | undefined {
  const where = whereThumbIs(view);
  const due =
    where === "before" ||
    where === "after" ||
    (where === "end-margin" && moving === "later") ||
    (where === "start-margin" && moving === "earlier");
  if (!due) return undefined;
  const behind = moving === "later" ? BEHIND_THE_THUMB : 1 - BEHIND_THE_THUMB;
  const to = Math.round(
    Math.min(
      Math.max(view.thumb - view.viewSize * behind, 0),
      Math.max(view.maxStart, 0),
    ),
  );
  return samePlace(to, view.start) ? undefined : to;
}

/**
 * The step the page makes now, if any: where to, and whether animated or
 * at once (events-following.ts, `howToStep`: animated where it is no longer
 * than the room, one at a time, never the first placing and never for a
 * viewer who asks for reduced motion). None while the timeline does not
 * follow. With a step under way, the thumb is judged against where that
 * step ends, so a step is not started over at each of its frames.
 */
export function followStep(
  state: Following,
  view: TimelineInView,
  moving: Moving,
  conditions: StepConditions,
): { readonly to: number; readonly how: "animated" | "at-once" } | undefined {
  if (!state.following) return undefined;
  const start = state.step?.to ?? state.knownTop;
  const to = followStart({ ...view, start }, moving);
  if (to === undefined) return undefined;
  return { to, how: howToStep(state, to, conditions) };
}

/**
 * The timeline is found scrolled to `view.start`: the browser says it has
 * scrolled, or the page looks before it moves it. Found where the page last
 * put it, no one else has moved it. Anything else is the viewer's doing,
 * and ends a step under way. It stops the timeline following if it leaves
 * the thumb in a margin or out of view: the timeline then stays where the
 * viewer put it, whatever the clock does, a jump included. A scroll that
 * leaves the thumb in view, clear of the margins, stops nothing, and one
 * that brings it back there makes the timeline follow again.
 */
export function timelineScrolled(
  state: Following,
  view: TimelineInView,
): Following {
  if (samePlace(view.start, state.knownTop)) return state;
  return {
    following: whereThumbIs(view) === "clear",
    step: undefined,
    knownTop: view.start,
  };
}

/**
 * The thumb is at a new place, by the clock, a jump or anything else that
 * is not the viewer moving it on the timeline itself. A timeline that does
 * not follow does so again once the thumb is back in view, clear of the
 * margins; anywhere else it stays as the viewer left it.
 *
 * The viewer moving the thumb on the timeline itself, with the pointer or
 * the keys, and "Resume following", make it follow wherever the thumb is
 * (events-following.ts, `followingResumed`).
 */
export function thumbMoved(state: Following, view: TimelineInView): Following {
  return state.following || whereThumbIs(view) !== "clear"
    ? state
    : { ...state, following: true };
}
