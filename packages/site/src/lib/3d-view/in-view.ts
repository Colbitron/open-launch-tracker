// Whether a vehicle's marker is in view: on the near side of Earth, as the
// camera sees it, and inside the part of the canvas the interface leaves
// free (free-area.ts). A marker behind Earth is hidden, with its text; one
// outside the free part is off the canvas, or under the page's panel, the
// replay controls or the sheet. Either way the viewer cannot see where the
// vehicle is, which the page says in a notice while Earth is the view
// center (src/lib/mission/out-of-view.ts).
//
// At the free part's edge the answer does not flicker: a marker in view
// stays so until its whole image has left the free part, and one out of
// view stays so until its whole image is back inside, so a marker that
// rests on the edge, or moves along it, changes its answer once. Earth's
// edge needs no such band: a vehicle passes behind it once a lap, and what
// a hand on the globe does there the page's short hold takes up.
//
// This module does not need CesiumJS; mission-layer.ts asks it for each
// marker, for each frame drawn.
import type { Viewport } from "#lib/3d-view/camera-pose.js";
import { MARKER_SIZE } from "#lib/3d-view/marker-images.js";

/**
 * How far a marker's middle must be outside the free part to go out of
 * view, and inside it to come back in, in CSS pixels: half a marker's
 * image, so that the whole image has left, or is back.
 */
export const EDGE_BAND_PX = MARKER_SIZE / 2;

/**
 * Whether a marker is in view, given whether it was at the last frame.
 * `onCanvas` is the marker's middle on the canvas, in CSS pixels, or
 * undefined where Earth hides it or the camera cannot place it.
 *
 * A free part too small for the band, as when the sheet is up over a short
 * screen, takes a band of a quarter of its shorter side, so that a marker
 * in its middle can still come back into view.
 */
export function markerInView(
  wasInView: boolean,
  onCanvas: { readonly x: number; readonly y: number } | undefined,
  free: Viewport["free"],
): boolean {
  if (onCanvas === undefined) return false;
  const band = Math.max(
    0,
    Math.min(
      EDGE_BAND_PX,
      (free.right - free.left) / 4,
      (free.bottom - free.top) / 4,
    ),
  );
  // In view, it may go as far as the band outside; out of view, it must
  // come as far as the band inside.
  const inset = wasInView ? -band : band;
  return (
    onCanvas.x >= free.left + inset &&
    onCanvas.x <= free.right - inset &&
    onCanvas.y >= free.top + inset &&
    onCanvas.y <= free.bottom - inset
  );
}

/**
 * Whether a sphere hides a point from a camera, as the Moon hides a vehicle
 * behind it: the straight line from the camera to the point passes through
 * the sphere before it reaches the point. A camera inside the sphere is
 * hidden from nothing by it, since the sphere is drawn from outside only.
 * Every position is in the same frame, in meters.
 */
export function hiddenBySphere(
  cameraM: readonly [number, number, number],
  pointM: readonly [number, number, number],
  sphere: {
    readonly centerM: readonly [number, number, number];
    readonly radiusM: number;
  },
): boolean {
  const toPoint = [
    pointM[0] - cameraM[0],
    pointM[1] - cameraM[1],
    pointM[2] - cameraM[2],
  ] as const;
  const fromCenter = [
    cameraM[0] - sphere.centerM[0],
    cameraM[1] - sphere.centerM[1],
    cameraM[2] - sphere.centerM[2],
  ] as const;
  const dot = (a: readonly number[], b: readonly number[]) =>
    (a[0] ?? 0) * (b[0] ?? 0) +
    (a[1] ?? 0) * (b[1] ?? 0) +
    (a[2] ?? 0) * (b[2] ?? 0);
  const c = dot(fromCenter, fromCenter) - sphere.radiusM ** 2;
  if (c <= 0) return false;
  const a = dot(toPoint, toPoint);
  const b = 2 * dot(fromCenter, toPoint);
  const discriminant = b * b - 4 * a * c;
  if (a === 0 || discriminant <= 0) return false;
  // Where the line first meets the sphere, as a share of the way to the point.
  const entering = (-b - Math.sqrt(discriminant)) / (2 * a);
  return entering > 0 && entering < 1;
}
