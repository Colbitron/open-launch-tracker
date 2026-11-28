// How the list of events follows the mission, decided without a component:
// whether it scrolls by itself, which of its scrolls are the page's own and
// which the viewer's, how a step of its own is made, and where it scrolls
// to. events-following.svelte.ts joins these to the browser's events.
//
// The list scrolls by itself to keep the next event in view until the
// viewer scrolls it, by any means: a wheel, a finger, a key, the scrollbar.
// A scroll is the viewer's unless the page can account for it, so nothing
// here knows how the viewer scrolled. The page accounts for a scroll in one
// way only: the list is where the page last put it, or last found it after
// a change in the list's size. That holds at every moment, an animated step
// included, because the page makes such a step itself, a frame at a time,
// and so knows each place the list passes through.
//
// The browser's own animated scroll is not used, for two reasons, both seen
// in Chrome. While it runs the page cannot tell its scroll from the
// viewer's, so a key pressed in that time was taken for the page's and the
// list was pulled back from where the viewer had put it. And it cannot be
// stopped cleanly: a scroll made at once while it runs is followed by one
// more frame of the animation, added on top, so the list came to rest up to
// some twenty CSS pixels past where it was put, which was then taken for
// the viewer's doing.

/** A step of the page's own that takes time: the list is moved a frame at a time. */
export interface Step {
  /** Where the list was when the step started. */
  readonly from: number;
  /** Where the step takes it. */
  readonly to: number;
  /** When it started, in milliseconds on the clock that times it. */
  readonly startedMs: number;
}

/** Whether the list follows the mission, and what the page knows of its scrolling. */
export interface Following {
  /** Whether the list keeps the next event in view by itself. */
  readonly following: boolean;
  /** The animated step under way, if one is. */
  readonly step: Step | undefined;
  /** Where the page last put the list, or last found it. */
  readonly knownTop: number;
}

/** A list newly on show follows, from its start. */
export const FOLLOWING_FROM_START: Following = {
  following: true,
  step: undefined,
  knownTop: 0,
};

// A scroll offset is not always a whole number of CSS pixels, and need not
// land exactly where it was sent.
const SAME_PLACE_PX = 1;

/** Whether two scroll offsets are the same place in the list. */
export function samePlace(a: number, b: number): boolean {
  return Math.abs(a - b) < SAME_PLACE_PX;
}

/** How long an animated step lasts. */
export const STEP_LASTS_MS = 200;

/** What decides how a step is made, besides where the list is. */
export interface StepConditions {
  /** How much of the list is in view at once. */
  readonly viewSize: number;
  /** Whether the list has not been placed before. */
  readonly firstPlacing: boolean;
  /** Whether the viewer asks for reduced motion. */
  readonly reducedMotion: boolean;
}

/**
 * How the list is taken to `to`: by an animated step, or at once. A step
 * is animated only where it is short, no longer than the area is tall, and
 * only one at a time: one that arrives while another is under way, as at a
 * high speed, on a quick run of jumps or during a drag of the timeline, is
 * made at once, so that the list keeps up. The first placing of the list
 * is made at once, and so is every step for a viewer who asks for reduced
 * motion.
 */
export function howToStep(
  state: Following,
  to: number,
  conditions: StepConditions,
): "animated" | "at-once" {
  return state.step === undefined &&
    !conditions.firstPlacing &&
    !conditions.reducedMotion &&
    Math.abs(to - state.knownTop) <= conditions.viewSize
    ? "animated"
    : "at-once";
}

/** The page starts an animated step to `to`, from where the list is. */
export function stepStarted(
  state: Following,
  to: number,
  nowMs: number,
): Following {
  return { ...state, step: { from: state.knownTop, to, startedMs: nowMs } };
}

/**
 * Where an animated step has the list at a time, and whether the step is
 * over: quick at first and slowing into its place, where it is exactly.
 */
export function stepPlace(
  step: Step,
  nowMs: number,
): { readonly top: number; readonly over: boolean } {
  const share = Math.min(
    Math.max((nowMs - step.startedMs) / STEP_LASTS_MS, 0),
    1,
  );
  const over = share >= 1;
  return {
    top: over
      ? step.to
      : step.from + (step.to - step.from) * (1 - (1 - share) ** 3),
    over,
  };
}

/**
 * The page has put the list at `top`, at once: no step is under way after
 * that. It ends a step that was, whether because the step has arrived or
 * because another has taken its place.
 */
export function listPutAt(state: Following, top: number): Following {
  return { ...state, step: undefined, knownTop: top };
}

/**
 * The page knows the list to be at `top`: a frame of its own step has just
 * moved it there, or a change in the list's size has. A step under way
 * goes on.
 */
