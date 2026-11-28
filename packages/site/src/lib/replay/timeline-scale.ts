/**
 * How the timeline maps a moment on the mission clock to a place along its
 * length, and a place back to a moment. This is the only code that knows:
 * the timeline places every mark and its thumb with a scale's `placeOf`,
 * and reads the pointer and the keys back with its `secondsAt`.
 *
 * A place is a number from 0, the start of the replay span, to 1, its end.
 *
 * There are several scales, and the viewer chooses (ReplayControls):
 *
 * - **compressed**, the default. A mission's events crowd at its two ends:
 *   the launch, and whatever it ends with, a landing, a splashdown, a
 *   deployment, an arrival. Between them there may be hours or years with
 *   next to nothing. So the timeline is straight, in proportion to time,
 *   for the first minutes after T-zero and for the last minutes before the
 *   mission's last event, and logarithmic between: from either of the two
 *   the room a stretch gets falls off with its distance, so each tenfold
 *   step away, from minutes to tens of minutes to hours to days, is as
 *   wide as the last. A mission followed long after its last event is
 *   measured more and more from T-zero alone. `COMPRESSED_SHAPE` holds its
 *   numbers and says why each is what it is.
 * - **to scale**: in proportion to time over the whole span. Accurate, and
 *   on a long mission the launch is a few pixels wide.
 * - **even gaps**: the stretches where events crowd are in proportion to
 *   time, at one rate, and every quiet stretch between two events is
 *   drawn as wide as a short one, however long it lasts.
 *
 * To add a scale: name it in `TIMELINE_SCALE_KINDS`, give it a maker in
 * `MAKERS`, and name it in the message file (`player.scale`). Neither the
 * timeline nor the controls change.
 */
import type { MissionClockSpan } from "#lib/replay/clock.js";

export interface TimelineScale {
  /** Whether the timeline is in proportion to time over its whole length. */
  readonly toScale: boolean;
  /** The place of a mission-clock time, from 0 to 1; times outside the span land on its ends. */
  readonly placeOf: (missionClockSeconds: number) => number;
  /** The mission-clock time at a place; places outside 0 to 1 land on the span's ends. */
  readonly secondsAt: (place: number) => number;
}

/** The scales a viewer can choose between, in the order they are offered. */
export const TIMELINE_SCALE_KINDS = [
  "compressed",
  "to-scale",
  "even-gaps",
] as const;

export type TimelineScaleKind = (typeof TIMELINE_SCALE_KINDS)[number];

/** The scale a viewer who has chosen none is given. */
export const DEFAULT_TIMELINE_SCALE_KIND: TimelineScaleKind = "compressed";

/** Whether a value, such as one read from the browser's storage, names a scale. */
export function isTimelineScaleKind(
  value: unknown,
): value is TimelineScaleKind {
  return (TIMELINE_SCALE_KINDS as readonly unknown[]).includes(value);
}

/**
 * A scale from a measure: a function of mission-clock time that only ever
 * grows, and its inverse. A moment's place is how far its measure is from
 * the start's, as a share of the whole span's.
 */
function scaleFromMeasure(
  { startSeconds, endSeconds }: MissionClockSpan,
  measure: (missionClockSeconds: number) => number,
  secondsWithMeasure: (measured: number) => number,
  toScale: boolean,
): TimelineScale {
  const first = measure(startSeconds);
  const length = measure(endSeconds) - first;
  // A span with no length has one moment.
  if (!(length > 0)) {
    return { toScale: true, placeOf: () => 0, secondsAt: () => startSeconds };
  }
  return {
    toScale,
    placeOf: (missionClockSeconds) => {
      if (!(missionClockSeconds > startSeconds)) return 0;
      if (missionClockSeconds >= endSeconds) return 1;
      const place = (measure(missionClockSeconds) - first) / length;
      return Math.min(Math.max(place, 0), 1);
    },
    secondsAt: (place) => {
      if (!(place > 0)) return startSeconds;
      if (place >= 1) return endSeconds;
      const seconds = secondsWithMeasure(first + place * length);
      return Math.min(Math.max(seconds, startSeconds), endSeconds);
    },
  };
}

