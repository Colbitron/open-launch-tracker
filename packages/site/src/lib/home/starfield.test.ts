import { expect, test } from "vitest";
import {
  CLEAR_OF_WORDS,
  starsFor,
  starsShown,
  VARIANTS,
} from "#lib/home/starfield.js";

test("the sky is the same on every visit, and a larger window adds stars without moving any", () => {
  const small = starsFor(VARIANTS.middle, 390, 844);
  expect(starsFor(VARIANTS.middle, 390, 844)).toEqual(small);
  const large = starsFor(VARIANTS.middle, 1440, 1100);
  const inSmall = large.filter((star) => star.x < 390 && star.y < 844);
  // The squares cut by the small window's edge keep the stars inside it.
  expect(inSmall).toEqual(expect.arrayContaining(small));
  expect(small).toEqual(expect.arrayContaining(inSmall));
  // As many stars as the area holds, near the variant's density.
  const perMegapixel = (large.length / (1440 * 1100)) * 1_000_000;
  expect(perMegapixel).toBeGreaterThan(VARIANTS.middle.starsPerMegapixel * 0.8);
  expect(perMegapixel).toBeLessThan(VARIANTS.middle.starsPerMegapixel * 1.2);
});

test("no star is drawn on Earth or near any words", () => {
  const stars = starsFor(VARIANTS.bold, 1440, 1100);
  const earth = { x: 1104, y: 512, diameter: 512 };
  const box = { left: 178, top: 200, right: 890, bottom: 340 };
  const shown = starsShown(stars, earth, [box]);
  expect(shown.length).toBeGreaterThan(stars.length * 0.7);
  for (const { star } of shown) {
    const fromEarth = Math.hypot(star.x - earth.x, star.y - earth.y);
    expect(fromEarth).toBeGreaterThan(earth.diameter * 0.54);
    const reach = star.radius + CLEAR_OF_WORDS;
    const clear =
      star.x + reach <= box.left ||
      star.x - reach >= box.right ||
      star.y + reach <= box.top ||
      star.y - reach >= box.bottom;
    expect(clear).toBe(true);
  }
});
