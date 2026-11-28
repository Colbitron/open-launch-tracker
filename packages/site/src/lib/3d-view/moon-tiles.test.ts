// Which patches of the Moon are drawn: that they cover the sphere once,
// with no crack between them, and as many tiles as the views want.
import { describe, expect, it } from "vitest";
import {
  chooseMoonPatches,
  moonGrid,
  moonPatchMesh,
  moonRowMade,
  moonRowMostlyFill,
  wantedMoonTiles,
  type MoonCamera,
  type MoonPatch,
} from "#lib/3d-view/moon-tiles.js";

const R = 1_737_400;
const KM = 1000;
const WIDE = { widthPx: 2880, heightPx: 1800 }; // 1440 × 900 at 2×
const PHONE = { widthPx: 780, heightPx: 1688 }; // 390 × 844 at 2×

/** The camera a distance from the Moon's center, over a place, looking down. */
function over(
  distanceM: number,
  latDeg: number,
  lonDeg: number,
  canvas = WIDE,
): MoonCamera {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const up = [
    Math.cos(lat) * Math.cos(lon),
    Math.cos(lat) * Math.sin(lon),
    Math.sin(lat),
  ] as const;
  return {
    positionM: [up[0] * distanceM, up[1] * distanceM, up[2] * distanceM],
    direction: [-up[0], -up[1], -up[2]],
    fovRad: Math.PI / 3,
    ...canvas,
  };
}

const FAR = over(25_000 * KM, 0, 0);
const OVER_THE_POLE = over(2_250 * KM, 90, 0);
const VIEWS: Record<string, MoonCamera> = {
  "25,000 km": FAR,
  "5,000 km": over(5_000 * KM, 0, 0),
  "2,250 km": over(2_250 * KM, 0, 0),
  "2,250 km over 180°": over(2_250 * KM, 0, 180),
  "2,250 km over the pole": OVER_THE_POLE,
  "130 km": over(R + 130 * KM, 10, -60),
  "130 km on a phone": over(R + 130 * KM, 10, -60, PHONE),
  "130 km toward the limb": {
    ...over(R + 130 * KM, 0, 0),
    // East along the ground, tipped down to the limb.
    direction: [-Math.sin(0.38), Math.cos(0.38), 0],
  },
};

const tiles = (patches: readonly MoonPatch[]) =>
  wantedMoonTiles(patches).length;

