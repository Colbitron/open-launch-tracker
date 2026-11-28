// What a pointer on the timeline means, decided without a component: the
// place under it, how fast a timeline longer than its room
// (timeline-length.ts) scrolls while the thumb is dragged near an edge of
// the part in view, where an up-and-down wheel takes it, where the box in
// the overview stands and takes it, and what a press does under a mouse
// and under a finger.
// Timeline.svelte and TimelineOverview.svelte join these to the browser's
// events.
//
// Everything is measured along the timeline's line, in CSS pixels from its
// start, the earlier end, whichever way the page reads.
import { samePlace } from "#lib/mission/events-following.js";

/**
 * The place under a pointer, from 0 to 1: the pointer's distance along the
 * line as a share of the line's length, and one of the line's two ends
 * for a pointer beyond it. Called at each move of a pointer that has hold
 * of the thumb and, while the timeline scrolls under it, at each frame: a
 * pointer that stands still sends no moves, and the place under it changes
 * all the same.
 */
export function placeUnderPointer(alongLine: number, lengthPx: number): number {
  if (!(lengthPx > 0)) return 0;
  return Math.min(Math.max(alongLine / lengthPx, 0), 1);
}

/**
 * How fast the timeline scrolls at its fastest while the thumb is dragged
 * at an edge, in rooms a second.
 */
export const EDGE_ROOMS_A_SECOND = 1.5;

/**
 * How far a pointer must move from where it was pressed before the
 * timeline scrolls under it, in CSS pixels: a press in a margin that moves
 * no further is a press on a place, and the thumb goes to the place that
 * was pressed.
 */
export const DRAG_FROM_PX = 4;

/**
 * How fast the timeline scrolls under a pointer that has hold of the
 * thumb, in CSS pixels a second: toward its end for a number above zero,
 * toward its start for one below. Nothing while the pointer is clear of
 * the margins of the part in view (timeline-length.ts, `timelineMargin`).
 * Inside a margin it scrolls toward that side, faster the nearer the edge,
 * and at the edge and past it as fast as it goes:
 * {@link EDGE_ROOMS_A_SECOND} rooms a second. `inView` is where the pointer
 * is from the start of the part in view.
 */
export function edgeScrollSpeed(
  inView: number,
  viewSize: number,
  margin: number,
): number {
  if (!(viewSize > 0) || !(margin > 0)) return 0;
  const fastest = viewSize * EDGE_ROOMS_A_SECOND;
  const intoStart = margin - inView;
  if (intoStart > 0) return -fastest * Math.min(intoStart / margin, 1);
  const intoEnd = inView - (viewSize - margin);
  if (intoEnd > 0) return fastest * Math.min(intoEnd / margin, 1);
  return 0;
}

/** A turn of the wheel over the timeline, as the browser reports it. */
export interface WheelTurn {
  readonly deltaX: number;
  readonly deltaY: number;
  /** How many CSS pixels one of the wheel's units is: 1 where it counts pixels. */
  readonly unitPx: number;
}

/**
 * Where an up-and-down turn of the wheel takes a timeline that scrolls:
 * sideways by as much, down for later, while there is more that way.
 * Undefined where the wheel is left to the browser: a sideways turn, which
 * the browser scrolls the timeline by itself, and an up-and-down one once
 * the timeline is at the end it turns toward, which then scrolls the page.
 */
export function wheelStart(
  turn: WheelTurn,
  start: number,
  maxStart: number,
): number | undefined {
  if (Math.abs(turn.deltaY) <= Math.abs(turn.deltaX)) return undefined;
  const to = Math.min(
    Math.max(start + turn.deltaY * turn.unitPx, 0),
    Math.max(maxStart, 0),
  );
  return samePlace(to, start) ? undefined : to;
}

/**
 * The box in the overview: the part of the timeline in view, on the whole
 * timeline drawn at the room's length. Where it starts and how long it is,
 * in CSS pixels along the overview's line. The length rule keeps it from
 * being narrower than a target may be (timeline-length.ts).
 */
export function overviewBox(
  start: number,
  lengthPx: number,
  roomPx: number,
): { readonly start: number; readonly size: number } {
  if (!(lengthPx > 0)) return { start: 0, size: roomPx };
  return {
    start: (start * roomPx) / lengthPx,
    size: (roomPx * roomPx) / lengthPx,
  };
}

/**
 * How far the timeline is scrolled with the box put at `boxStart` along
 * the overview's line: the same share of the timeline's length, and no
 * further than the timeline scrolls.
 */
export function startForBox(
  boxStart: number,
  lengthPx: number,
  roomPx: number,
): number {
  if (!(roomPx > 0)) return 0;
  return Math.min(
    Math.max((boxStart * lengthPx) / roomPx, 0),
    Math.max(lengthPx - roomPx, 0),
  );
}

/**
 * What a press on the timeline does:
 *
 * - `takes-thumb`: the pointer takes hold of the thumb where it is, and
 *   drags it. Nothing changes until it moves.
 * - `moves-thumb`: the thumb goes to the place pressed, and the pointer has
 *   hold of it from there.
 * - `may-tap`: nothing yet. Let go where it went down, it is a tap, and the
 *   thumb goes to that place; moved sideways, it is a swipe, which the
 *   browser scrolls the timeline by.
 */
export type Press = "takes-thumb" | "moves-thumb" | "may-tap";

/**
 * What a press does, by what pressed and how far from the thumb's middle,
 * in CSS pixels along the line.
 *
 * A mouse presses or drags anywhere: on the drawn thumb it takes hold of
 * it, and anywhere else the thumb goes to the pointer. A finger cannot
 * both scroll and drag with one swipe, so under a finger, and under a pen,
 * which a browser scrolls by as it does by a finger, a swipe scrolls and
 * the thumb is moved by a tap or by its own hold, which is wider than the
 * thumb is drawn: `holdHalf` on each side of its middle. The rule is the
 * same on every mission, a timeline that fits its room included, so that
 * a swipe never means one thing on one mission and another on the next.
 */
export function pressDoes(
  pointerType: string,
  fromThumb: number,
  reach: { readonly thumbHalf: number; readonly holdHalf: number },
): Press {
  const apart = Math.abs(fromThumb);
  if (pointerType === "mouse") {
    return apart <= reach.thumbHalf ? "takes-thumb" : "moves-thumb";
  }
  return apart <= reach.holdHalf ? "takes-thumb" : "may-tap";
}

/**
 * How far a finger may be from where it went down when it comes up, for
 * that to be a tap, in CSS pixels.
 */
export const TAP_WITHIN_PX = 10;

/** Whether a finger that went down at one point and came up at another tapped. */
export function isTap(
  down: { readonly x: number; readonly y: number },
  up: { readonly x: number; readonly y: number },
): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= TAP_WITHIN_PX;
}
