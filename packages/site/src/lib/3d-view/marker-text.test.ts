// Where the text beside a marker goes: inside the part of the canvas the
// interface leaves free, on a wide screen and on a phone; and how the text
// of vehicles that have not separated is kept as narrow as that.
import { describe, expect, test } from "vitest";
import {
  breakBetweenNames,
  middleClearOfTexts,
  modelsUnderMarker,
  placeMarkerText,
  placeMarkerTextClearOfModel,
  textFitsRightOf,
} from "#lib/3d-view/marker-text.js";

/** A wide screen: the panel over the right 352 px, the controls over the last 224. */
const WIDE = { left: 0, top: 0, right: 1088, bottom: 676 };
/** A phone: the whole canvas, 390 px wide. */
const PHONE = { left: 0, top: 0, right: 390, bottom: 338 };
const TEXT = { width: 230, height: 27 };

/** The surface's edges on the canvas, for a marker and the place given. */
function surface(
  marker: { x: number; y: number },
  place: { surfaceLeft: number; middle: number },
) {
  return {
    left: marker.x + place.surfaceLeft,
    right: marker.x + place.surfaceLeft + TEXT.width,
    top: marker.y + place.middle - TEXT.height / 2,
    bottom: marker.y + place.middle + TEXT.height / 2,
  };
}

describe("the text beside a marker", () => {
  test("is on the marker's right, above or below it as asked, where there is room", () => {
    const marker = { x: 400, y: 300 };
    expect(placeMarkerText(marker, TEXT, WIDE, true)).toEqual({
      surfaceLeft: 9,
      middle: -14,
    });
    expect(placeMarkerText(marker, TEXT, WIDE, false)).toEqual({
      surfaceLeft: 9,
      middle: 14,
    });
  });

  test("is on its left where the right would run under the page's panel, below a marker near the top and above one near the controls, and beside one itself under the interface", () => {
    // 1000 + 9 + 230 is past 1088, where the panel begins; the canvas
    // itself goes on to 1440, which is no room.
    const marker = { x: 1000, y: 300 };
    const place = placeMarkerText(marker, TEXT, WIDE, true);
    expect(surface(marker, place).right).toBe(991);
    expect(surface(marker, place).left).toBeGreaterThan(WIDE.left);
    // Above or below, whichever has room, whatever was asked.
    expect(
      placeMarkerText({ x: 400, y: 10 }, TEXT, WIDE, true).middle,
      "near the top",
    ).toBe(14);
    expect(
      placeMarkerText({ x: 400, y: 670 }, TEXT, WIDE, false).middle,
      "near the controls",
    ).toBe(-14);
    expect(
      placeMarkerText({ x: 195, y: 20 }, TEXT, PHONE, true).middle,
      "near the top of a phone",
    ).toBeGreaterThan(0);
    // A marker under the interface keeps its text beside it, as asked.
    expect(
      placeMarkerText({ x: 1300, y: 300 }, TEXT, WIDE, true),
      "under the interface",
    ).toEqual({
      surfaceLeft: 9,
      middle: -14,
    });
  });

  test("beside a model, is on the right as tested from the position, and otherwise over or under the marker, never on its left", () => {
    // The marker stands 20 px left of a position at 850: from the marker
    // the right has room, from the position it has not.
    const marker = { x: 830, y: 300 };
    expect(textFitsRightOf({ x: 850 }, 20, TEXT.width, WIDE)).toBe(false);
    const place = placeMarkerText(marker, TEXT, WIDE, true, 0, false);
    expect(surface(marker, place).bottom).toBeLessThan(marker.y);
    expect(surface(marker, place).right).toBeGreaterThan(marker.x);
  });

  test("is inside the canvas on a phone, and over the marker where neither side has room", () => {
    // Near either edge one side has room; in the middle neither has.
    for (const x of [20, 130, 195, 260, 370]) {
      const marker = { x, y: 169 };
      const at = surface(marker, placeMarkerText(marker, TEXT, PHONE, true));
      expect(at.left).toBeGreaterThanOrEqual(4);
      expect(at.right).toBeLessThanOrEqual(386);
    }
    const marker = { x: 195, y: 169 };
    const place = placeMarkerText(marker, TEXT, PHONE, true);
    // Centered on the marker, and clear of it: the marker is 28 px across.
    expect(place.surfaceLeft).toBe(-115);
    expect(surface(marker, place).bottom).toBeLessThanOrEqual(marker.y - 14);
  });
});

