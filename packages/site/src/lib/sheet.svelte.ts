// The sheet, between the globe pages' layout and the text view. The layout
// owns it: it decides whether the page's content lies over the globe as a
// sheet, measures where the sheet rests, and moves it, by scrolling the page
// (sheet.ts has the rules). The text view is rendered far below the layout,
// and has the things the layout needs of it and cannot reach: the place
// where what the sheet shows at rest ends, the list it brings into view
// when it goes up, and the button that puts the sheet up and down. So the
// layout provides one Sheet, as it provides the PlayerArea, and each reads
// what the other sets.
import { createContext } from "svelte";

export class Sheet {
  /**
   * Whether the page's content lies over the globe as a sheet. The
   * layout's to set; false on a wide screen, on a screen too short for it,
   * with no replay controls, and where the 3D view cannot be shown.
   */
  active = $state(false);
  /** Whether the sheet is up. The layout's to set, once the page has come to rest. */
  up = $state(false);
  /**
   * Whether there is anywhere for the sheet to go up to: not where it
   * already rests as high as "up". The layout's to set.
   */
  canGoUp = $state(false);
  /**
   * The element at whose end what the sheet shows at rest ends: the second
   * vehicle's row. The text view's to set; undefined while there is none.
   */
  restEnd = $state.raw<HTMLElement>();
  /**
   * The element the sheet brings into view when it goes up, as far as its
   * first rows: the list of events' scrolling area. The text view's to
   * set; undefined while there is none.
   */
  upShows = $state.raw<HTMLElement>();
  /**
   * Where the replay controls' edge is on the screen, from its top, in CSS
   * pixels, as of when the page last came to rest: what is further down
   * the screen than this is under the controls. The layout's to set, anew
   * each time the page comes to rest, so that what reads it looks again;
   * undefined where there is no sheet.
   */
  controlsEdge = $state.raw<{ readonly fromTop: number }>();

  #put: ((up: boolean) => void) | undefined;

  /** For the layout: how the sheet is put up, or back down at rest. */
  putWith(put: ((up: boolean) => void) | undefined): void {
    this.#put = put;
  }

  /** Puts the sheet up, or back down at rest, at once. */
  put(up: boolean): void {
    this.#put?.(up);
  }
}

const [getContext, setContext] = createContext<Sheet>();

/** For the globe pages' layout: makes the sheet reachable below it. */
export function provideSheet(): Sheet {
  return setContext(new Sheet());
}

/** The sheet. Call it while a component initializes. */
export function getSheet(): Sheet {
  return getContext();
}