export function listKnownAt(state: Following, top: number): Following {
  return { ...state, knownTop: top };
}

/**
 * The viewer takes hold of the list, with a press, a finger or the
 * keyboard's focus: a step under way stops where it is. That alone does
 * not stop the list following; a scroll does.
 */
export function stepStopped(state: Following): Following {
  return { ...state, step: undefined };
}

/**
 * The list is found at `top`: the browser says it has scrolled, or the
 * page looks before it moves it. A list found where the page last put it
 * has not been moved by anyone else. Anything else is the viewer's doing,
 * during a step as at any other time: the list stops following, and a step
 * under way is over.
 */
export function listScrolled(state: Following, top: number): Following {
  if (samePlace(top, state.knownTop)) return state;
  return { following: false, step: undefined, knownTop: top };
}

/** The viewer asks the list to follow again. */
export function followingResumed(state: Following): Following {
  return { ...state, following: true };
}

/** What of the list's layout places it, in CSS pixels along the block axis. */
export interface ListMeasures {
  /** The start of the first row to keep in view, from the start of the list. */
  readonly fromStart: number;
  /** The end of the last row to keep in view, from the start of the list. */
  readonly toEnd: number;
  /**
   * The starts of the rows after the first one to keep in view, as far as
   * the last one's, in the list's order, from the start of the list. None
   * where the first row and the last are the same. Given only where the
   * list may be seen through a short part of it, with the text view as a
   * sheet or in a wide screen's panel that cuts the list off (`followTop`
   * says why); without them the list is placed as it is where all of it is
   * in view.
   */
  readonly laterStarts?: readonly number[] | undefined;
  /** How much of the list is in view at once. */
  readonly viewSize: number;
  /** How much of the view's start is covered: the column headings, which stay. */
  readonly coveredStart: number;
  /**
   * How much of the view's end is covered: the fade into the surface, and
   * whatever of the area's end is out of view (`coveredEnd`).
   */
  readonly coveredEnd: number;
  /** How far the list can scroll. */
  readonly maxTop: number;
}

/**
 * The least of the list that must be in view, under its column headings
 * and clear of the fade, for the list to follow within that part: a short
 * row. With less of it in view the list follows as if all of it were.
 */
export const LEAST_IN_VIEW_PX = 64;

/**
 * How much of the view's end is covered. The list's own end fades into
 * the surface. And on a narrow screen the area's end may be out of view,
 * under the replay controls, while its start is in view: with the text
 * view as a sheet that is how the list stands once the sheet is put up.
 * On a wide screen it may be past the end of the panel, which scrolls
 * within itself. The list then keeps the next event in view in the part
 * of it that can be seen, clear of the fade above the controls or at the
 * panel's end, which is as long as its own. `hiddenEnd` is how much of the
 * area's end is out of view.
 */
export function coveredEnd(measures: {
  readonly fade: number;
  readonly hiddenEnd: number;
  readonly viewSize: number;
  readonly coveredStart: number;
}): number {
  const { fade, hiddenEnd, viewSize, coveredStart } = measures;
  const inView = viewSize - coveredStart - fade - hiddenEnd;
  return hiddenEnd > 0 && inView >= LEAST_IN_VIEW_PX ? fade + hiddenEnd : fade;
}

/**
 * Where the list scrolls to when it follows. The first row to keep in view,
 * the current event's, is put first, just under the column headings, so
 * that what comes next is below it and what has passed is above, out of
 * view. Where the rows from it to the next event's do not all fit, the list
 * is asked to keep the next event in view before anything else: the next
 * event's row is kept whole at the end instead, clear of the fade, and the
 * rows before it are in view as far as there is room.
 *
 * With the text view as a sheet, whose list may be followed in the short
 * part of it above the replay controls, or in a wide screen's panel that
 * cuts the list off, a row cut through under the column headings would be
 * much of what is seen; so there, given the rows' starts
 * (`laterStarts`), the first of the rows after the current one that leaves
 * the next event's row whole above the fade is put first instead. Where
 * even the next event's row alone does not fit, it is put first, and its
 * start is what is seen.
 */
export function followTop(measures: ListMeasures): number {
  const fromFirst = measures.fromStart - measures.coveredStart;
  const toLast = measures.toEnd - (measures.viewSize - measures.coveredEnd);
  const { laterStarts } = measures;
  const top =
    fromFirst >= toLast || laterStarts === undefined
      ? Math.max(fromFirst, toLast, 0)
      : Math.max(
          (laterStarts.find(
            (start) => start - measures.coveredStart >= toLast,
          ) ??
            laterStarts.at(-1) ??
            measures.fromStart) - measures.coveredStart,
          0,
        );
  return Math.round(Math.min(top, Math.max(measures.maxTop, 0)));
}
