import type { ScreenSpaceCameraController } from "cesium";
import { reducedMotion } from "#lib/reduced-motion.js";

/**
 * Stops the globe when the pointer does, for as long as reduced motion is
 * asked for. Returns a function that stops following the preference.
 *
 * By default the globe keeps turning for a moment after a drag ends.
 * CesiumJS 1.147 skips inertia only at 1; at 0, which its documentation
 * gives for "no inertia", the globe still coasts for a fraction of a second.
 */
export function followMotionPreference(
  controller: ScreenSpaceCameraController,
): () => void {
  const { inertiaSpin, inertiaTranslate, inertiaZoom } = controller;
  const motion = reducedMotion();
  const applyMotionPreference = () => {
    controller.inertiaSpin = motion.matches ? 1 : inertiaSpin;
    controller.inertiaTranslate = motion.matches ? 1 : inertiaTranslate;
    controller.inertiaZoom = motion.matches ? 1 : inertiaZoom;
  };
  motion.addEventListener("change", applyMotionPreference);
  applyMotionPreference();
  return () => {
    motion.removeEventListener("change", applyMotionPreference);
  };
}
