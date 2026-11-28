/**
 * The viewer's choice of units: metric by default, with an imperial switch
 * (docs/spec/site.md, "Units and times"), remembered in their browser.
 *
 * There is one choice for the whole page: the root layout provides it, and
 * the text view's switch and the one in the settings (Settings.svelte)
 * both show it and change it, so the two never disagree.
 *
 * What is stored: one item in the browser's localStorage, under the key
 * "open-launch-tracker:units", whose value is the word "metric" or
 * "imperial". It is written only when the viewer uses the switch, stays on
 * their device, is sent nowhere and says nothing about who they are. It is
 * a setting, not analytics, so it needs no consent.
 *
 * Where the browser refuses storage, as some do in private windows, the
 * choice lasts until the page is left.
 */
import { createContext } from "svelte";
import type { UnitSystem } from "#lib/format.js";

const STORAGE_KEY = "open-launch-tracker:units";

export interface UnitsPreference {
  /** The units to show distances and speeds in. */
  readonly units: UnitSystem;
  /** Changes the units, and remembers the choice. */
  choose(units: UnitSystem): void;
}

/**
 * The viewer's units. Call it while a component initializes. It is metric
 * until the browser's remembered choice has been read, which happens once
 * the component is mounted, so a prerendered page and the browser's first
 * render agree.
 */
export function createUnitsPreference(): UnitsPreference {
  let units = $state<UnitSystem>("metric");

  $effect(() => {
    try {
      if (localStorage.getItem(STORAGE_KEY) === "imperial") units = "imperial";
    } catch {
      // No storage: metric, until the viewer chooses.
    }
  });

  return {
    get units() {
      return units;
    },
    choose(chosen) {
      units = chosen;
      try {
        localStorage.setItem(STORAGE_KEY, chosen);
      } catch {
        // No storage: the choice lasts while the page does.
      }
    },
  };
}

const [getContext, setContext] = createContext<UnitsPreference>();

/** For the root layout: makes the viewer's units readable below it. */
export function provideUnitsPreference(): UnitsPreference {
  return setContext(createUnitsPreference());
}

/** The viewer's units. Call it while a component initializes. */
export function getUnitsPreference(): UnitsPreference {
  return getContext();
}
