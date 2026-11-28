// The keys that move the camera, so that what a pointer can do to the view
// a keyboard can: the arrow keys take the camera round its center, as
// dragging does, and plus and minus move it nearer and farther, as
// scrolling does. They act while the canvas has the keyboard's focus.
//
// This module does not need CesiumJS.
import type { ViewCenterCamera } from "#lib/3d-view/view-center-camera.js";

/** What a key does: a turn to the camera's right and up, or a move nearer. */
const KEYS: Readonly<
  Record<string, { turn?: readonly [number, number]; nearer?: number }>
> = {
  // An arrow takes the camera round its center the way it points: the
  // right arrow to the camera's own right, so that what lay to the right
  // of the center comes round into view, and the up arrow up, to look down
  // on the center from higher. The same with Earth or a vehicle as the
  // center.
  ArrowLeft: { turn: [-1, 0] },
  ArrowRight: { turn: [1, 0] },
  ArrowUp: { turn: [0, 1] },
  ArrowDown: { turn: [0, -1] },
  "+": { nearer: 1 },
  // The key that carries the plus sign, pressed without Shift.
  "=": { nearer: 1 },
  "-": { nearer: -1 },
  _: { nearer: -1 },
};

/**
 * Moves a viewer's camera by the keys pressed on its canvas. A key held
 * down repeats. `onFailure` is told if CesiumJS throws. Returns a function
 * that stops it.
 */
export function moveCameraByKeyboard(
  canvas: HTMLCanvasElement,
  camera: Pick<ViewCenterCamera, "turn" | "zoom">,
  onFailure: (cause: unknown) => void,
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    // A key with a modifier is the browser's or the screen reader's.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const action = Object.hasOwn(KEYS, event.key) ? KEYS[event.key] : undefined;
    if (action === undefined) return;
    // The arrow keys would otherwise scroll the page.
    event.preventDefault();
    try {
      if (action.turn !== undefined) camera.turn(...action.turn);
      if (action.nearer !== undefined) camera.zoom(action.nearer);
    } catch (cause) {
      onFailure(cause);
    }
  };
  canvas.addEventListener("keydown", onKeyDown);
  return () => {
    canvas.removeEventListener("keydown", onKeyDown);
  };
}
