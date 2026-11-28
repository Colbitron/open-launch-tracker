// Where the text beside a vehicle's marker goes, so that it is read whole:
// inside the part of the canvas the interface leaves free, never off the
// canvas's edge and never under the page's panel or the replay controls,
// and clear of the vehicle's 3D model where one is drawn.
// This module does not need CesiumJS; mission-layer.ts hands the answer
// to it.
import type { Viewport } from "#lib/3d-view/camera-pose.js";

/** How far the text's surface begins from the marker's middle, beside it. */
const BESIDE_PX = 9;
/** How far the middle of the text is above or below the marker's, beside it. */
const BESIDE_RISE_PX = 14;
/** How far the text's surface is from the marker's middle, over or under it. */
const CLEAR_OF_MARKER_PX = 16;
/** The least room between the text's surface and the free part's edge. */
const MARGIN_PX = 4;

/** Where a marker's text goes, from the marker's middle, in CSS pixels. */
export interface TextPlace {
  /** Where the text's surface begins: to the right, or negative to the left. */
  readonly surfaceLeft: number;
  /** Where the middle of the text is: below, or negative above. */
  readonly middle: number;
}

/**
 * Where to put a marker's text. `marker` is the marker's middle on the
 * canvas, `text` the size of the text's surface, and `above` whether the
 * text would best go above the marker, away from its neighbor.
 *
 * - Beside the marker, on its right, a little above or below it.
 * - On its left where the right has no room, as near the canvas's end.
 * - Where neither side has room, as on a phone, whose canvas is narrower
 *   than twice a long text: over or under the marker, clear of it, and as
 *   near its middle as the free part allows.
 * - Under the marker, in each case, where the text would run off the top
 *   of the free part, and over it where it would run off the bottom.
 *
 * A marker outside the free part, under the panel, say, keeps its text
 * beside it, where it is covered with it.
 *
 * `widerPx` is how much wider than a plain marker this one is drawn, on
 * every side, as a marker between a preview's brackets is: the text keeps
 * that much further from its middle, clear of them.
 *
 * `rightFits`, for a marker standing beside its vehicle's model
 * (marker-beside.ts), says whether the text goes on the marker's right,
 * as tested from the vehicle's position rather than the marker, so that the
 * marker changing side never changes the text's: where it does not, the
 * text goes over or under the marker, never on its left, across the model.
 */
export function placeMarkerText(
  marker: { readonly x: number; readonly y: number },
  text: { readonly width: number; readonly height: number },
  free: Viewport["free"],
  above: boolean,
  widerPx = 0,
  rightFits?: boolean,
): TextPlace {
  const besidePx = BESIDE_PX + widerPx;
  const beside = (surfaceLeft: number, over: boolean): TextPlace => ({
    surfaceLeft,
    middle: over ? -BESIDE_RISE_PX : BESIDE_RISE_PX,
  });
  const inFreePart =
    marker.x >= free.left &&
    marker.x <= free.right &&
    marker.y >= free.top &&
    marker.y <= free.bottom;
  if (!inFreePart) return beside(besidePx, above);

  const left = free.left + MARGIN_PX;
  const right = free.right - MARGIN_PX;
  // Whether text whose middle is so far below the marker's stays within
  // the free part's top and bottom.
  const fits = (middle: number) =>
    marker.y + middle - text.height / 2 >= free.top + MARGIN_PX &&
    marker.y + middle + text.height / 2 <= free.bottom - MARGIN_PX;
  // Above or below as asked, unless only the other fits.
  const over = (rise: number) =>
    fits(above ? -rise : rise) || !fits(above ? rise : -rise) ? above : !above;

  // Beside a model the text is never put on the left, across it.
  const leftAllowed = rightFits === undefined;
  if (rightFits ?? marker.x + besidePx + text.width <= right) {
    return beside(besidePx, over(BESIDE_RISE_PX));
  }
  if (leftAllowed && marker.x - besidePx - text.width >= left) {
    return beside(-besidePx - text.width, over(BESIDE_RISE_PX));
  }
  const rise = CLEAR_OF_MARKER_PX + widerPx + text.height / 2;
  return {
    surfaceLeft:
      Math.max(left, Math.min(marker.x - text.width / 2, right - text.width)) -
      marker.x,
    middle: over(rise) ? -rise : rise,
  };
}

/**
 * Whether a marker's text fits on its right, with the marker's middle up to
 * `reachPx` from `position` in any direction (marker-beside.ts): tested
 * from the position, so that the answer is the same wherever about it the
 * marker stands. `widerPx` is as for `placeMarkerText`.
 */
