import { expect, test } from "vitest";
import {
  CLEAR_OF_WORDS,
  footprint,
  SKY,
  type Star,
  starsFor,
  starsShown,
} from "#lib/home/starfield.js";

test("the sky is the same on every visit, and a larger window adds stars without moving any", () => {
  const small = starsFor(390, 844);
  expect(starsFor(390, 844)).toEqual(small);
  const large = starsFor(1440, 1100);
  const inSmall = large.filter((star) => star.x < 390 && star.y < 844);
  // The squares cut by the small window's edge keep the stars inside it.
  expect(inSmall).toEqual(expect.arrayContaining(small));
  expect(small).toEqual(expect.arrayContaining(inSmall));
  // As many stars as the area holds, near the sky's density.
  const perMegapixel = (large.length / (1440 * 1100)) * 1_000_000;
  expect(perMegapixel).toBeGreaterThan(SKY.starsPerMegapixel * 0.8);
  expect(perMegapixel).toBeLessThan(SKY.starsPerMegapixel * 1.2);
});

test("no star is drawn on Earth, or with any pixel within 3 CSS pixels of words once snapped", () => {
  // The sky's own stars, and points and glows just clear of the words by
  // their centers, a tenth of a pixel apart, where snapping moves a point.
  const edge: Star[] = Array.from({ length: 60 }, (_, k) => ({
    x: 890 + 3 + 0.3 + k / 10,
    y: 270 + (k % 7),
    brightness: 1,
    radius: k % 2 === 0 ? 0.3 : 1.6,
    color: [255, 255, 255],
    glows: k % 2 === 1,
  }));
  const stars = [...starsFor(1440, 1100), ...edge];
  const earth = { x: 1104, y: 512, diameter: 512 };
  // Words at whole and half pixels.
  const words = [
    { left: 178, top: 200, right: 890, bottom: 340 },
    { left: 178.5, top: 400.5, right: 420.5, bottom: 418.5 },
  ];
  for (const scale of [1, 1.25, 1.5, 2, 3]) {
    const shown = starsShown(stars, earth, words, scale, scale);
    expect(shown.length).toBeGreaterThan(stars.length * 0.7);
    for (const { star } of shown) {
      const fromEarth = Math.hypot(star.x - earth.x, star.y - earth.y);
      expect(fromEarth).toBeGreaterThan(earth.diameter * 0.54);
      const pixels = footprint(star, scale, scale);
      for (const box of words) {
        const gap = Math.max(
          box.left - pixels.right / scale,
          pixels.left / scale - box.right,
          box.top - pixels.bottom / scale,
          pixels.top / scale - box.bottom,
        );
        expect(gap).toBeGreaterThanOrEqual(CLEAR_OF_WORDS);
      }
    }
  }
});
