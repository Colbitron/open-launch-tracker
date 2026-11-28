// Where a vehicle's marker stands when the vehicle's 3D model is drawn at
// its position: beside the model, joined to it by a short tick, so that the
// model shows whole, as Orion's, drawn 7 to 12 pixels long, does under no
// marker, rather than the marker drawn on top of the model
// (docs/spec/3d-view.md, "Markers and models").
//
// The marker keeps its image, its size and its color. Only where it is
// drawn changes: an offset from the vehicle's published position on the
// canvas, which stays where the trajectory's line is joined, where "out of
// view" is judged from and where the camera turns about.
//
// - It stands beside a model drawn up to 25 pixels wide; a wider model has
//   it back on the position, on top, since it cannot stand clear within the
//   20 pixels it may stand from it. Once back, it stands beside again only
//   under 22 pixels, so that it does not flicker at the line.
// - A preview's marker, between its brackets, stands 26.5 pixels from the
//   position, 33 where approximate, so that its brackets clear the model
//   (BRACKETED_PX).
// - Off a model 40 pixels long or more it steps square to the model's
//   length, on the side nearer its text; off one under 24 pixels it steps
//   up and to the right (down and to the right for the lower of two
//   neighbors), and holds still as the model turns under it; between, it
//   turns evenly from one to the other.
// - It changes side no more than once a second, and slides there in a
//   straight line at no more than 40 pixels per 300 ms. It steps out and
//   back over 300 ms, except where it comes on show with its model already
//   there, when it starts beside.
//
// Nothing here needs CesiumJS: mission-layer.ts hands it what each frame
// measured and draws what it answers.
import type { ModelUnderMarker } from "#lib/3d-view/marker-text.js";

interface Offset {
  readonly x: number;
  readonly y: number;
}

/** A model drawn wider than twice this, in CSS pixels, has its marker on top of it. */
export const WIDEST_BESIDE_RADIUS_PX = 12.5;
/** Once on top, the marker stands beside again only under twice this. */
const BESIDE_AGAIN_RADIUS_PX = 11;
/** How far the marker's middle is from the position at least, less its own radius. */
const CLEAR_OF_POSITION_PX = 12.5;
/** The furthest the marker's middle is from the position. */
const FURTHEST_PX = 20;
const FURTHEST_APPROXIMATE_PX = 26;
/**
 * Where a preview's marker, between its brackets, stands from the position,
 * so that its brackets clear the model: about 26.5 px out (33 when
 * approximate).
 */
const BRACKETED_PX = 26.5;
const BRACKETED_APPROXIMATE_PX = 33;
/** Off a model shorter than this on screen the marker steps up or down and to the right. */
const SHORTEST_SQUARE_PX = 24;
/** Off a model this much longer than that it steps square to it. */
const TURN_SPAN_PX = 16;
/** How much nearer the side the other square side must be to change to it. */
const SIDE_HYSTERESIS = 0.3;
/** How far the nearest other position must be above or below for the marker to change its up or down. */
const UP_BAND_PX = 6;
/** How long a marker keeps its side after changing it. */
const HOLD_MS = 1000;
/** A whole step out or back takes at least this long. */
export const STEP_MS = 300;
/** The fastest the marker slides about its position, per STEP_MS. */
const SLIDE_PX = 40;
/** The longest a frame counts for in the easing. */
const LONGEST_FRAME_MS = 100;

/** The tick's ends: so far outside the marker's rim, and its least reach from the position. */
const TICK_OUTSIDE_RIM_PX = 1.5;
const TICK_LEAST_REACH_PX = 6;
/** A tick no longer than this is left out, and it fades in over the next TICK_FADE_PX. */
const TICK_SHORTEST_PX = 2.5;
const TICK_FADE_PX = 1.5;
export const TICK_WIDTH_PX = 1.25;
export const TICK_CASING_PX = 3.5;

/** The marker's drawn diameter, in CSS pixels (marker-images.ts). */
export const markerDiameterPx = (approximate: boolean, bracketed: boolean) =>
  bracketed ? 28 : approximate ? 26.5 : 15;

