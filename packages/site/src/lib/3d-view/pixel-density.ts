import type { Viewer } from "cesium";

/** The most canvas pixels drawn per CSS pixel, along each side. */
const MAX_PIXEL_DENSITY = 2;

/**
 * Draws at the screen's own pixel density, and keeps doing so as it
 * changes. Returns a function that stops following it.
 *
 * CesiumJS by default draws one canvas pixel per CSS pixel, which looks
 * coarse on a dense screen. The density is followed up to a limit that
 * keeps the cost down on phones with very dense screens. It changes when
 * the page is zoomed or the window moves to another screen, with or without
 * a resize. A media query for the current density reports the change once,
 * so a new one is made after each.
 */
export function drawAtScreenDensity(viewer: Viewer): () => void {
  viewer.useBrowserRecommendedResolution = false;
  let densityQuery: MediaQueryList | undefined;
  const applyPixelDensity = () => {
    const density = window.devicePixelRatio;
    viewer.resolutionScale = Math.min(density, MAX_PIXEL_DENSITY) / density;
    densityQuery?.removeEventListener("change", applyPixelDensity);
    densityQuery = window.matchMedia(`(resolution: ${String(density)}dppx)`);
    densityQuery.addEventListener("change", applyPixelDensity);
  };
  applyPixelDensity();
  return () => {
    densityQuery?.removeEventListener("change", applyPixelDensity);
  };
}
