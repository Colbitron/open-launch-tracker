/**
 * The viewer's "Data saver": while it is on, the globe is drawn from the
 * imagery the site holds, and nothing sharper is asked of the data host
 * (src/lib/3d-view/imagery-reachable.ts). A switch in the settings
 * (Settings.svelte), remembered in the browser, so that a viewer can keep
 * the sharper imagery from loading, with a default from the browser's
 * hint.
 *
 * Until the viewer flips it, it is on where the browser says to save data
 * or that the connection is slow (`dataSaverByDefault`), and off
 * otherwise. Once flipped, their choice is remembered and always wins.
 *
 * What is stored: one item in the browser's localStorage, under the key
 * "open-launch-tracker:data-saver", whose value is the word "on" or "off".
 * It is written only when the viewer uses the switch, stays on their
 * device, is sent nowhere and says nothing about who they are. It is a
 * setting, not analytics, so it needs no consent. The browser's hint is
 * read on the device and sent nowhere either.
 *
 * Where the browser refuses storage, as some do in private windows, the
 * default holds, and a choice lasts until the page is left. A stored value
 * that is neither word is passed over.
 */
import { createContext } from "svelte";

const STORAGE_KEY = "open-launch-tracker:data-saver";

/**
 * What the browser says of its connection: the Network Information API's
 * `navigator.connection`, which Chrome-based browsers have and Safari and
 * Firefox do not.
 */
export interface ConnectionHint {
  /** The viewer asked their browser to save data. */
  readonly saveData?: boolean | undefined;
  /** How fast the connection looks: "slow-2g", "2g", "3g" or "4g". */
  readonly effectiveType?: string | undefined;
}

/** The connections slow enough for the saver to be on to start with. */
const SLOW = new Set(["slow-2g", "2g", "3g"]);

/**
 * Whether the data saver is on for a viewer who has never flipped it: on
 * where the browser says to save data or that the connection is 3G or
 * slower, and off otherwise, as where the browser says nothing. Timing
 * real downloads to judge the connection is left for later.
 */
export function dataSaverByDefault(
  connection: ConnectionHint | undefined,
): boolean {
  if (connection === undefined) return false;
  return (
    connection.saveData === true ||
    (connection.effectiveType !== undefined &&
      SLOW.has(connection.effectiveType))
  );
}

/** The browser's hint, where it gives one. */
function connectionHint(): ConnectionHint | undefined {
  return (navigator as Navigator & { connection?: ConnectionHint }).connection;
}

export interface DataSaverChoice {
  /** Whether the data saver is on. */
  readonly on: boolean;
  /** Switches it on or off, and remembers the choice. */
  choose(on: boolean): void;
}

/**
 * What the browser remembers the viewer chose, or undefined: when nothing
 * is stored, when what is stored is neither word, and when the browser
 * refuses its storage.
 */
export function rememberedDataSaver(): boolean | undefined {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "on" ? true : stored === "off" ? false : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The viewer's choice. Call it while a component initializes. It is off
 * until the browser's remembered choice, or its hint, has been read, which
 * happens once the component is mounted, so a prerendered page and the
 * browser's first render agree. The 3D view asks for nothing sharper than
 * the site holds until long after (globe.ts waits for its AVIF test), so
 * a viewer with the saver on is never sent those tiles.
 */
export function createDataSaverChoice(): DataSaverChoice {
  let on = $state(false);

  $effect(() => {
    if (rememberedDataSaver() ?? dataSaverByDefault(connectionHint())) {
      on = true;
    }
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

const [getContext, setContext] = createContext<DataSaverChoice>();

/** For the root layout: makes the viewer's choice readable below it. */
export function provideDataSaverChoice(): DataSaverChoice {
  return setContext(createDataSaverChoice());
}

/** The viewer's choice. Call it while a component initializes. */
export function getDataSaverChoice(): DataSaverChoice {
  return getContext();
}