/** How far the marker's middle stands from the position, once beside. */
export const besideDistancePx = (approximate: boolean, bracketed: boolean) =>
  bracketed
    ? approximate
      ? BRACKETED_APPROXIMATE_PX
      : BRACKETED_PX
    : Math.min(
        CLEAR_OF_POSITION_PX + markerDiameterPx(approximate, bracketed) / 2,
        approximate ? FURTHEST_APPROXIMATE_PX : FURTHEST_PX,
      );

export const smoothstep = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

const unit = ({ x, y }: Offset): Offset => {
  const length = Math.hypot(x, y);
  return length === 0 ? { x: 0, y: 0 } : { x: x / length, y: y / length };
};

/** What a marker keeps from frame to frame. */
export interface BesideState {
  /** Whether its image was on show at the last frame. */
  onShow: boolean;
  /** How far it has stepped out, 0 on the position to 1 beside. */
  givenWay: number;
  /** Where it settles, as an offset from the position, while beside. */
  end: Offset;
  /** Where it is on its way there, before the step out is applied. */
  slide: Offset;
  /** Whether it steps up (true) or down and to the right off a short model. */
  up: boolean | undefined;
  /** Which of the model's two square sides it steps to. */
  sense: 1 | -1 | undefined;
  /** Until when, by the frame clock, it keeps its side. */
  heldUntilMs: number;
  /** Whether it is on top of a model drawn too wide to stand beside. */
  onTop: boolean;
  /** The half width of the model it last stood beside, for the tick. */
  radiusPx: number;
  /** Whether, at the last frame, the hold kept it from changing side. */
  heldBack: boolean;
}

export const newBesideState = (): BesideState => ({
  onShow: false,
  givenWay: 0,
  end: { x: 0, y: 0 },
  slide: { x: 0, y: 0 },
  up: undefined,
  sense: undefined,
  heldUntilMs: Number.NEGATIVE_INFINITY,
  onTop: false,
  radiusPx: 0,
  heldBack: false,
});

/**
 * A marker that comes to stand for other vehicles, as the shared one does
 * at a separation, takes its side afresh, as a new marker would: it keeps
 * where it is drawn, and slides from there to its new side.
 */
export function takeSideAfresh(state: BesideState): void {
  state.up = undefined;
  state.sense = undefined;
  state.heldUntilMs = Number.NEGATIVE_INFINITY;
  state.onTop = false;
  state.heldBack = false;
}

/** Where a marker not on show is drawn: on its position, with no tick. */
const NOT_ON_SHOW: BesideDrawn = Object.freeze({
  beside: false,
  anchor: Object.freeze({ x: 0, y: 0 }),
  drawn: Object.freeze({ x: 0, y: 0 }),
  tick: undefined,
  moving: false,
  wakeAtMs: undefined,
});

/** What a frame measured for one marker. */
export interface BesideFrame {
  /** Whether the marker's image is on show. */
  readonly onShow: boolean;
  /** The models of its vehicles as one (modelsUnderMarker), if any is on show. */
  readonly model: ModelUnderMarker | undefined;
  readonly approximate: boolean;
  readonly bracketed: boolean;
  /** The text placing's own flag: whether the nearest other marker is lower. */
  readonly above: boolean;
  /** How far the nearest other marker's position is above or below, if there is one. */
  readonly nearestRisePx: number | undefined;
  /** The frame clock, and the time since the last frame, in milliseconds. */
  readonly nowMs: number;
  readonly frameMs: number;
  readonly reducedMotion: boolean;
}

/** The tick as drawn: its middle as an offset from the position, its length between its caps' middles, its angle on the canvas (counterclockwise, from the right) and its opacity. */
export interface Tick {
  readonly middle: Offset;
  readonly lengthPx: number;
  readonly rotation: number;
  readonly opacity: number;
}