/** In proportion to time. */
function toScale(span: MissionClockSpan): TimelineScale {
  return scaleFromMeasure(
    span,
    (seconds) => seconds,
    (measured) => measured,
    true,
  );
}

/** The numbers that shape the compressed scale. */
export interface CompressedShape {
  /**
   * How long the timeline stays straight, in seconds: after T-zero, before
   * it, and before the last event. Beyond that it is logarithmic.
   */
  readonly straightSeconds: number;
  /**
   * The room the countdown gets, as a share of what the same stretch of
   * time gets after T-zero.
   */
  readonly countdownShare: number;
  /**
   * Whether the mission's last event is an anchor as T-zero is, with the
   * timeline straight before it. Without it, everything is measured from
   * T-zero alone.
   */
  readonly anchoredAtLastEvent: boolean;
}

/**
 * The compressed scale's shape, chosen by looking at four missions on a
 * screen 1440 CSS pixels wide and on a phone: a Falcon 9 launch of an hour,
 * Starship Flight 15 at 22.5 hours, a Moon mission of 26 days and a
 * telescope followed for five years (packages/site/README.md, "The
 * timeline's scales", has the numbers).
 *
 * - **Straight for two minutes.** A launch's first crowd of events comes
 *   just after that: engine cutoff, staging and the next ignition within
 *   seconds of each other, between two and three minutes after liftoff on
 *   Falcon 9 and Starship alike. The room a second gets there is greatest
 *   when the straight part ends about there. A shorter one gives the width
 *   to the empty first minute and takes it from the staging; a longer one,
 *   ten minutes say, costs a long mission half the room its ascent has.
 * - **The countdown at half width.** An hour of countdown has about as
 *   many events as eight minutes of ascent, most of them minutes apart.
 *   At full width it took nearly a quarter of Flight 15's timeline.
 * - **Anchored at the last event as well as at T-zero.** A logarithm from
 *   T-zero alone gives the last hour of Flight 15, with its deorbit burn,
 *   entry and catch, seven pixels of 1360. Measured from the nearer of
 *   the two, the landing has the room the launch has.
 * - **The last event counts for as much as the share of the mission that
 *   leads up to it.** A mission that ends with its last event, as one
 *   that ends with a landing does, has two equal anchors. A spacecraft
 *   followed for five years after a month's transfer has, in effect, one:
 *   at full weight the 18 quiet days before its arrival took 27% of the
 *   timeline and the 20 minutes of its arrival burn 12%, and its launch
 *   had a third less room. What follows the last event is measured from
 *   T-zero.
 */
export const COMPRESSED_SHAPE: CompressedShape = {
  straightSeconds: 120,
  countdownShare: 0.5,
  anchoredAtLastEvent: true,
};

/**
 * Straight near T-zero and near the mission's last event, and logarithmic
 * away from them; see the top of this file and {@link COMPRESSED_SHAPE}.
 */
