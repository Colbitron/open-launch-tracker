// Which picture a patch of the Moon is drawn with, and which pictures the
// memory cap destroys.
import { expect, it } from "vitest";
import { createMoonTilePictures } from "#lib/3d-view/moon-tile-pictures.js";

it("draws a patch with its own tile, else the nearest above, else the 4K map", () => {
  const pictures = createMoonTilePictures<string>({
    mostBytes: () => Infinity,
    destroy: () => undefined,
  });
  const patch = { level: 2, x: 37, y: 9, tileLevel: 2 };
  expect(pictures.holderOf(patch)).toBeUndefined();
  pictures.put({ level: 0, x: 9, y: 2 }, "first level", 1);
  expect(pictures.holderOf(patch)?.picture).toBe("first level");
  pictures.put({ level: 1, x: 18, y: 4 }, "second level", 1);
  expect(pictures.holderOf(patch)?.picture).toBe("second level");
  pictures.put({ level: 2, x: 37, y: 9 }, "its own", 1);
  expect(pictures.holderOf(patch)?.picture).toBe("its own");
  // A patch that wants no tile of its own takes the one above.
  expect(pictures.holderOf({ ...patch, tileLevel: undefined })?.picture).toBe(
    "second level",
  );
});

it("destroys the least recently drawn over the cap, never one on show", () => {
  const destroyed: string[] = [];
  const pictures = createMoonTilePictures<string>({
    mostBytes: () => 2,
    destroy: (picture) => destroyed.push(picture),
  });
  const a = { tile: { level: 1, x: 0, y: 0 }, picture: "a" };
  const b = { tile: { level: 1, x: 1, y: 0 }, picture: "b" };
  const c = { tile: { level: 1, x: 2, y: 0 }, picture: "c" };
  pictures.put(a.tile, "a", 1);
  pictures.put(b.tile, "b", 1);
  pictures.drawn([a]);
  pictures.drawn([b]);
  pictures.put(c.tile, "c", 1);
  pictures.drawn([c, b]);
  expect(destroyed).toEqual(["a"]);
  // All three on show: over the cap, and none destroyed.
  pictures.put(a.tile, "a", 1);
  pictures.drawn([a, b, c]);
  expect(destroyed).toEqual(["a"]);
  expect(pictures.bytes()).toBe(3);
});