/** Where a marker is drawn this frame. */
export interface BesideDrawn {
  /** Whether it stands beside its model. */
  readonly beside: boolean;
  /** Where its text is placed from, as an offset from the position: where it settles while beside, the position otherwise. */
  readonly anchor: Offset;
  /** Where it is drawn, as an offset from the position. */
  readonly drawn: Offset;
  readonly tick: Tick | undefined;
  /** Whether it is still on its way, so another frame is needed. */
  readonly moving: boolean;
  /**
   * When, by the frame clock, the hold that kept it from changing side
   * ends, so that a frame is needed then; undefined where nothing waits.
   */
  readonly wakeAtMs: number | undefined;
}

/** Moves `from` toward `to` by no more than `step`. */
const toward = (from: Offset, to: Offset, step: number): Offset => {
  const gap = Math.hypot(to.x - from.x, to.y - from.y);
  if (gap <= step) return to;
  return {
    x: from.x + ((to.x - from.x) / gap) * step,
    y: from.y + ((to.y - from.y) / gap) * step,
  };
};

/**
 * Where the marker settles beside a model: the end offset, with the side
 * chosen and held as the module's comment says. Changes `state`'s up,
 * sense and hold.
 */
function endBeside(
  state: BesideState,
  model: ModelUnderMarker,
  frame: BesideFrame,
): Offset {
  // Whether the hold allows a change, read once for the frame: a change of
  // up and the change of sense it brings are one change of side.
  const free = frame.nowMs >= state.heldUntilMs;
  state.heldBack = false;
  if (state.up === undefined) {
    state.up = frame.above;
  } else if (
    state.up !== frame.above &&
    free &&
    (frame.nearestRisePx === undefined || frame.nearestRisePx > UP_BAND_PX)
  ) {
    state.up = frame.above;
    state.heldUntilMs = frame.nowMs + HOLD_MS;
  } else if (state.up !== frame.above && !free) {
    state.heldBack =
      frame.nearestRisePx === undefined || frame.nearestRisePx > UP_BAND_PX;
  }
  const pref = unit({ x: 1, y: state.up ? -1 : 1 });
  const along = { x: model.to.x - model.from.x, y: model.to.y - model.from.y };
  const length = Math.hypot(along.x, along.y);
  const square = unit({ x: -along.y, y: along.x });
  const turned = Math.min(
    1,
    Math.max(0, (length - SHORTEST_SQUARE_PX) / TURN_SPAN_PX),
  );
  const dot = square.x * pref.x + square.y * pref.y;
  if (turned === 0 || state.sense === undefined) {
    state.sense = dot >= 0 ? 1 : -1;
  } else if (-state.sense * dot > state.sense * dot + SIDE_HYSTERESIS) {
    if (free) {
      state.sense = state.sense === 1 ? -1 : 1;
      state.heldUntilMs = frame.nowMs + HOLD_MS;
    } else {
      state.heldBack = true;
    }
  }
  const direction = unit({
    x: (1 - turned) * pref.x + turned * state.sense * square.x,
    y: (1 - turned) * pref.y + turned * state.sense * square.y,
  });
  // Halfway through the turn, with the side held against pref, the two can
  // cancel: the marker then takes pref.
  const n = direction.x === 0 && direction.y === 0 ? pref : direction;
  const distance = besideDistancePx(frame.approximate, frame.bracketed);
  return { x: n.x * distance, y: n.y * distance };
}

/**
 * Where a marker is drawn this frame, and its tick: moves `state` on by
 * one frame.
 */