export function compressedScale(
  span: MissionClockSpan,
  eventSeconds: readonly number[],
  shape: CompressedShape = COMPRESSED_SHAPE,
): TimelineScale {
  const { straightSeconds, countdownShare } = shape;
  // How far along a stretch that starts at an anchor reaches: in
  // proportion to time while it is straight, and by the logarithm after,
  // the two meeting with the same slope.
  const reach = (seconds: number) =>
    seconds <= straightSeconds
      ? seconds / straightSeconds
      : 1 + Math.log(seconds / straightSeconds);
  const secondsWithReach = (reached: number) =>
    reached <= 1
      ? reached * straightSeconds
      : straightSeconds * Math.exp(reached - 1);

  // The last event after T-zero, inside the span, and T-zero itself when
  // there is none.
  const last = eventSeconds.reduce(
    (latest, seconds) =>
      seconds <= span.endSeconds ? Math.max(latest, seconds) : latest,
    0,
  );
  // How much the last event counts for as an anchor, against T-zero's 1:
  // the share of the time after T-zero that leads up to it.
  const weight =
    shape.anchoredAtLastEvent && last > 0
      ? last / Math.max(span.endSeconds, last)
      : 0;
  // Where the two anchors give a stretch the same room, 1 / turn and
  // weight / (last - turn): T-zero is the anchor up to there, and the last
  // event from there on. Halfway, when they count the same.
  const turn = last / (1 + weight);
  const atTurn = reach(turn);
  const fromTurn = reach(last - turn);
  const atLast = atTurn + weight * fromTurn;

  return scaleFromMeasure(
    span,
    (seconds) => {
      if (seconds < 0) return -countdownShare * reach(-seconds);
      if (seconds <= turn) return reach(seconds);
      if (seconds <= last) {
        return atTurn + weight * (fromTurn - reach(last - seconds));
      }
      // After the last event: as far from T-zero as it is.
      return atLast + reach(seconds) - reach(last);
    },
    (measured) => {
      if (measured < 0) return -secondsWithReach(-measured / countdownShare);
      if (measured <= atTurn) return secondsWithReach(measured);
      if (measured <= atLast) {
        return last - secondsWithReach(fromTurn - (measured - atTurn) / weight);
      }
      return secondsWithReach(measured - atLast + reach(last));
    },
    false,
  );
}

/**
 * How long a stretch between two events is drawn as, at most, on the
 * even-gaps scale, in seconds: every longer one is as wide as this.
 */
export const EVEN_GAP_SECONDS = 30;

/**
 * Every stretch between two events, or between an event and an end of the
 * span, in proportion to time up to {@link EVEN_GAP_SECONDS}, and no wider
 * than that however long it lasts. Events outside the span, and repeated
 * times, divide nothing.
 */
function evenGaps(
  span: MissionClockSpan,
  eventSeconds: readonly number[],
): TimelineScale {
  const { startSeconds, endSeconds } = span;
  const inside = eventSeconds.filter(
    (seconds) => seconds > startSeconds && seconds < endSeconds,
  );
  // The times where one stretch ends and the next begins, with both ends,
  // and how far along each is: the running sum of the stretches' widths.
  const knots = [...new Set([startSeconds, ...inside, endSeconds])].sort(
    (a, b) => a - b,
  );
  const widths = [0];
  for (const [index, knot] of knots.entries()) {
    const next = knots[index + 1];
    if (next === undefined) break;
    widths.push((widths[index] ?? 0) + Math.min(next - knot, EVEN_GAP_SECONDS));
  }

  /** The value in `to` that matches `value` in `from`, both increasing. */
  const mapped = (
    value: number,
    from: readonly number[],
    to: readonly number[],
  ): number => {
    // The last knot at or before the value.
    let low = 0;
    let high = from.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if ((from[middle] ?? 0) <= value) low = middle;
      else high = middle;
    }
    const [fromLow, fromHigh] = [from[low] ?? 0, from[high] ?? 0];
    const [toLow, toHigh] = [to[low] ?? 0, to[high] ?? 0];
    if (!(fromHigh > fromLow)) return toLow;
    return (
      toLow + ((value - fromLow) / (fromHigh - fromLow)) * (toHigh - toLow)
    );
  };

  return scaleFromMeasure(
    span,
    (seconds) => mapped(seconds, knots, widths),
    (measured) => mapped(measured, widths, knots),
    // With every stretch shorter than the most a gap is drawn as, nothing
    // is squeezed.
    (widths.at(-1) ?? 0) >= endSeconds - startSeconds,
  );
}

const MAKERS: Record<
  TimelineScaleKind,
  (span: MissionClockSpan, eventSeconds: readonly number[]) => TimelineScale
> = {
  compressed: compressedScale,
  "to-scale": toScale,
  "even-gaps": evenGaps,
};

/**
 * The scale of one kind for a timeline over a replay span, given the
 * mission-clock times of the mission's events.
 */
