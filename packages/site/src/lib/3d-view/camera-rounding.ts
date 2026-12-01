// Keeps a camera that nobody moves from being drawn again and again.
//
// In request-render mode CesiumJS draws a frame when the camera has moved
// since the last one, by comparing it with a copy to fifteen decimal places
// (CesiumJS 1.147, View.js, `checkForCameraUpdates`, at
// CesiumMath.EPSILON15). Before that it reads the camera's heading for its
// own `camera.changed` event (Camera.js, `_updateCameraChanged`), and the
// heading is read by taking the camera into a frame east-north-up of where
// it stands and back, which changes the last digits of its direction. At
// some camera places that change passes the comparison: measured on
// 2026-12-01, the home page's old globe, with nothing touched, drew 4.6
// frames a second for as long as it was open, while a mission page, whose
// camera stood elsewhere, drew none.
//
// So before CesiumJS compares, a camera that has moved by no more than such
// rounding since the frame before is put back exactly where it was. A
// camera moved by a hand, a move under way or the page's own code moves by
// many orders of magnitude more, and is let through.
import { Cartesian3 } from "cesium";
import type { Scene } from "cesium";

/**
 * The most a camera's vector may change, relative to its length, and still
 * be taken for rounding: a millionth of a millionth. At the home page's
 * camera, 24,000 km from Earth's center, that is 0.024 mm, far below any
 * move by hand or by the page's code.
 */
const ROUNDING = 1e-12;

const KEPT = ["position", "direction", "up", "right"] as const;

/**
 * Holds the scene's camera where it was while nothing but rounding moves
 * it. Returns a function that stops.
 */
export function holdCameraAgainstRounding(scene: Scene): () => void {
  const { camera } = scene;
  const held = {
    position: Cartesian3.clone(camera.position),
    direction: Cartesian3.clone(camera.direction),
    up: Cartesian3.clone(camera.up),
    right: Cartesian3.clone(camera.right),
  };
  const withinRounding = (now: Cartesian3, was: Cartesian3) => {
    const allowed = ROUNDING * Math.max(1, Cartesian3.magnitude(was));
    return (
      Math.abs(now.x - was.x) <= allowed &&
      Math.abs(now.y - was.y) <= allowed &&
      Math.abs(now.z - was.z) <= allowed
    );
  };
  // Raised before CesiumJS decides whether to draw, and before the
  // listeners the page adds later, which may move the camera on purpose.
  return scene.preUpdate.addEventListener(() => {
    const unmoved = KEPT.every((name) =>
      withinRounding(camera[name], held[name]),
    );
    for (const name of KEPT) {
      if (unmoved) Cartesian3.clone(held[name], camera[name]);
      else Cartesian3.clone(camera[name], held[name]);
    }
  });
}
