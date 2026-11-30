// The marker that shows where a vehicle is, drawn on a canvas of our own:
// nothing is downloaded. Its shape says how the position is known, so that
// color alone never does: a ring for Predicted, a filled disc for Tracked,
// and a second, outer ring around either when the position is approximate.
// The text beside the marker says the same in words.
//
// A position in preview, where the plan puts a vehicle at a moment that has
// not happened, keeps those shapes, so that its label keeps its look, and
// is told from a position a vehicle has reached in two ways: it is in the
// color of the trajectory still ahead, not the marker color of what has
// been flown, and it stands between four corner brackets, as in a viewfinder.
import type { LineLabel } from "#lib/3d-view/mission-drawing.js";

/** The side of the marker's square image, in CSS pixels. */
export const MARKER_SIZE = 28;

export interface MarkerColors {
  /** The marker's own color, as a CSS color. */
  mark: string;
  /** The dark edge that keeps it legible on bright ground. */
  casing: string;
}

/** How far the corners of a preview's brackets are from the marker's middle, in CSS pixels. */
const BRACKET_CORNER = 12;
/** How long each arm of a bracket is, in CSS pixels. */
const BRACKET_ARM = 5;
/** How wide a bracket's dark casing is, in CSS pixels. */
const BRACKET_CASING = 4;
/**
 * How far a preview's brackets reach from the marker's middle as drawn: to
 * the outer point of a corner's casing, mitered, half the casing's width
 * beyond the corner along each side, about 19.8 CSS pixels.
 */
export const BRACKETS_REACH_PX =
  (BRACKET_CORNER + BRACKET_CASING / 2) * Math.SQRT2;

/**
 * Draws a marker for a position known in the given way, at so many canvas
 * pixels per CSS pixel. With `preview`, the marker is one of a position in
 * preview: `colors.mark` is then the color of what is still ahead, and
 * the brackets are drawn around it.
 */
export function markerImage(
  label: LineLabel,
  colors: MarkerColors,
  pixelRatio: number,
  preview = false,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.ceil(MARKER_SIZE * pixelRatio);
  const context = canvas.getContext("2d");
  if (context === null) return canvas;
  context.scale(pixelRatio, pixelRatio);
  context.translate(MARKER_SIZE / 2, MARKER_SIZE / 2);

  const disc = (radius: number, color: string) => {
    context.beginPath();
    context.arc(0, 0, radius, 0, 2 * Math.PI);
    context.fillStyle = color;
    context.fill();
  };
  const ring = (radius: number, width: number, color: string) => {
    context.beginPath();
    context.arc(0, 0, radius, 0, 2 * Math.PI);
    context.lineWidth = width;
    context.strokeStyle = color;
    context.stroke();
  };

  if (preview) {
    const brackets = (width: number, color: string) => {
      context.beginPath();
      for (const [x, y] of [
        [1, 1],
        [1, -1],
        [-1, -1],
        [-1, 1],
      ] as const) {
        context.moveTo(x * BRACKET_CORNER, y * (BRACKET_CORNER - BRACKET_ARM));
        context.lineTo(x * BRACKET_CORNER, y * BRACKET_CORNER);
        context.lineTo(x * (BRACKET_CORNER - BRACKET_ARM), y * BRACKET_CORNER);
      }
      context.lineWidth = width;
      context.strokeStyle = color;
      context.stroke();
    };
    brackets(BRACKET_CASING, colors.casing);
    brackets(1.5, colors.mark);
  }
  if (label.approximate) {
    ring(11, 4.5, colors.casing);
    ring(11, 1.5, colors.mark);
  }
  disc(7.5, colors.casing);
  disc(6, colors.mark);
  if (label.kind === "Predicted") disc(3, colors.casing);
  return canvas;
}
