import { describe, expect, test } from "vitest";
import { sheetCovers, sheetIsUp, sheetPlaces } from "#lib/sheet.js";

/**
 * A phone 390 by 844: the name, the next event and two rows are 158 tall,
 * and the list of events' first rows end 358 down the sheet.
 */
const PHONE = {
  toRestEnd: 158,
  toUpEnd: 358,
  room: 844 - 136,
  controls: 136,
  fade: 24,
};

describe("the sheet", () => {
  test("rests with two vehicles' rows clear of the fade, and the globe has the rest", () => {
    const places = sheetPlaces(PHONE);
    expect(places.restHeight).toBe(182);
    // Up, the sheet's top is two fifths of the way down the screen, which
    // shows the list's first rows here.
    expect(PHONE.room - places.upCovers).toBeCloseTo(0.4 * 844, 9);
    expect(places.upScroll).toBeCloseTo(PHONE.room - 182 - 0.4 * 844, 9);
    // Taller controls, as with a timeline that scrolls, take from the
    // globe and not from the sheet.
    const taller = sheetPlaces({ ...PHONE, room: 844 - 148, controls: 148 });
    expect(taller.restHeight).toBe(182);
    expect(taller.upScroll).toBeCloseTo(places.upScroll - 12, 9);
  });

  test("goes up as far as shows the list of events, and leaves the globe a quarter of the screen", () => {
    // A third vehicle's row puts the list 81 further down the sheet.
    const third = sheetPlaces({ ...PHONE, toUpEnd: 439 });
    expect(third.upCovers).toBe(439);
    expect(PHONE.room - third.upCovers).toBeGreaterThan(0.25 * 844);
    // Reports after the rows put it further than the globe can give.
    const further = sheetPlaces({ ...PHONE, toUpEnd: 640 });
    expect(PHONE.room - further.upCovers).toBeCloseTo(0.25 * 844, 9);
    // A list near the sheet's top does not keep the sheet lower than two
    // fifths of the screen, nor does a page with no list.
    for (const toUpEnd of [200, undefined]) {
      const places = sheetPlaces({ ...PHONE, toUpEnd });
      expect(PHONE.room - places.upCovers).toBeCloseTo(0.4 * 844, 9);
    }
  });

  test("never rests with its top above two fifths of the screen", () => {
    // A row of many lines, as a lost vehicle's was, or a long note.
    const places = sheetPlaces({ ...PHONE, toRestEnd: 520 });
    expect(PHONE.room - places.restHeight).toBeCloseTo(0.4 * 844, 9);
    // There is then nowhere to go up to, and it is not said to be up.
    expect(places.upScroll).toBe(0);
    expect(sheetIsUp(places, 0)).toBe(false);
    expect(sheetIsUp(places, 300)).toBe(false);
  });

  test("covers as much of the canvas as it has risen, and no more than up", () => {
    const places = sheetPlaces(PHONE);
    expect(sheetCovers(places, 0)).toBe(182);
    expect(sheetCovers(places, 100)).toBe(282);
    expect(sheetCovers(places, places.upScroll)).toBeCloseTo(
      places.upCovers,
      9,
    );
    // Scrolled on, over the whole globe: Earth is not fitted into a sliver.
    expect(sheetCovers(places, 700)).toBe(places.upCovers);
    // A browser's bounce past the page's start covers nothing less.
    expect(sheetCovers(places, -40)).toBe(182);
  });

  test("is up from half the way there", () => {
    const places = sheetPlaces(PHONE);
    expect(sheetIsUp(places, 0)).toBe(false);
    expect(sheetIsUp(places, places.upScroll / 2 - 1)).toBe(false);
    expect(sheetIsUp(places, places.upScroll / 2)).toBe(true);
    expect(sheetIsUp(places, 700)).toBe(true);
  });
});