export function createTimelineScale(
  kind: TimelineScaleKind,
  span: MissionClockSpan,
  eventSeconds: readonly number[],
): TimelineScale {
  const { startSeconds, endSeconds } = span;
  // No published mission has a span whose end is not a finite number, but
  // a scale made from one would put the thumb and the marks at no place at
  // all. Such a span is refused here, for every scale, and given one place:
  // the timeline is drawn still, with everything at its start, and every
  // place maps to one finite moment. That is a mapping, not a new state of
  // the timeline: the clock and the ends beside it would be as broken by
  // such a span, so the timeline is not where to say so.
  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds)) {
    const only = [startSeconds, endSeconds].find(Number.isFinite) ?? 0;
    return { toScale: true, placeOf: () => 0, secondsAt: () => only };
  }
  return MAKERS[kind](span, eventSeconds);
}

/** A move along the timeline made from the keyboard. */
export type TimelineStep =
  | "fine-back"
  | "fine-forward"
  | "small-back"
  | "small-forward"
  | "large-back"
  | "large-forward"
  | "start"
  | "end";

/**
 * The step a key pressed on the timeline makes, or undefined for a key
 * that is not one. An arrow key is a small step, and with Shift a fine
 * one; Page Up and Page Down a large one; Home and End go to the ends. The
 * arrow keys follow what is on screen: on a right-to-left page the timeline
 * is mirrored, and the arrow that points to its later end moves later.
 */
export function timelineStepForKey(
  key: string,
  { shift, rightToLeft }: { shift: boolean; rightToLeft: boolean },
): TimelineStep | undefined {
  const arrow = (forward: boolean): TimelineStep =>
    `${shift ? "fine" : "small"}-${forward ? "forward" : "back"}`;
  switch (key) {
    case "ArrowRight":
      return arrow(!rightToLeft);
    case "ArrowLeft":
      return arrow(rightToLeft);
    case "ArrowUp":
      return arrow(true);
    case "ArrowDown":
      return arrow(false);
    case "PageUp":
      return "large-forward";
    case "PageDown":
      return "large-back";
    case "Home":
      return "start";
    case "End":
      return "end";
    default:
      return undefined;
  }
}

/** The share of the timeline's length that one press of an arrow key moves. */
const SMALL_STEP = 1 / 1000;
/** The share that Page Up or Page Down moves. */
const LARGE_STEP = 1 / 20;

/**
 * The mission-clock time a keyboard step leads to, within the span.
 *
 * A step is a share of the timeline's length on the scale in force, a
 * thousandth for a small one and a twentieth for a large one, so a press
 * moves the thumb as far on screen wherever it stands and whichever scale
 * is chosen, and a thousand presses cross any mission. What that is on the
 * mission clock follows the scale. To scale it is the same everywhere, a
 * thousandth of the span: six seconds of a launch of under two hours, 84
 * seconds of Starship Flight 15. On the compressed scale it is one to
 * three seconds near T-zero and near the last event, where a second
 * matters, and minutes or hours in the long middle, where it does not.
 * Every step moves by at least one second and lands on a whole second, the
 * unit the mission clock shows.
 *
 * A fine step, Shift with an arrow key, is one second of mission clock on
 * every scale, wherever the clock stands: with it a keyboard reaches any
 * second of a long coast, where a small step is minutes.
 */
export function steppedSeconds(
  scale: TimelineScale,
  fromSeconds: number,
  step: TimelineStep,
): number {
  const startSeconds = scale.secondsAt(0);
  const endSeconds = scale.secondsAt(1);
  if (step === "start") return startSeconds;
  if (step === "end") return endSeconds;
  const within = (seconds: number) =>
    Math.min(Math.max(seconds, startSeconds), endSeconds);
  if (step === "fine-forward") return within(Math.floor(fromSeconds) + 1);
  if (step === "fine-back") return within(Math.ceil(fromSeconds) - 1);
  const share = step.startsWith("small") ? SMALL_STEP : LARGE_STEP;
  const place = scale.placeOf(fromSeconds);
  const moved = step.endsWith("forward")
    ? Math.max(
        Math.round(scale.secondsAt(place + share)),
        Math.floor(fromSeconds) + 1,
      )
    : Math.min(
        Math.round(scale.secondsAt(place - share)),
        Math.ceil(fromSeconds) - 1,
      );
  return within(moved);
}
