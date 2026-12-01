// Whether the browser will give a WebGL context, which CesiumJS needs:
// without one there is no reason to download CesiumJS at all. This module
// does not need CesiumJS.

/** Whether the browser will give a WebGL context. */
export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    return context !== null;
  } catch {
    return false;
  }
}
