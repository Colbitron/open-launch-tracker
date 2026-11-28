// The colors and type a mission is drawn in. ThreeDView.svelte sets them,
// from the tokens of the visual identity in app.css, as custom properties
// and as the font of the element the viewer draws in; they are read here as
// plain CSS values, so the drawing follows the identity without repeating
// it. This module does not need CesiumJS.

export interface MissionLook {
  /** The color of the part of a trajectory flown so far, and of markers. */
  flown: string;
  /** The color of the part of a trajectory still ahead. */
  ahead: string;
  /** The dark edge that keeps lines and markers legible on bright ground. */
  casing: string;
  /** The color of the text beside a marker. */
  labelText: string;
  /** The surface the text beside a marker sits on. */
  labelSurface: string;
  /** The font of the text beside a marker, as a CSS font value. */
  labelFont: string;
}

/** Reads the look of a mission from the element the viewer draws in. */
export function readMissionLook(element: Element): MissionLook {
  const style = getComputedStyle(element);
  const color = (name: string) => style.getPropertyValue(name).trim();
  return {
    flown: color("--view3d-flown"),
    ahead: color("--view3d-ahead"),
    casing: color("--view3d-casing"),
    labelText: color("--view3d-label-text"),
    labelSurface: color("--view3d-label-surface"),
    labelFont: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
  };
}