describe("the patches chosen", () => {
  it("cover the sphere exactly once, from every view", () => {
    const finest = moonGrid(2);
    for (const [name, camera] of Object.entries(VIEWS)) {
      const covered = new Array<number>(finest.columns * finest.rows).fill(0);
      for (const patch of chooseMoonPatches(camera, R)) {
        const grid = moonGrid(patch.level);
        const across = finest.columns / grid.columns;
        const down = finest.rows / grid.rows;
        for (let x = patch.x * across; x < (patch.x + 1) * across; x++) {
          for (let y = patch.y * down; y < (patch.y + 1) * down; y++) {
            covered[y * finest.columns + x] =
              (covered[y * finest.columns + x] ?? 0) + 1;
          }
        }
      }
      expect(new Set(covered), name).toEqual(new Set([1]));
    }
  });

  it("want no tile from far away, and some from near", () => {
    expect(chooseMoonPatches(FAR, R)).toEqual([
      { level: -1, x: 0, y: 0, tileLevel: undefined },
      { level: -1, x: 1, y: 0, tileLevel: undefined },
    ]);
    // About as many as the plan's prototype drew on 1440 × 900 at 2×: 60
    // at 5,000 km, 50 at 2,250 km, 17 or 18 at 130 km; a few dozen from
    // afar, fewer from near, where less of the Moon is in view.
    const wanted = (name: string) => {
      const camera = VIEWS[name];
      if (camera === undefined) throw new Error(name);
      return tiles(chooseMoonPatches(camera, R));
    };
    for (const name of ["5,000 km", "2,250 km", "2,250 km over 180°"]) {
      expect(wanted(name), name).toBeGreaterThanOrEqual(40);
      expect(wanted(name), name).toBeLessThanOrEqual(90);
    }
    expect(wanted("2,250 km over 180°")).toBe(wanted("2,250 km"));
    for (const name of [
      "130 km",
      "130 km on a phone",
      "130 km toward the limb",
    ]) {
      expect(wanted(name), name).toBeGreaterThanOrEqual(10);
      expect(wanted(name), name).toBeLessThanOrEqual(30);
    }
  });

  it("keep to the most tiles allowed, coarser where they would not", () => {
    // A phone's canvas over the pole wants more than its 64 tiles.
    const pole = { ...OVER_THE_POLE, ...PHONE };
    expect(tiles(chooseMoonPatches(pole, R, Infinity))).toBeGreaterThan(64);
    const capped = chooseMoonPatches(pole, R);
    expect(tiles(capped)).toBeLessThanOrEqual(64);
    // The finest level's rows of almost all fill are the first to go.
    expect(moonRowMostlyFill(2, 2) && moonRowMostlyFill(2, 21)).toBe(true);
    expect(
      wantedMoonTiles(chooseMoonPatches(pole, R, Infinity)).some(
        ({ level, y }) => moonRowMostlyFill(level, y),
      ),
    ).toBe(true);
    expect(
      wantedMoonTiles(capped).some(({ level, y }) =>
        moonRowMostlyFill(level, y),
      ),
    ).toBe(false);
    expect(tiles(chooseMoonPatches(OVER_THE_POLE, R, 40))).toBeLessThanOrEqual(
      40,
    );
  });

  it("never want a tile in a row the cut did not make", () => {
    // The set's manifest, `rowsNotMade`, by level.
    const notMade = [[], [0, 11], [0, 1, 22, 23]];
    for (const [level, rows] of notMade.entries()) {
      for (let y = 0; y < moonGrid(level).rows; y++) {
        expect(
          moonRowMade(level, y),
          `level ${String(level)}, row ${String(y)}`,
        ).toBe(!rows.includes(y));
      }
    }
    for (const camera of [
      OVER_THE_POLE,
      over(2_250 * KM, -90, 0),
      over(R + 130 * KM, 80, 30),
    ]) {
      const patches = chooseMoonPatches(camera, R, Infinity);
      for (const tile of wantedMoonTiles(patches)) {
        expect(notMade[tile.level]).not.toContain(tile.y);
      }
      // Over the pole itself, the first level's tiles are wanted there.
      expect(
        patches.some(({ level, tileLevel }) => level > 0 && tileLevel === 0),
      ).toBe(true);
    }
  });

  it("are the two halves for a camera inside the sphere, at its center or not a number, and with no tile allowed", () => {
    const inside = { ...over(1_000 * KM, 0, 0), direction: [1, 0, 0] as const };
    const center = { ...inside, positionM: [0, 0, 0] as const };
    const notANumber = { ...inside, positionM: [NaN, 0, 0] as const };
    // And from anywhere, 130 km up included, while no tile may be shown.
    const near = VIEWS["130 km"];
    if (near === undefined) throw new Error("130 km");
    for (const [camera, most] of [
      [inside, undefined],
      [center, undefined],
      [notANumber, undefined],
      [near, 0],
    ] as const) {
      expect(
        chooseMoonPatches(camera, R, most).map(({ level }) => level),
      ).toEqual([-1, -1]);
    }
  });
});

describe("a patch's mesh", () => {
  /** The points along one edge of a patch's mesh, as strings of their numbers. */
  const edge = (
    patch: { level: number; x: number; y: number },
    side: "west" | "east",
  ) => {
    const { positions } = moonPatchMesh(patch, R);
    const grid = moonGrid(patch.level);
    const across = 384 / grid.columns;
    const down = 192 / grid.rows;
    const points: string[] = [];
    for (let j = 0; j <= down; j++) {
      const i = j * (across + 1) + (side === "west" ? 0 : across);
      points.push(positions.slice(i * 3, i * 3 + 3).join());
    }
    return points;
  };

  it("meets its neighbor's at the very same points, at any two levels", () => {
    // A first-level cell's east edge, and the finest tiles beside it: four
    // of them down its 30°, each with a quarter of its points.
    const coarse = edge({ level: 0, x: 3, y: 2 }, "east");
    const fine = [8, 9, 10, 11].flatMap((y, n) =>
      edge({ level: 2, x: 16, y }, "west").slice(n === 0 ? 0 : 1),
    );
    expect(fine).toEqual(coarse);
  });

  it("closes at the 180th meridian", () => {
    expect(edge({ level: 1, x: 23, y: 5 }, "east")).toEqual(
      edge({ level: 1, x: 0, y: 5 }, "west"),
    );
  });
});
