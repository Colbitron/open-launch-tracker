/**
 * Whether the person looking has asked for reduced motion, for use in the
 * browser only. Anything that would move the camera, or anything else on
 * the page, without being asked to must check `matches` first, and listen
 * for `change` if it keeps running.
 */
export function reducedMotion(): MediaQueryList {
  return window.matchMedia("(prefers-reduced-motion: reduce)");
}
