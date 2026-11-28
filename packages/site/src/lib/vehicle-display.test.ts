// The viewer's choices of how vehicles are drawn: the rule that no vehicle
// is left with nothing to show it, and how the choices are kept.
import { expect, test } from "vitest";
import {
  DEFAULT_VEHICLE_DISPLAY,
  markerImageShown,
  markersStandIn,
  rememberedVehicleDisplay,
  rememberVehicleDisplay,
} from "#lib/vehicle-display.js";
import type { ChoiceStorage } from "#lib/vehicle-display.js";

function storageOf(items: Record<string, string> = {}): ChoiceStorage & {
  items: Record<string, string>;
} {
  return {
    items,
    getItem: (key) => items[key] ?? null,
    setItem: (key, value) => {
      items[key] = value;
    },
  };
}

const refusing: ChoiceStorage = {
  getItem: () => {
    throw new Error("Storage is refused.");
  },
  setItem: () => {
    throw new Error("Storage is refused.");
  },
};

test("markers and 3D models are both on to start with, at 140 pixels, lit by the camera", () => {
  expect(DEFAULT_VEHICLE_DISPLAY).toEqual({
    markers: true,
    models: true,
    modelLengthPx: 140,
    lighting: "camera",
  });
});

test("a marker is drawn whenever markers are on, and whenever a vehicle at it has no model on show", () => {
  // Markers on: drawn, beside the models.
  expect(markerImageShown({ markers: true }, [true, true])).toBe(true);
  // Markers off: left out only where every vehicle at it has its model.
  expect(markerImageShown({ markers: false }, [true, true])).toBe(false);
  expect(markerImageShown({ markers: false }, [true, false])).toBe(true);
  // Both off, or a mission with no models: no model is on show.
  expect(markerImageShown({ markers: false }, [false])).toBe(true);
});

test("the settings say that markers stand in only when both are off", () => {
  expect(markersStandIn({ markers: false, models: false })).toBe(true);
  expect(markersStandIn({ markers: false, models: true })).toBe(false);
  expect(markersStandIn({ markers: true, models: false })).toBe(false);
});

test("each choice is remembered as it is made, and read back", () => {
  const storage = storageOf();
  rememberVehicleDisplay(storage, "markers", false);
  rememberVehicleDisplay(storage, "modelLengthPx", 200);
  rememberVehicleDisplay(storage, "lighting", "sun-dim-night");
  expect(storage.items).toEqual({
    "open-launch-tracker:vehicle-markers": "off",
    "open-launch-tracker:vehicle-model-size": "200",
    "open-launch-tracker:vehicle-lighting": "sun-dim-night",
  });
  expect(rememberedVehicleDisplay(storage)).toEqual({
    markers: false,
    // Never chosen, so nothing is stored for it.
    models: true,
    modelLengthPx: 200,
    lighting: "sun-dim-night",
  });
});

test("a stored value a choice cannot have is passed over", () => {
  expect(
    rememberedVehicleDisplay(
      storageOf({
        "open-launch-tracker:vehicle-markers": "no",
        "open-launch-tracker:vehicle-models": "",
        // Outside the setting's ends, and not a whole number.
        "open-launch-tracker:vehicle-model-size": "1000",
        "open-launch-tracker:vehicle-lighting": "moon",
      }),
    ),
  ).toEqual(DEFAULT_VEHICLE_DISPLAY);
  expect(
    rememberedVehicleDisplay(
      storageOf({ "open-launch-tracker:vehicle-model-size": "140.5" }),
    ).modelLengthPx,
  ).toBe(140);
  // The slider's ends, 48 to 384: its largest is
  // kept, and a step past it is passed over.
  const size = (value: string) =>
    rememberedVehicleDisplay(
      storageOf({ "open-launch-tracker:vehicle-model-size": value }),
    ).modelLengthPx;
  expect([size("48"), size("384"), size("388")]).toEqual([48, 384, 140]);
  // A whole number between two of the slider's steps is brought to the
  // nearer, so that what is drawn is what the slider shows.
  expect(
    rememberedVehicleDisplay(
      storageOf({ "open-launch-tracker:vehicle-model-size": "151" }),
    ).modelLengthPx,
  ).toBe(152);
});

test("where the browser refuses its storage the choices start as they would, and choosing does not throw", () => {
  expect(rememberedVehicleDisplay(refusing)).toEqual(DEFAULT_VEHICLE_DISPLAY);
  expect(() => {
    rememberVehicleDisplay(refusing, "models", false);
  }).not.toThrow();
});
