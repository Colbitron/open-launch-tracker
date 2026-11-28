// The sheet: on a narrow screen with a mission on show, the globe stays put
// behind the page, from the top of the screen to the replay controls, and
// the page's content lies over its lower part as a sheet. The sheet is the
// page itself, so scrolling the page slides it up over the globe; nothing
// here drags anything.
//
// This module decides, as plain functions, where the sheet rests, where
// "up" is, and how much of the globe's canvas it covers, which the 3D view
// fits Earth clear of. The globe pages' layout measures the page and applies what
// these return (src/routes/(globe)/+layout.svelte); sheet.svelte.ts carries the
// sheet between the layout and the text view.
//
// Lengths are CSS pixels along the block axis.

/** What of the page's layout places the sheet. */
export interface SheetMeasures {
  /**
   * From the sheet's top to the end of what it shows at rest: the end of
   * the second vehicle's row, in the text view.
   */
  readonly toRestEnd: number;
  /**
   * From the sheet's top to the end of what it brings into view when it
   * goes up: the first rows of the list of events. Undefined where the
   * page has no such list.
   */
  readonly toUpEnd: number | undefined;
  /** The room above the replay controls, which is the canvas's height. */
  readonly room: number;
  /** The replay controls' height. */
  readonly controls: number;
  /**
   * The length over which the page fades into the surface above the replay
   * controls. What the sheet shows at rest ends above it, not in it.
   */
  readonly fade: number;
}

/** Where the sheet rests and where "up" is. */
export interface SheetPlaces {
  /** How much of the room above the controls the sheet has at rest. */
  readonly restHeight: number;
  /**
   * How far the page scrolls to put the sheet up; nothing where the sheet
   * at rest already covers as much as it does up.
   */
  readonly upScroll: number;
  /** How much of the canvas's block end the sheet covers when up. */
  readonly upCovers: number;
}

/**
 * Where the sheet's top is when it is up, as a share of the screen's
 * height from the top: the globe keeps two fifths of the screen, about
 * what it had before there was a sheet.
 */
export const UP_TOP_SHARE = 0.4;

/**
 * The highest the sheet's top goes when it is put up: the globe keeps a
 * quarter of the screen, enough for Earth's disc to be seen whole.
 */
export const UP_TOP_LEAST_SHARE = 0.25;

/**
 * Where the sheet rests, and where "up" is.
 *
 * At rest the sheet shows the text view as far as the end of the second
 * vehicle's row, clear of the fade above the controls. That is measured,
 * so a note above the mission's name or a row of several lines makes the
 * sheet taller; but however tall its first rows are it never rests with
 * its top above two fifths of the screen, which the globe keeps.
 *
 * Up, the sheet's top is two fifths of the way down the screen. "More" is
 * there to bring the list of events into view, though, and a mission with
 * a third vehicle, or a report after the rows, has the list further down
 * the sheet than that shows. So the sheet then goes as much higher as it
 * takes to show the list's first rows, but leaves the globe a quarter of
 * the screen.
 */
export function sheetPlaces(measures: SheetMeasures): SheetPlaces {
  const screen = measures.room + measures.controls;
  const upTop =
    measures.toUpEnd === undefined
      ? UP_TOP_SHARE * screen
      : Math.min(
          Math.max(
            measures.room - measures.toUpEnd,
            UP_TOP_LEAST_SHARE * screen,
          ),
          UP_TOP_SHARE * screen,
        );
  const upCovers = Math.max(measures.room - upTop, 0);
  const restHeight = Math.min(
    Math.max(measures.toRestEnd + measures.fade, 0),
    Math.max(measures.room - UP_TOP_SHARE * screen, 0),
  );
  return { restHeight, upScroll: upCovers - restHeight, upCovers };
}

/**
 * How much of the canvas's block end the sheet covers once the page has
 * come to rest scrolled by `scroll`: as much as the sheet has risen, and
 * never more than it covers when up, so that Earth is not fitted into
 * the sliver left above a sheet scrolled further.
 */
export function sheetCovers(places: SheetPlaces, scroll: number): number {
  return Math.min(places.restHeight + Math.max(scroll, 0), places.upCovers);
}

/**
 * Whether the sheet is up, with the page scrolled by `scroll`: it has come
 * at least half the way from rest to "up". So "More" puts it up from
 * anywhere below that, and "Less" puts it down from anywhere above.
 */
export function sheetIsUp(places: SheetPlaces, scroll: number): boolean {
  return places.upScroll > 0 && scroll >= places.upScroll / 2;
}