export function textFitsRightOf(
  position: { readonly x: number },
  reachPx: number,
  textWidth: number,
  free: Viewport["free"],
  widerPx = 0,
): boolean {
  return (
    position.x + reachPx + BESIDE_PX + widerPx + textWidth <=
    free.right - MARGIN_PX
  );
}

/** A vehicle's 3D model as it lies on the canvas: from its base to its nose. */
export interface ModelUnderMarker {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
  /** Half its width. */
  readonly radiusPx: number;
}

/**
 * The models of the vehicles at one marker as one, for the text to keep
 * clear of: a booster and the ship it carries, before they separate, are
 * two models drawn end to end, and text kept clear of the booster's alone
 * lies across the ship. It runs from the base furthest from a nose to that
 * nose, as wide as the widest; for a single model it is that model.
 */
export function modelsUnderMarker(
  models: readonly ModelUnderMarker[],
): ModelUnderMarker | undefined {
  let whole: ModelUnderMarker | undefined;
  let longest = -1;
  const radiusPx = Math.max(0, ...models.map((model) => model.radiusPx));
  for (const base of models) {
    for (const nose of models) {
      const length = Math.hypot(
        nose.to.x - base.from.x,
        nose.to.y - base.from.y,
      );
      if (length > longest) {
        longest = length;
        whole = { from: base.from, to: nose.to, radiusPx };
      }
    }
  }
  return whole;
}

/** A marker within this share of a model's length from its base is at its base. */
const AT_BASE_SHARE = 0.25;
/** The room left between the text's surface and a model's edge. */
const CLEAR_OF_MODEL_PX = 3;

/**
 * The reach of a model's middle line along one axis, where it lies within
 * a band of the other: from `lowest` to `highest`, or undefined where none
 * of the line is in the band. `along` picks the axis the reach is on.
 */
function reachInBand(
  model: ModelUnderMarker,
  along: "x" | "y",
  bandFrom: number,
  bandTo: number,
): { lowest: number; highest: number } | undefined {
  const across = along === "x" ? "y" : "x";
  const [a, b] = [model.from, model.to];
  // The shares of the line, from 0 at its base to 1 at its nose, between
  // which it is inside the band.
  let [enters, leaves] = [0, 1];
  const run = b[across] - a[across];
  if (run === 0) {
    if (a[across] < bandFrom || a[across] > bandTo) return undefined;
  } else {
    const one = (bandFrom - a[across]) / run;
    const other = (bandTo - a[across]) / run;
    enters = Math.max(enters, Math.min(one, other));
    leaves = Math.min(leaves, Math.max(one, other));
    if (enters > leaves) return undefined;
  }
  const at = (share: number) => a[along] + (b[along] - a[along]) * share;
  return {
    lowest: Math.min(at(enters), at(leaves)),
    highest: Math.max(at(enters), at(leaves)),
  };
}

/**
 * Where to put a marker's text when one of its vehicles is drawn as a 3D
 * model, so that the text does not lie on the model: `placeMarkerText`'s
 * place, moved clear of the model's whole drawn extent.
 *
 * - With the marker at the model's base, as on a pad, the text first goes
 *   on the side the model is not on: under the marker where the model
 *   rises from it, and over it where the model hangs below.
 * - Then, where the text's surface would still touch the model, as it does
 *   wherever the marker is at the model's middle and the model stands
 *   steep, the text is moved the least that clears it, with
 *   CLEAR_OF_MODEL_PX to spare: sideways, away from the marker, past the
 *   model's edge where the text is beside the marker and still fits; or
 *   further up or down the way it was placed, past the end of the part of
 *   the model that lies over or under it. On a phone, where the text is
 *   over or under the marker, that is past the model's nose or its base.
 * - Where neither fits inside the free part, the other way up or down;
 *   and where nothing fits, `placeMarkerText`'s place, on the model.
 *
 * With no model, it is `placeMarkerText`'s place. `rightFits` is as there.
 */
