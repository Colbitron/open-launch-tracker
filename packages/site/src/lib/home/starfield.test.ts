import { expect, test } from "vitest";
import {
  CLEAR_OF_WORDS,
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

/**
 * Every device pixel a star can tint, worked out here on its own: a point's
 * snapped square, or each whole pixel a glow's square cuts into.
 */
function tinted(star: Star, scale: number) {
  const x = star.x * scale;
  const y = star.y * scale;
  if (star.glows) {
    const reach = star.radius * scale;
    return {
      left: Math.floor(x - reach),
      top: Math.floor(y - reach),
      right: Math.ceil(x + reach),
      bottom: Math.ceil(y + reach),
    };
  }
  const side = Math.max(1, Math.round(star.radius * 2 * scale));
  const left = Math.floor(x - side / 2);
  const top = Math.floor(y - side / 2);
  return { left, top, right: left + side, bottom: top + side };
}

test("no star is drawn on Earth, or tints any pixel within 3 CSS pixels of words", () => {
  // The sky's own stars, and points and glows of every size just clear of
  // the words by their centers, a twentieth of a pixel apart, beside both
  // a whole-pixel and a half-pixel edge.
  const edge: Star[] = Array.from({ length: 240 }, (_, k) => {
    const glows = k % 2 === 1;
    return {
      x: (k % 4 < 2 ? 890 : 420.5) + 3 + (glows ? 1.6 : 0.3) + (k >> 2) / 20,
      y: k % 4 < 2 ? 270 : 409,
      brightness: 1,
      radius: glows ? 1.6 + ((k >> 2) % 9) / 10 : 0.3 + ((k >> 2) % 4) / 10,
      color: [255, 255, 255],
      glows,
    };
  });
  const stars = [...starsFor(1440, 1100), ...edge];
  const earth = { x: 1104, y: 512, diameter: 512 };
  // Words at whole and half pixels.
  const words = [
    { left: 178, top: 200, right: 890, bottom: 340 },
    { left: 178.5, top: 400.5, right: 420.5, bottom: 418.5 },
  ];
  for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.5, 3]) {
    const shown = starsShown(stars, earth, words, scale, scale);
    expect(shown.length).toBeGreaterThan(stars.length * 0.7);
    for (const { star } of shown) {
      const fromEarth = Math.hypot(star.x - earth.x, star.y - earth.y);
      expect(fromEarth).toBeGreaterThan(earth.diameter * 0.54);
      const pixels = tinted(star, scale);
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
