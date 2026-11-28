/**
 * The viewer's choice of whether Earth's night side shows the night
 * imagery, NASA's picture of the Earth at night with its city lights
 * (src/lib/3d-view/day-night.ts): on by default, with a switch in the
 * settings (Settings.svelte), remembered in their browser.
 *
 * What is stored: one item in the browser's localStorage, under the key
 * "open-launch-tracker:night-imagery", whose value is the word "on" or
 * "off". It is written only when the viewer uses the switch, stays on
 * their device, is sent nowhere and says nothing about who they are. It is
 * a setting, not analytics, so it needs no consent.
 *
 * Where the browser refuses storage, as some do in private windows, the
 * night imagery is on, and a choice lasts until the page is left. A stored
 * value that is neither word is passed over.
 */
import { createContext } from "svelte";

const STORAGE_KEY = "open-launch-tracker:night-imagery";

export interface NightImageryChoice {
  /** Whether the night side shows the night imagery. */
  readonly on: boolean;
  /** Switches it on or off, and remembers the choice. */
  choose(on: boolean): void;
}

/**
 * What the browser remembers the viewer chose, or undefined: when nothing
 * is stored, when what is stored is neither word, and when the browser
 * refuses its storage.
 */
export function rememberedNightImagery(): boolean | undefined {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "on" ? true : stored === "off" ? false : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The viewer's choice. Call it while a component initializes. It is on
 * until the browser's remembered choice has been read, which happens once
 * the component is mounted, so a prerendered page and the browser's first
 * render agree. The 3D view asks for the night imagery's tiles only after
 * the page is up, which is later, so a viewer who switched it off is never
 * sent them.
 */
export function createNightImageryChoice(): NightImageryChoice {
  let on = $state(true);

  $effect(() => {
    const remembered = rememberedNightImagery();
    if (remembered !== undefined) on = remembered;
  });

  return {
    get on() {
      return on;
    },
    choose(chosen) {
      on = chosen;
      try {
        localStorage.setItem(STORAGE_KEY, chosen ? "on" : "off");
      } catch {
        // No storage: the choice lasts while the page does.
      }
    },
  };
}

const [getContext, setContext] = createContext<NightImageryChoice>();

/** For the root layout: makes the viewer's choice readable below it. */
export function provideNightImageryChoice(): NightImageryChoice {
  return setContext(createNightImageryChoice());
}

/** The viewer's choice. Call it while a component initializes. */
export function getNightImageryChoice(): NightImageryChoice {
  return getContext();
}