export function placeMarkerTextClearOfModel(
  marker: { readonly x: number; readonly y: number },
  text: { readonly width: number; readonly height: number },
  free: Viewport["free"],
  above: boolean,
  widerPx: number,
  model: ModelUnderMarker | undefined,
  rightFits?: boolean,
): TextPlace {
  if (model === undefined) {
    return placeMarkerText(marker, text, free, above, widerPx, rightFits);
  }
  const length = Math.hypot(
    model.to.x - model.from.x,
    model.to.y - model.from.y,
  );
  const fromBase = Math.hypot(marker.x - model.from.x, marker.y - model.from.y);
  // Canvas positions are measured down from the top.
  const atBase = fromBase < AT_BASE_SHARE * length;
  const rises = model.to.y < model.from.y;
  const hangs = model.to.y > model.from.y;
  const base = placeMarkerText(
    marker,
    text,
    free,
    atBase ? (rises ? false : hangs ? true : above) : above,
    widerPx,
    rightFits,
  );

  const clearBy = model.radiusPx + CLEAR_OF_MODEL_PX;
  const surface = (place: TextPlace) => ({
    left: marker.x + place.surfaceLeft,
    right: marker.x + place.surfaceLeft + text.width,
    top: marker.y + place.middle - text.height / 2,
    bottom: marker.y + place.middle + text.height / 2,
  });
  const fits = (place: TextPlace) => {
    const at = surface(place);
    return (
      at.left >= free.left + MARGIN_PX &&
      at.right <= free.right - MARGIN_PX &&
      at.top >= free.top + MARGIN_PX &&
      at.bottom <= free.bottom - MARGIN_PX
    );
  };
  const at = surface(base);
  // The part of the model that lies over or under the text, and the part
  // beside it.
  const overOrUnder = reachInBand(
    model,
    "y",
    at.left - clearBy,
    at.right + clearBy,
  );
  const beside = reachInBand(model, "x", at.top - clearBy, at.bottom + clearBy);
  const touches =
    overOrUnder !== undefined &&
    overOrUnder.highest > at.top - clearBy &&
    overOrUnder.lowest < at.bottom + clearBy;
  if (!touches || beside === undefined) return base;

  const places: TextPlace[] = [];
  // Sideways, where the text is beside the marker: further the way it is.
  if (base.surfaceLeft >= 0) {
    places.push({
      surfaceLeft: beside.highest + clearBy - marker.x,
      middle: base.middle,
    });
  } else if (base.surfaceLeft + text.width <= 0) {
    places.push({
      surfaceLeft: beside.lowest - clearBy - text.width - marker.x,
      middle: base.middle,
    });
  }
  // Up or down: the way it was placed first, then the other.
  const over: TextPlace = {
    surfaceLeft: base.surfaceLeft,
    middle: overOrUnder.lowest - clearBy - text.height / 2 - marker.y,
  };
  const under: TextPlace = {
    surfaceLeft: base.surfaceLeft,
    middle: overOrUnder.highest + clearBy + text.height / 2 - marker.y,
  };
  const [sameWay, otherWay] = base.middle < 0 ? [over, under] : [under, over];
  places.push(sameWay);
  const moved = (place: TextPlace) =>
    Math.abs(place.surfaceLeft - base.surfaceLeft) +
    Math.abs(place.middle - base.middle);
  const nearest = places
    .filter(fits)
    .sort((one, other) => moved(one) - moved(other))[0];
  return nearest ?? (fits(otherWay) ? otherWay : base);
}

/** The room left between two markers' texts that are moved clear of each other. */
const TEXT_GAP_PX = 2;
/** The most times a marker's text is moved on to clear the text of others. */
const MOST_TEXT_MOVES = 6;

