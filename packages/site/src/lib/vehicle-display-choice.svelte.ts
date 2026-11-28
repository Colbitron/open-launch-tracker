/**
 * The viewer's choices of how vehicles are drawn on the globe, for the
 * page: markers, 3D models, and the models' size, each set in the settings
 * (Settings.svelte) and remembered in their browser. What the choices are,
 * what they come to and what is stored is in vehicle-display.ts, which
 * this only holds as state.
 *
 * Where the browser refuses storage, as some do in private windows, the
 * choices start as they would with nothing stored, and a choice lasts
 * until the page is left.
 */
import { createContext } from "svelte";
import {
  DEFAULT_VEHICLE_DISPLAY,
  rememberedVehicleDisplay,
  rememberVehicleDisplay,
} from "#lib/vehicle-display.js";
import type { ChoiceStorage, VehicleDisplay } from "#lib/vehicle-display.js";

/**
 * The browser's storage, reached only when it is read or written: in a
 * browser that refuses storage, even naming `localStorage` can throw.
 */
const browserStorage: ChoiceStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => {
    localStorage.setItem(key, value);
  },
};

export interface VehicleDisplayChoice {
  /** The choices as they stand. */
  readonly display: VehicleDisplay;
  /** Makes one choice, and remembers it. */
  choose<Choice extends keyof VehicleDisplay>(
    choice: Choice,
    value: VehicleDisplay[Choice],
  ): void;
}

/**
 * The viewer's choices. Call it while a component initializes. They are as
 * they start until the browser's remembered ones have been read, which
 * happens once the component is mounted, so a prerendered page and the
 * browser's first render agree. The 3D view is made only after the page
 * is up, which is later, so a viewer who switched 3D models off is never
 * sent a model's file.
 */
export function createVehicleDisplayChoice(): VehicleDisplayChoice {
  let display = $state.raw(DEFAULT_VEHICLE_DISPLAY);

  $effect(() => {
    display = rememberedVehicleDisplay(browserStorage);
  });

  return {
    get display() {
      return display;
    },
    choose(choice, value) {
      display = { ...display, [choice]: value };
      rememberVehicleDisplay(browserStorage, choice, value);
    },
  };
}

const [getContext, setContext] = createContext<VehicleDisplayChoice>();

/** For the root layout: makes the viewer's choices readable below it. */
export function provideVehicleDisplayChoice(): VehicleDisplayChoice {
  return setContext(createVehicleDisplayChoice());
}

/** The viewer's choices. Call it while a component initializes. */
export function getVehicleDisplayChoice(): VehicleDisplayChoice {
  return getContext();
}
