// The Moon's tile layout as the selection holds it (moon-tiles.ts), against
// the cut's own manifest, which the site never loads: it is 170 KB, mostly
// hashes. Skipped while the set's folder is not in the checkout, until the
// cut is merged; a folder without its manifest fails.
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  MOON_TILES,
  moonGrid,
  moonRowMade,
  moonTilePath,
} from "./src/lib/3d-view/moon-tiles.js";

const FOLDER = new URL("static/imagery/moon-svs-4720-tiles/", import.meta.url);
const MANIFEST = new URL("manifest.json", FOLDER);

interface Manifest {
  cut: {
    tile: number;
    border: number;
    fileSide: number;
    format: string;
    polarLatitude: number;
    polarFinest: number;
  };
  levels: {
    level: number;
    width: number;
    columns: number;
    rows: number;
    rowsNotMade: number[];
    tiles: number;
  }[];
  tiles: Record<string, unknown>;
}

test.skipIf(!existsSync(FOLDER))("the selection's layout is the cut's", () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as Manifest;
  expect(manifest.cut).toMatchObject({
    tile: MOON_TILES.tilePx,
    border: MOON_TILES.borderPx,
    fileSide: MOON_TILES.tilePx + 2 * MOON_TILES.borderPx,
    format: "avif",
    polarLatitude: MOON_TILES.polarFromDeg,
    polarFinest: MOON_TILES.polarFinestLevel,
  });
  expect(manifest.levels.map(({ level }) => level)).toEqual(
    Array.from({ length: MOON_TILES.levels }, (_, level) => level),
  );
  const paths: string[] = [];
  for (const { level, width, columns, rows, rowsNotMade } of manifest.levels) {
    expect(moonGrid(level)).toEqual({ columns, rows });
    expect(width).toBe(columns * MOON_TILES.tilePx);
    const notMade: number[] = [];
    for (let y = 0; y < rows; y++) {
      if (!moonRowMade(level, y)) notMade.push(y);
      else
        for (let x = 0; x < columns; x++)
          paths.push(moonTilePath({ level, x, y }));
    }
    expect(notMade).toEqual(rowsNotMade);
  }
  expect(paths.sort()).toEqual(Object.keys(manifest.tiles).sort());
});