describe("the text beside a marker whose vehicle is drawn as a 3D model", () => {
  const marker = { x: 400, y: 300 };
  type Model = NonNullable<Parameters<typeof placeMarkerTextClearOfModel>[5]>;

  /** How far the text's surface is from a model's edge; negative where it lies on the model. */
  function clearOf(
    at: { x: number; y: number },
    place: { surfaceLeft: number; middle: number },
    model: Model,
  ): number {
    const box = surface(at, place);
    let nearest = Number.POSITIVE_INFINITY;
    for (let step = 0; step <= 400; step += 1) {
      const x = model.from.x + ((model.to.x - model.from.x) * step) / 400;
      const y = model.from.y + ((model.to.y - model.from.y) * step) / 400;
      nearest = Math.min(
        nearest,
        Math.hypot(
          Math.max(box.left - x, 0, x - box.right),
          Math.max(box.top - y, 0, y - box.bottom),
        ),
      );
    }
    return nearest - model.radiusPx;
  }

  test("with no model, is where it would be", () => {
    expect(
      placeMarkerTextClearOfModel(marker, TEXT, WIDE, true, 0, undefined),
    ).toEqual(placeMarkerText(marker, TEXT, WIDE, true));
  });

  test("goes on the side the model is not on, where the marker is at the model's base", () => {
    // A stack standing on its pad rises from its marker: the text goes
    // under, though above was asked for.
    const standing = { from: marker, to: { x: 400, y: 80 }, radiusPx: 8 };
    const under = placeMarkerTextClearOfModel(
      marker,
      TEXT,
      WIDE,
      true,
      0,
      standing,
    );
    expect(under.middle).toBeGreaterThan(0);
    expect(clearOf(marker, under, standing)).toBeGreaterThan(0);
    // One that hangs below its marker: over it.
    const hanging = { from: marker, to: { x: 400, y: 520 }, radiusPx: 8 };
    expect(
      placeMarkerTextClearOfModel(marker, TEXT, WIDE, false, 0, hanging).middle,
    ).toBeLessThan(0);
  });

  test("on a wide screen, moves the least that clears a model through its marker: sideways past a steep one, up past a level one", () => {
    const steep = {
      from: { x: 390, y: 400 },
      to: { x: 410, y: 200 },
      radiusPx: 9,
    };
    const besideSteep = placeMarkerTextClearOfModel(
      marker,
      TEXT,
      WIDE,
      true,
      0,
      steep,
    );
    expect(clearOf(marker, besideSteep, steep)).toBeGreaterThan(0);
    // Still beside the marker, at the height it would have had.
    expect(besideSteep.middle).toBe(-14);
    expect(besideSteep.surfaceLeft).toBeLessThan(30);

    const level = {
      from: { x: 300, y: 300 },
      to: { x: 500, y: 300 },
      radiusPx: 9,
    };
    const overLevel = placeMarkerTextClearOfModel(
      marker,
      TEXT,
      WIDE,
      true,
      0,
      level,
    );
    expect(clearOf(marker, overLevel, level)).toBeGreaterThan(0);
    expect(overLevel.surfaceLeft).toBe(9);
    expect(overLevel.middle).toBeGreaterThan(-40);
  });

  test("on a phone, where the text is over the marker, goes past the end of a steep stack, ship and all, and stays inside the canvas", () => {
    // A stack climbing steeply through the middle of a phone's canvas,
    // 200 pixels long, its marker at its middle: a booster with the ship
    // on its nose, two models end to end.
    const at = { x: 195, y: 169 };
    const booster = {
      from: { x: 165, y: 264 },
      to: { x: 201, y: 150 },
      radiusPx: 9,
    };
    const ship = { from: booster.to, to: { x: 225, y: 74 }, radiusPx: 9 };
    const climbing = modelsUnderMarker([booster, ship]);
    expect(climbing).toEqual({ from: booster.from, to: ship.to, radiusPx: 9 });
    if (climbing === undefined) return;
    // Without the models the text would lie across them.
    expect(
      clearOf(at, placeMarkerText(at, TEXT, PHONE, true), climbing),
    ).toBeLessThan(0);
    const place = placeMarkerTextClearOfModel(
      at,
      TEXT,
      PHONE,
      true,
      0,
      climbing,
    );
    expect(clearOf(at, place, booster)).toBeGreaterThan(0);
    expect(clearOf(at, place, ship)).toBeGreaterThan(0);
    const box = surface(at, place);
    expect(box.left).toBeGreaterThanOrEqual(4);
    expect(box.right).toBeLessThanOrEqual(386);
    expect(box.top).toBeGreaterThanOrEqual(4);
    expect(box.bottom).toBeLessThanOrEqual(334);
  });
});

