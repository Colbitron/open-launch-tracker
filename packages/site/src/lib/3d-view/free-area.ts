// The part of the canvas the interface does not cover. On a wide screen
// the page's panel lies over the canvas's inline end and the replay
// controls over its block end; the page's layout says how much of each, in
// two custom properties (--view3d-covered-inline-end and
// --view3d-covered-block-end, registered as lengths in app.css; the second
// is measured). The 3D
// view component lays an element over what is left, which this module
// measures. So the free part follows the layout however it changes: the
// window's size, the page's zoom, the replay controls arriving after the
// viewer exists, and the reading direction, since the element is placed
// with logical properties. On a narrow screen the sheet lies over the
// canvas's block end, and the layout says so in the same property.
//
// The layout also says where the whole Earth's disc is put, in a third
// property, --view3d-earth-in: the middle of the free part, on a wide
// screen and with the sheet, or the middle of the canvas
// (`Viewport.earthIn` in camera-pose.ts says which is for what). It is
// read with the sizes, when one of them changes; the layouts that differ
// in it differ in the free part's size too.
//
// The layout can say how much the interface covers of the canvas's block
// start too (--view3d-covered-block-start): on a narrow screen, the site
// name's box. The free part then moves without changing size when that
// shrinks as the block end's grows, so the element over it is laid in one
// from the canvas's top to the free part's end, and both are watched.
//
// This module does not need CesiumJS.
import type { Viewport } from "#lib/3d-view/camera-pose.js";

export interface FreeArea {
  /** The canvas and its free part, as last measured. */
  viewport: () => Viewport;
  /**
   * Calls a listener whenever the canvas or its free part changes size, and
   * once at the start. Returns a function that stops it.
   */
  onChange: (listener: () => void) => () => void;
  /** Stops watching. */
  destroy: () => void;
}

/**
 * Watches the canvas's free part: `free` is the element laid over it, in an
 * element from the canvas's top to the free part's end, and `container` the
 * element the canvas fills.
 */
export function watchFreeArea(
  container: HTMLElement,
  free: HTMLElement,
): FreeArea {
  const listeners = new Set<() => void>();
  let measured: Viewport | undefined;
  const measure = (): Viewport => {
    const all = container.getBoundingClientRect();
    const part = free.getBoundingClientRect();
    return {
      width: container.clientWidth,
      height: container.clientHeight,
      earthIn:
        getComputedStyle(free).getPropertyValue("--view3d-earth-in").trim() ===
        "free-part"
          ? "free-part"
          : "canvas",
      free: {
        left: part.left - all.left,
        top: part.top - all.top,
        right: part.right - all.left,
        bottom: part.bottom - all.top,
      },
    };
  };
  // Layout is read only when a size has changed, never for each frame.
  const resizeObserver = new ResizeObserver(() => {
    measured = undefined;
    for (const listener of listeners) listener();
  });
  resizeObserver.observe(container);
  resizeObserver.observe(free);
  if (free.parentElement !== null) resizeObserver.observe(free.parentElement);
  return {
    viewport: () => (measured ??= measure()),
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    destroy() {
      resizeObserver.disconnect();
      listeners.clear();
    },
  };
}