export function besideStep(
  state: BesideState,
  frame: BesideFrame,
): BesideDrawn {
  const wasOnShow = state.onShow;
  const appearing = frame.onShow && !wasOnShow;
  if (!frame.onShow) {
    // Forgotten once, as it goes off show, not again at every frame.
    if (wasOnShow) Object.assign(state, newBesideState());
    return NOT_ON_SHOW;
  }
  state.onShow = true;
  const { model } = frame;
  if (model !== undefined) {
    if (model.radiusPx > WIDEST_BESIDE_RADIUS_PX) state.onTop = true;
    else if (model.radiusPx < BESIDE_AGAIN_RADIUS_PX) state.onTop = false;
  }
  const beside = model !== undefined && !state.onTop;
  if (beside) {
    state.radiusPx = model.radiusPx;
    state.end = endBeside(state, model, frame);
  }
  const target = beside ? 1 : 0;
  // On the position the slide has no place yet: the marker steps straight
  // out to where it settles.
  if (appearing || frame.reducedMotion || state.givenWay === 0) {
    if (beside) state.slide = state.end;
  }
  if (appearing || frame.reducedMotion) {
    state.givenWay = target;
  } else {
    const share = Math.min(LONGEST_FRAME_MS, Math.max(0, frame.frameMs));
    const step = share / STEP_MS;
    state.givenWay += Math.max(-step, Math.min(step, target - state.givenWay));
    // Off the model's side it keeps its last place, so it eases back the
    // way it stepped out.
    if (beside) {
      state.slide = toward(
        state.slide,
        state.end,
        (SLIDE_PX * share) / STEP_MS,
      );
    }
  }
  if (!beside && state.givenWay === 0) {
    state.up = undefined;
    state.sense = undefined;
  }
  // A change of side the hold kept back happens at the first frame after
  // it ends, which nothing else may ask for.
  if (!beside) state.heldBack = false;
  const out = smoothstep(state.givenWay);
  const drawn = { x: state.slide.x * out, y: state.slide.y * out };
  return {
    beside,
    anchor: beside ? state.end : { x: 0, y: 0 },
    drawn,
    tick: tickFor(
      drawn,
      markerDiameterPx(frame.approximate, frame.bracketed),
      state.radiusPx,
      out,
    ),
    moving:
      state.givenWay !== target ||
      (beside &&
        (state.slide.x !== state.end.x || state.slide.y !== state.end.y)),
    wakeAtMs: state.heldBack ? state.heldUntilMs : undefined,
  };
}

/**
 * The tick from a marker drawn at `drawn`, so wide, to a model so wide:
 * along the drawn offset, from just outside the marker's rim in to just
 * off the model's edge. Left out where that is shorter than
 * TICK_SHORTEST_PX, and faded in over the next TICK_FADE_PX, so it neither
 * pops in nor out as a model widens.
 */
function tickFor(
  drawn: Offset,
  diameterPx: number,
  radiusPx: number,
  out: number,
): Tick | undefined {
  const reach = Math.hypot(drawn.x, drawn.y);
  const outer = reach - diameterPx / 2 - TICK_OUTSIDE_RIM_PX;
  const inner = Math.max(radiusPx + 2, TICK_LEAST_REACH_PX);
  const lengthPx = outer - inner;
  if (out === 0 || lengthPx <= TICK_SHORTEST_PX) return undefined;
  const u = { x: drawn.x / reach, y: drawn.y / reach };
  const middle = (outer + inner) / 2;
  return {
    middle: { x: u.x * middle, y: u.y * middle },
    lengthPx,
    // Counterclockwise on the canvas, whose y runs down.
    rotation: Math.atan2(-u.y, u.x),
    opacity:
      out *
      Math.min(1, Math.max(0, (lengthPx - TICK_SHORTEST_PX) / TICK_FADE_PX)),
  };
}

/**
 * The tick's image: a line `lengthPx` long between its round caps'
 * middles, in the marker's color over its casing, lying along the image's
 * width.
 */
export function tickImage(
  lengthPx: number,
  colors: { mark: string; casing: string },
  pixelRatio: number,
): { canvas: HTMLCanvasElement; width: number; height: number } {
  const width = lengthPx + TICK_CASING_PX;
  const height = TICK_CASING_PX;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * pixelRatio);
  canvas.height = Math.ceil(height * pixelRatio);
  const context = canvas.getContext("2d");
  if (context === null) return { canvas, width, height };
  context.scale(canvas.width / width, canvas.height / height);
  context.lineCap = "round";
  const line = (lineWidth: number, color: string) => {
    context.beginPath();
    context.moveTo(TICK_CASING_PX / 2, height / 2);
    context.lineTo(TICK_CASING_PX / 2 + lengthPx, height / 2);
    context.lineWidth = lineWidth;
    context.strokeStyle = color;
    context.stroke();
  };
  line(TICK_CASING_PX, colors.casing);
  line(TICK_WIDTH_PX, colors.mark);
  return { canvas, width, height };
}