describe("the text of vehicles that have not separated", () => {
  test("names them all on one line where that fits, and otherwise breaks between the names and before the mark, as many to a line as fit", () => {
    // As the message makes it, with the last measurement of a Tracked
    // position on a line of its own; a line of 60 characters fits.
    const text = (names: readonly string[]) =>
      `Preview: ${new Intl.ListFormat("en").format(names)} · Tracked\nLast measured Nov 13, 2026, 8:00 AM MST`;
    const fits = (line: string) => line.length <= 60;
    expect(breakBetweenNames(text, ["Super Heavy", "Starship"], fits)).toBe(
      "Preview: Super Heavy and Starship · Tracked\nLast measured Nov 13, 2026, 8:00 AM MST",
    );
    expect(
      breakBetweenNames(
        text,
        [
          "Falcon Heavy side booster 1",
          "Falcon Heavy side booster 2",
          "Falcon Heavy center core",
          "Falcon Heavy second stage",
        ],
        fits,
      ),
    ).toBe(
      [
        "Preview: Falcon Heavy side booster 1,",
        "Falcon Heavy side booster 2, Falcon Heavy center core,",
        "and Falcon Heavy second stage · Tracked",
        "Last measured Nov 13, 2026, 8:00 AM MST",
      ].join("\n"),
    );
    // Narrower, as on a 320-pixel phone: the mark after the last name goes
    // on a line of its own too, for a single vehicle as for several; and a
    // name alone wider than a line stays as it is.
    const plain = (names: readonly string[]) =>
      `${new Intl.ListFormat("en").format(names)} · Predicted, approximate`;
    const narrow = (line: string) => line.length <= 40;
    expect(
      breakBetweenNames(
        plain,
        [
          "Falcon Heavy side booster 1",
          "Falcon Heavy side booster 2",
          "Falcon Heavy center core",
        ],
        narrow,
      ),
    ).toBe(
      [
        "Falcon Heavy side booster 1,",
        "Falcon Heavy side booster 2,",
        "and Falcon Heavy center core ·",
        "Predicted, approximate",
      ].join("\n"),
    );
    expect(
      breakBetweenNames(plain, ["Falcon Heavy side booster 2"], narrow),
    ).toBe("Falcon Heavy side booster 2 ·\nPredicted, approximate");
    expect(
      breakBetweenNames(
        plain,
        ["Falcon Heavy side booster 2"],
        (line) => line.length <= 20,
      ),
    ).toBe("Falcon Heavy side booster 2 ·\nPredicted, approximate");
  });
});

describe("the text of markers within a few pixels of each other", () => {
  test("is moved on the way it leans until clear, and less far or on the other side of its marker where that way would leave the free part", () => {
    // Two side boosters' texts, one above the marker and one below, and
    // the center core's, two lines tall, leaning up into the first.
    const marker = { x: 150, y: 150 };
    const text = { width: 260, height: 44 };
    const place = { surfaceLeft: -130, middle: -30 };
    const taken = [
      { left: 20, right: 280, top: 110, bottom: 137 },
      { left: 20, right: 280, top: 163, bottom: 190 },
    ];
    const free = (top: number, bottom: number) => ({
      left: 0,
      top,
      right: 300,
      bottom,
    });
    const at = (top: number, bottom: number) =>
      middleClearOfTexts(marker, text, place, taken, free(top, bottom));
    // Room above: a line of its own height up, past the first, as before.
    expect(at(0, 400)).toBe(-76);
    // Under the site's name there, with the free part starting at 60: up
    // only as far as clears the first, which is shorter than it.
    expect(at(60, 400)).toBe(-64);
    // Starting at 70, not even that: on the other side, a line down past
    // the second; and with the free part ending at 240, only as far as
    // clears it.
    expect(at(70, 400)).toBe(76);
    expect(at(70, 240)).toBe(64);
    // No room either way: up only as far as clears the first.
    expect(at(70, 230)).toBe(-64);
    // Clear where it is: not moved.
    expect(middleClearOfTexts(marker, text, place, [], free(70, 230))).toBe(
      -30,
    );
  });
});
