import type { Scene } from "cesium";

export interface DrawingStopsReports {
  /** Called if drawing stops because a frame failed. */
  onFailure: (cause: unknown) => void;
  /**
   * Called instead of onFailure if drawing stops because the browser took
   * the WebGL context away. This viewer cannot draw again; a new one may.
   */
  onContextLost: () => void;
}

/**
 * Reports when a viewer that started well stops drawing: a frame can fail,
 * or the browser can take the WebGL context away. A lost context can also
 * make the next frame fail, before or after the loss is reported, so a
 * failed frame on a lost context counts as the loss. Only one of the two
 * reports is ever made, and only once.
 *
 * CesiumJS learns of both inside its own callbacks, where destroying the
 * viewer would pull it out from under the code that is running. So the
 * report is made from a microtask, after that code has returned, and the
 * receiver is free to destroy the viewer and make another.
 *
 * Returns a function that stops watching; no report follows it.
 */
export function reportWhenDrawingStops(
  scene: Scene,
  canvas: HTMLCanvasElement,
  reports: DrawingStopsReports,
): () => void {
  let stopped = false;
  let watching = true;
  const stop = (report: () => void) => {
    if (stopped) return;
    stopped = true;
    queueMicrotask(() => {
      if (watching) report();
    });
  };
  const contextIsLost = () =>
    (
      canvas.getContext("webgl2") ?? canvas.getContext("webgl")
    )?.isContextLost() ?? false;
  const reportContextLoss = () => {
    stop(reports.onContextLost);
  };
  canvas.addEventListener("webglcontextlost", reportContextLoss);
  const stopListeningForRenderErrors = scene.renderError.addEventListener(
    (_scene: unknown, error: unknown) => {
      const lost = contextIsLost();
      stop(() => {
        if (lost) {
          reports.onContextLost();
        } else {
          reports.onFailure(error);
        }
      });
    },
  );
  return () => {
    watching = false;
    canvas.removeEventListener("webglcontextlost", reportContextLoss);
    stopListeningForRenderErrors();
  };
}