/** Where a text's surface lies on the canvas, in CSS pixels. */
export interface TextSurface {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * Where the middle of a marker's text goes, from the marker's middle, so
 * that it lies over no text already placed (`taken`), as that of three
 * markers within a few pixels of each other would: `place` is where it
 * would go alone.
 *
 * - It is moved on the way it leans, above the marker or below, a line of
 *   its own height at a time, until it is clear, at most MOST_TEXT_MOVES
 *   times.
 * - Where that would take any of it out of the free part, past its top or
 *   bottom with the margin, as under the site's name on a phone, it is
 *   moved on the same way only as far as clears the texts it lies over,
 *   which is less where they are shorter than it; then, failing that, on
 *   the other side of the marker, as far from it, a line at a time and
 *   then only as far as clears them: the first of these that leaves it
 *   clear inside the free part.
 * - Where none does, it is moved on the way it leans only as far as clears
 *   the others: clear of them, and as little out of the free part as that
 *   allows.
 *
 * A text that needs no move stays where it is, inside the free part or
 * not, as a marker's under the interface does.
 */
export function middleClearOfTexts(
  marker: { readonly x: number; readonly y: number },
  text: { readonly width: number; readonly height: number },
  place: TextPlace,
  taken: readonly TextSurface[],
  free: Viewport["free"],
): number {
  const surface = (middle: number): TextSurface => ({
    left: marker.x + place.surfaceLeft,
    right: marker.x + place.surfaceLeft + text.width,
    top: marker.y + middle - text.height / 2,
    bottom: marker.y + middle + text.height / 2,
  });
  const covered = (middle: number) => {
    const here = surface(middle);
    return taken.some(
      (other) =>
        here.left < other.right &&
        here.right > other.left &&
        here.top < other.bottom &&
        here.bottom > other.top,
    );
  };
  const inside = (middle: number) => {
    const here = surface(middle);
    return (
      here.top >= free.top + MARGIN_PX && here.bottom <= free.bottom - MARGIN_PX
    );
  };
  // Moved on from `from`, the way it is from the marker, until clear: a
  // line at a time, or `least`, only as far as clears what it lies over.
  const movedOn = (from: number, least: boolean) => {
    const up = from < 0;
    let middle = from;
    for (let moves = 0; moves < MOST_TEXT_MOVES; moves += 1) {
      const here = surface(middle);
      const over = taken.filter(
        (other) =>
          here.left < other.right &&
          here.right > other.left &&
          here.top < other.bottom &&
          here.bottom > other.top,
      );
      if (over.length === 0) break;
      if (!least) {
        middle += (text.height + TEXT_GAP_PX) * (up ? -1 : 1);
      } else if (up) {
        const top = Math.min(...over.map((other) => other.top));
        middle = top - TEXT_GAP_PX - text.height / 2 - marker.y;
      } else {
        const bottom = Math.max(...over.map((other) => other.bottom));
        middle = bottom + TEXT_GAP_PX + text.height / 2 - marker.y;
      }
    }
    return middle;
  };
  const leaning = movedOn(place.middle, false);
  if (leaning === place.middle || inside(leaning)) return leaning;
  const nearest = movedOn(place.middle, true);
  const found = [
    nearest,
    movedOn(-place.middle, false),
    movedOn(-place.middle, true),
  ].find((middle) => !covered(middle) && inside(middle));
  return found ?? nearest;
}

/** The widest a marker's text's surface can be and still lie in the free part. */
export function widestMarkerText(free: Viewport["free"]): number {
  return free.right - free.left - 2 * MARGIN_PX;
}

/**
 * A marker's text that names one or more vehicles, kept as narrow as `fits`
 * asks: on one line where that fits, and otherwise broken into lines, as
 * many names to a line as fit, so that every vehicle is still named. A line
 * may end between two names, and between the last name and the mark that
 * says how the position is known. A name is never broken, and a line too
 * wide for one name alone stays too wide.
 *
 * `text` makes the text from the names it is given, as the message does.
 * It is asked once more with a mark for each name, to find where in the
 * text the names fall and what the language puts between them. What comes
 * between two names (", and ") is broken at its first space: "…center
 * core," ending a line and "and Falcon Heavy second stage" beginning the
 * next. What comes after the last name (" · Predicted, approximate") is
 * broken at the first space after its first word, the separator: "…center
 * core ·" ending a line and "Predicted, approximate" the next. Other lines
 * of the text, as a Tracked position's last measurement, are left as they
 * are.
 */
export function breakBetweenNames(
  text: (names: readonly string[]) => string,
  names: readonly string[],
  fits: (line: string) => boolean,
): string {
  const whole = text(names);
  if (names.length === 0 || whole.split("\n").every(fits)) return whole;
  // Characters from the Private Use Area, which no name holds.
  const marks = names.map((_, index) => String.fromCodePoint(0xe000 + index));
  const lines = text(marks).split("\n");
  const index = lines.findIndex((line) => line.includes(marks[0] ?? ""));
  const line = lines[index] ?? "";
  const at = marks.map((mark) => line.indexOf(mark));
  if (at.some((place, n) => place < 0 || place <= (at[n - 1] ?? -1))) {
    return whole;
  }
  // The names, each with what comes between it and the next, split where
  // a line may end; and the mark after the last name.
  const pieces: string[] = [];
  let lead = line.slice(0, at[0]);
  names.forEach((name, n) => {
    const next = at[n + 1];
    const between = line.slice((at[n] ?? 0) + 1, next);
    const cut =
      next === undefined
        ? (/^\s*\S+\s+/.exec(between)?.[0].length ?? between.length)
        : between.search(/\s/) + 1 || between.length;
    pieces.push(lead + name + between.slice(0, cut));
    lead = between.slice(cut);
  });
  if (lead !== "") pieces.push(lead);
  const broken: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (current !== "" && !fits((current + piece).trimEnd())) {
      broken.push(current.trimEnd());
      current = piece;
    } else {
      current += piece;
    }
  }
  broken.push(current);
  lines[index] = broken.join("\n");
  return lines.join("\n");
}
