// How vehicles are drawn on the globe: the viewer's three choices, what
// they come to, and how they are kept in the browser. Plain functions and
// values, which vehicle-display.test.ts tests; the settings show the
// choices (Settings.svelte), vehicle-display-choice.svelte.ts holds them
// for the page, and the 3D view draws by them.
//
// - **Markers** and **3D models**, each on or off, both on to start with.
//   When both are on, the marker stands beside the model (marker-beside.ts).
// - **The size of the 3D models**, a length in CSS pixels, set by a slider
//   (vehicle-model-placing.ts, MODEL_LENGTH_PX).
// - **The light on the 3D models** (`VehicleLighting`), the camera's to
//   start with, with the Sun by day and a dimmer light at night, or the
//   Sun only, as the other choices.
//
// One rule sits under the two switches: **a vehicle is never left with
// nothing to show where it is.** A marker's image is drawn whenever
// markers are on, and also whenever one of its vehicles has no model on
// show: because the vehicle has none, because models are off or because
// its file has not arrived. However short a model is drawn, it is drawn
// (MODEL_LENGTH_PX). So with both off, markers are still drawn, and the
// settings say so. The text beside a
// marker stays in every case, so how a position is known is always said.
//
// What that leaves is a vehicle drawn as a model alone, with markers off.
// There the text stays beside the model, "out of view" is judged from the
// published position, and a pick on the model picks the vehicle
// (docs/spec/3d-view.md, "Markers and models").
import { MODEL_LENGTH_PX } from "#lib/3d-view/vehicle-model-placing.js";

/**
 * How the 3D models are lit (vehicle-models.ts):
 *
 * - `"camera"`: by a light that stays with the camera, so a model looks
 *   the same by day and by night. Where the viewer has not chosen.
 * - `"sun-dim-night"`: by the Sun where the vehicle is in sunlight, and by
 *   the camera's light, dimmed, in Earth's shadow. Named "Day and night"
 *   in the settings, in place of an earlier "Sun by day"; the stored value keeps its name, so that a viewer's choice
 *   already kept in the browser still holds.
 * - `"sun-only"`: by the Sun alone, so a vehicle in Earth's shadow is
 *   dark gray.
 */
export type VehicleLighting = "camera" | "sun-dim-night" | "sun-only";

export const VEHICLE_LIGHTINGS: readonly VehicleLighting[] = [
  "camera",
  "sun-dim-night",
  "sun-only",
];

export interface VehicleDisplay {
  readonly markers: boolean;
  readonly models: boolean;
  /** The size of the 3D models (MODEL_LENGTH_PX). */
  readonly modelLengthPx: number;
  /** The light on the 3D models. */
  readonly lighting: VehicleLighting;
}

export const DEFAULT_VEHICLE_DISPLAY: VehicleDisplay = {
  markers: true,
  models: true,
  modelLengthPx: MODEL_LENGTH_PX.start,
  lighting: "camera",
};

/**
 * Whether a marker's image is drawn, given, for each vehicle at the
 * marker, whether its model is on show. See the rule above.
 */
export function markerImageShown(
  display: Pick<VehicleDisplay, "markers">,
  modelsOnShow: readonly boolean[],
): boolean {
  return display.markers || !modelsOnShow.every(Boolean);
}

/**
 * Whether both switches are off, so that markers are drawn although they
 * are switched off: what the settings then say.
 */
export function markersStandIn(
  display: Pick<VehicleDisplay, "markers" | "models">,
): boolean {
  return !display.markers && !display.models;
}

/**
 * What is stored: one item for each choice in the browser's localStorage,
 * written only when the viewer chooses, as the night imagery's is
 * (night-imagery-choice.svelte.ts). They stay on the viewer's device, are
 * sent nowhere and say nothing about who they are: settings, not
 * analytics, so they need no consent.
 *
 *     open-launch-tracker:vehicle-markers      "on" or "off"
 *     open-launch-tracker:vehicle-models       "on" or "off"
 *     open-launch-tracker:vehicle-model-size   a whole number of pixels
 *     open-launch-tracker:vehicle-lighting     "camera", "sun-dim-night"
 *                                              or "sun-only"
 */
export const VEHICLE_DISPLAY_KEYS = {
  markers: "open-launch-tracker:vehicle-markers",
  models: "open-launch-tracker:vehicle-models",
  modelLengthPx: "open-launch-tracker:vehicle-model-size",
  lighting: "open-launch-tracker:vehicle-lighting",
} as const;

/** A browser's storage, or what stands for it: both may throw. */
export interface ChoiceStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

function stored(storage: ChoiceStorage, key: string): string | undefined {
  try {
    return storage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

const onOrOff = (value: string | undefined) =>
  value === "on" ? true : value === "off" ? false : undefined;

/**
 * A stored size: a whole number within the setting's ends, brought to the
 * nearest of the slider's steps, so that what is drawn is what the slider
 * shows; or undefined for anything else, so that a value from an older
 * range, or one written by hand, falls back to where the setting starts.
 */
function sizeWithin(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const size = Number(value);
  const { least, most, step } = MODEL_LENGTH_PX;
  return size >= least && size <= most
    ? least + Math.round((size - least) / step) * step
    : undefined;
}

/**
 * The viewer's choices as the browser remembers them: for each one, what
 * is stored if it is a value the choice can have, and where it starts
 * otherwise, as when nothing is stored or the browser refuses its storage.
 */
export function rememberedVehicleDisplay(
  storage: ChoiceStorage,
): VehicleDisplay {
  return {
    markers:
      onOrOff(stored(storage, VEHICLE_DISPLAY_KEYS.markers)) ??
      DEFAULT_VEHICLE_DISPLAY.markers,
    models:
      onOrOff(stored(storage, VEHICLE_DISPLAY_KEYS.models)) ??
      DEFAULT_VEHICLE_DISPLAY.models,
    modelLengthPx:
      sizeWithin(stored(storage, VEHICLE_DISPLAY_KEYS.modelLengthPx)) ??
      DEFAULT_VEHICLE_DISPLAY.modelLengthPx,
    lighting:
      VEHICLE_LIGHTINGS.find(
        (lighting) =>
          lighting === stored(storage, VEHICLE_DISPLAY_KEYS.lighting),
      ) ?? DEFAULT_VEHICLE_DISPLAY.lighting,
  };
}

/**
 * Stores one choice. Where the browser refuses, nothing is stored and the
 * choice lasts while the page does.
 */
export function rememberVehicleDisplay<Choice extends keyof VehicleDisplay>(
  storage: ChoiceStorage,
  choice: Choice,
  value: VehicleDisplay[Choice],
): void {
  try {
    storage.setItem(
      VEHICLE_DISPLAY_KEYS[choice],
      typeof value === "boolean" ? (value ? "on" : "off") : String(value),
    );
  } catch {
    // No storage.
  }
}
