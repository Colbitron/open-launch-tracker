// Which patches of the Moon to draw, and with which picture: the part of
// the Moon's tiles that knows nothing of CesiumJS (docs/adr/0005).
// moon-layer.ts draws what this module chooses.
//
// The pyramid. Under the 4K map (static/imagery/moon-svs-4720), which is
// always loaded and drawn wherever nothing finer is wanted, three levels
// of tiles cut from NASA's full-size map: 6,840, 13,680 and 27,360 pixels
// round the equator, in tiles of 570 pixels, 12 × 6 of them at the first
// level, 24 × 12 at the second and 48 × 24 at the finest. The finest is
// NASA's own pixels, 0.4 km each; each coarser level is the one under it
// halved exactly. Each tile's file carries one pixel of its neighbors all
// round, 572 pixels square, so that two tiles enlarged side by side smooth
// their shared edge alike. Equirectangular, as the map is: a tile's `x`
// counts east from 180° W, its `y` south from the north pole.
//
// The patches. The sphere is drawn as patches, each covering one cell of a
// level: a tile, or, where the 4K map is enough, a cell of the first level,
// or, where no tile is wanted anywhere, one of the sphere's two halves.
// Every patch's mesh is made of the points of one grid over the whole
// sphere, 0.9375° apart whatever the patch's level, worked out from the
// grid's own row and column, so that two patches that meet share the very
// same numbers along their edge at any pair of levels and no crack can open
// between them.
//
// The choice. A first-level cell is split while one of its map pixels would
// be drawn larger than a canvas pixel, seen from the camera's distance to
// the cell's nearest point in view, down to the finest level; a cell behind
// the limb or outside the view is not split. Rows wholly beyond 70° of
// latitude, where NASA's map is a coarser fill, are cut at the first level
// only: a patch in one of the finer levels' rows there is drawn with the
// first level's tile above it. Over the most tiles allowed, the choice is
// made again with the finest level's rows of almost all fill drawn from the
// level above, then with a pixel allowed to grow by a quarter, and again,
// until it fits. It depends on the camera alone, so it is the same
// whichever way the camera came.
import type { Vector3 } from "@open-launch-tracker/flight-model";

/** The Moon's tile pyramid. */
export const MOON_TILES = {
  /** A tile's side, in map pixels, without its border. */
  tilePx: 570,
  /** The pixels of its neighbors each tile's file carries on each side. */
  borderPx: 1,
  /** The columns of the first level; it has half as many rows. */
  firstColumns: 12,
  /** The levels of tiles under the 4K map. */
  levels: 3,
  /** The 4K map's pixels round the equator. */
  mapPx: 4096,
  /**
   * The finest level cut in rows wholly beyond `polarFromDeg` of latitude,
   * where NASA's map is a coarser fill: the first. The finer levels' rows
   * there are not made (the set's manifest, `rowsNotMade`), and a patch in
   * one is drawn with the first level's tile above it.
   */
  polarFinestLevel: 0,
  polarFromDeg: 70,
  /**
   * Rows wholly beyond this latitude below the first level, though made,
   * are almost all fill too (the finest level's rows 2 and 21, about 2 KB a
   * tile): a view that wants more tiles than it may have draws them from
   * the level above before it takes any detail away elsewhere.
   */
  fillFromDeg: 67.5,
  /** The spacing of every patch's mesh, in degrees. */
  meshStepDeg: 0.9375,
} as const;

/**
 * A patch of the sphere: a cell of a level of the pyramid (0, 1 or 2), or,
 * at level -1, one of the sphere's two halves: `x` 0 from 180° W to the
 * prime meridian, `x` 1 from there to 180° E.
 */
export interface MoonPatch {
  readonly level: number;
  readonly x: number;
  readonly y: number;
  /**
   * The level of the tile whose picture is wanted for this patch: its own
   * cell's, or, in a row not made at its level, the finest made above it.
   * Undefined where the 4K map is enough, as for a first-level cell or a
   * half drawn with it alone, and for a cell out of view whose parent was
   * split; such a patch takes whatever picture is loaded above it.
   */
  readonly tileLevel: number | undefined;
}

/** A tile of the pyramid, by level, column and row. */
export interface MoonTile {
  readonly level: number;
  readonly x: number;
  readonly y: number;
}

/** The camera, as the choice needs it. */
export interface MoonCamera {
  /** Its position in the Moon's own axes, meters from the Moon's center. */
  readonly positionM: Vector3;
  /** The unit direction it looks along, in the same axes. */
  readonly direction: Vector3;
  /** The canvas, in its own pixels. */
  readonly widthPx: number;
  readonly heightPx: number;
  /** The field of view across the canvas's longer side, in radians. */
  readonly fovRad: number;
}

/** A patch's bounds, in radians of longitude and latitude. */
export interface MoonBounds {
  readonly west: number;
  readonly east: number;
  readonly south: number;
  readonly north: number;
}

/** A picture's place under a patch: scale and offset of the patch's s, t. */
export type PlaceInPicture = readonly [
  scaleS: number,
  scaleT: number,
  offsetS: number,
  offsetT: number,
];

/** The most tiles wanted at once: fewer on a small canvas, as a phone's. */
export function mostMoonTiles(widthPx: number, heightPx: number): number {
  return widthPx * heightPx < 2_000_000 ? 64 : 128;
}

/** A key for a tile or patch, the same as the tile's path in its set. */
export function moonTileKey({ level, x, y }: MoonTile): string {
  return `${String(level)}/${String(x)}/${String(y)}`;
}

/** Where a tile's file is, under the set's own address. */
export function moonTilePath(tile: MoonTile): string {
  return `${moonTileKey(tile)}.avif`;
}

/** The columns and rows of a level; level -1 is the sphere's two halves. */
export function moonGrid(level: number): {
  columns: number;
  rows: number;
} {
  if (level < 0) return { columns: 2, rows: 1 };
  const columns = MOON_TILES.firstColumns * 2 ** level;
  return { columns, rows: columns / 2 };
}

/** A patch's or tile's bounds. */
export function moonBounds({ level, x, y }: MoonTile): MoonBounds {
  const { columns, rows } = moonGrid(level);
  return {
    west: -Math.PI + (x / columns) * 2 * Math.PI,
    east: -Math.PI + ((x + 1) / columns) * 2 * Math.PI,
    north: Math.PI / 2 - (y / rows) * Math.PI,
    south: Math.PI / 2 - ((y + 1) / rows) * Math.PI,
  };
}

/** The tile of a coarser level that holds a tile. */
export function moonTileAbove(tile: MoonTile, level: number): MoonTile {
  const f = 2 ** (tile.level - level);
  return { level, x: Math.floor(tile.x / f), y: Math.floor(tile.y / f) };
}

/** Whether a level's row is made: not one wholly beyond 70° below level 0. */
export function moonRowMade(level: number, y: number): boolean {
  if (level <= MOON_TILES.polarFinestLevel) return true;
  return !beyond(level, y, MOON_TILES.polarFromDeg);
}

/**
 * Whether a level's row lies wholly beyond a latitude, north or south:
 * counted in rows from each pole, so that a row edge on the latitude itself
 * is decided exactly.
 */
function beyond(level: number, y: number, latitudeDeg: number): boolean {
  const { rows } = moonGrid(level);
  const fromPole = Math.floor(((90 - latitudeDeg) / 180) * rows + 1e-9);
  return y < fromPole || y >= rows - fromPole;
}

/** Whether a level's row is made but almost all fill (`fillFromDeg`). */
export function moonRowMostlyFill(level: number, y: number): boolean {
  if (level <= MOON_TILES.polarFinestLevel || !moonRowMade(level, y)) {
    return false;
  }
  return beyond(level, y, MOON_TILES.fillFromDeg);
}

/** The tiles the patches want, each once: the ones to load. */
export function wantedMoonTiles(patches: readonly MoonPatch[]): MoonTile[] {
  const wanted = new Map<string, MoonTile>();
  for (const patch of patches) {
    if (patch.tileLevel === undefined) continue;
    const tile = moonTileAbove(patch, patch.tileLevel);
    wanted.set(moonTileKey(tile), tile);
  }
  return [...wanted.values()];
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/**
 * The patches to draw, covering the sphere exactly once: for each
 * first-level cell, the cell itself to be drawn with the 4K map, or tiles
 * under it; or, where no tile is wanted anywhere, the sphere's two halves.
 */
export function chooseMoonPatches(
  camera: MoonCamera,
  radiusM: number,
  mostTiles: number = mostMoonTiles(camera.widthPx, camera.heightPx),
): MoonPatch[] {
  const halves: MoonPatch[] = [
    { level: -1, x: 0, y: 0, tileLevel: undefined },
    { level: -1, x: 1, y: 0, tileLevel: undefined },
  ];
  // A camera that is not a number, or on or inside the sphere, sees no
  // tile's worth of it: the two halves, and no choice to make.
  const { positionM, direction, widthPx, heightPx, fovRad } = camera;
  const finite = [...positionM, ...direction, widthPx, heightPx, fovRad];
  if (
    !finite.every((v) => Number.isFinite(v)) ||
    widthPx <= 0 ||
    heightPx <= 0 ||
    fovRad <= 0 ||
    fovRad >= Math.PI ||
    Math.hypot(...direction) === 0 ||
    !(Math.hypot(...positionM) > radiusM)
  ) {
    return halves;
  }
  // No tile allowed, as while no set of them can be shown: nothing to choose.
  if (!(mostTiles >= 1)) return halves;
  let mostPx = 1;
  let spareFill = false;
  let chosen = chooseAt(camera, radiusM, mostPx, spareFill);
  // First the rows of almost all fill go, then a pixel may grow; a pixel
  // allowed to grow without end wants no tile at all, so this ends, and in
  // any case once a pixel may be a billion.
  while (wantedMoonTiles(chosen).length > mostTiles) {
    if (mostPx > 1e9) return halves;
    if (spareFill) mostPx *= 1.25;
    spareFill = true;
    chosen = chooseAt(camera, radiusM, mostPx, spareFill);
  }
  if (chosen.some(({ tileLevel }) => tileLevel !== undefined)) return chosen;
  return halves;
}

function chooseAt(
  camera: MoonCamera,
  radiusM: number,
  mostPx: number,
  spareFill: boolean,
): MoonPatch[] {
  const at = camera.positionM;
  const look = camera.direction;
  const longerPx = Math.max(camera.widthPx, camera.heightPx);
  const focalPx = longerPx / 2 / Math.tan(camera.fovRad / 2);
  const pixelAngle = 1 / focalPx;
  // A cone round the view that holds the canvas's corners.
  const halfCone = Math.atan(
    Math.hypot(camera.widthPx, camera.heightPx) / 2 / focalPx,
  );
  const distance = Math.hypot(...at);
  const cameraLon = Math.atan2(at[1], at[0]);
  const cameraLat = Math.asin(clamp(at[2] / distance, -1, 1));
  // A map pixel's side on the ground at the equator, at each level.
  const texelM = (px: number) => (2 * Math.PI * radiusM) / px;
  const levelPx = (level: number) =>
    MOON_TILES.firstColumns * 2 ** level * MOON_TILES.tilePx;

  // The distance to a cell's nearest point in view, or Infinity where none
  // of its points counted is in view: a 5 × 5 grid of it, and its point
  // nearest the point under the camera. Made often, so made of plain
  // numbers.
  const limbM2 = radiusM * radiusM;
  const nearestTo = (
    spanM: number,
    lon: number,
    lat: number,
    nearest: number,
  ) => {
    const c = Math.cos(lat);
    const px = radiusM * c * Math.cos(lon);
    const py = radiusM * c * Math.sin(lon);
    const pz = radiusM * Math.sin(lat);
    // On the camera's side of the limb. A camera inside the sphere sees
    // no point of it from outside, so it wants no tile.
    if (px * at[0] + py * at[1] + pz * at[2] < limbM2) return nearest;
    const tx = px - at[0];
    const ty = py - at[1];
    const tz = pz - at[2];
    const range = Math.sqrt(tx * tx + ty * ty + tz * tz);
    const along = (tx * look[0] + ty * look[1] + tz * look[2]) / range;
    if (Math.acos(clamp(along, -1, 1)) > halfCone + spanM / range) {
      return nearest;
    }
    return Math.min(nearest, range);
  };
  const nearestInView = (b: MoonBounds): number => {
    // A cell's own size, for the room it is given at the cone's edge.
    const spanM = Math.max(b.east - b.west, b.north - b.south) * radiusM;
    let nearest = Infinity;
    for (let i = 0; i <= 4; i++) {
      const lon = b.west + ((b.east - b.west) * i) / 4;
      for (let j = 0; j <= 4; j++) {
        const lat = b.south + ((b.north - b.south) * j) / 4;
        nearest = nearestTo(spanM, lon, lat, nearest);
      }
    }
    // The camera's longitude, brought within half a turn of the cell's middle.
    const middle = (b.west + b.east) / 2;
    let lon = cameraLon;
    while (lon - middle > Math.PI) lon -= 2 * Math.PI;
    while (lon - middle < -Math.PI) lon += 2 * Math.PI;
    return nearestTo(
      spanM,
      clamp(lon, b.west, b.east),
      clamp(cameraLat, b.south, b.north),
      nearest,
    );
  };

  const chosen: MoonPatch[] = [];
  const visit = (level: number, x: number, y: number, range: number) => {
    const b = moonBounds({ level: Math.max(level, 0), x, y });
    // Toward a pole a map pixel is as tall on the ground as at the equator
    // but narrower, by the cosine of its latitude: it is counted at the
    // geometric mean of its two sides, where the cell is widest.
    const widestLat =
      b.south < 0 && b.north > 0
        ? 0
        : Math.min(Math.abs(b.south), Math.abs(b.north));
    const narrow = Math.sqrt(Math.max(Math.cos(widestLat), 1e-6));
    const drawnPx = (px: number) =>
      (texelM(px) * narrow) / (range * pixelAngle);
    if (level < 0) {
      if (drawnPx(MOON_TILES.mapPx) <= mostPx) {
        chosen.push({ level: 0, x, y, tileLevel: undefined });
      } else visit(0, x, y, range);
      return;
    }
    // A row not made at this level, or one of almost all fill while tiles
    // are short: nothing finer to split into, and the picture is the finest
    // made above it.
    if (!moonRowMade(level, y) || (spareFill && moonRowMostlyFill(level, y))) {
      let made = level - 1;
      while (!moonRowMade(made, Math.floor(y / 2 ** (level - made)))) made--;
      chosen.push({ level, x, y, tileLevel: made });
      return;
    }
    if (level >= MOON_TILES.levels - 1 || drawnPx(levelPx(level)) <= mostPx) {
      chosen.push({ level, x, y, tileLevel: level });
      return;
    }
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ] as const) {
      const cx = 2 * x + dx;
      const cy = 2 * y + dy;
      const r = nearestInView(moonBounds({ level: level + 1, x: cx, y: cy }));
      // A quarter out of view keeps its parent's tile: it is drawn as its
      // own patch with the parent's picture, so that the set still covers
      // the sphere once.
      if (r === Infinity)
        chosen.push({ level: level + 1, x: cx, y: cy, tileLevel: undefined });
      else visit(level + 1, cx, cy, r);
    }
  };
  const { columns, rows } = moonGrid(0);
  for (let x = 0; x < columns; x++) {
    for (let y = 0; y < rows; y++) {
      const range = nearestInView(moonBounds({ level: 0, x, y }));
      // Out of view: still drawn, with the 4K map, so that the sphere has
      // no hole at the view's edge.
      if (range === Infinity) {
        chosen.push({ level: 0, x, y, tileLevel: undefined });
      } else visit(-1, x, y, range);
    }
  }
  return chosen;
}

/**
 * The picture's place under a patch, for the 4K map (`holder` undefined)
 * or for a tile at or above the patch's cell, as a part of it. A patch's s
 * runs east and its t north, each 0 to 1 across it; a picture's, as
 * CesiumJS turns an image into a texture, run east and north across the
 * whole picture. A tile's own pixels are its file's 1 to 570 of 572, so
 * across a whole tile the file's coordinate is (1 + 570 s) / 572; its
 * texture is to be sampled clamped to the edge, CesiumJS's default. The
 * border keeps two neighboring tiles of one level alike where they meet
 * enlarged; between levels it does nothing.
 */
export function placeInPicture(
  patch: MoonTile,
  holder: MoonTile | undefined,
): PlaceInPicture {
  if (holder === undefined) {
    const b = moonBounds(patch);
    const s = (lon: number) => (lon + Math.PI) / (2 * Math.PI);
    const t = (lat: number) => (lat + Math.PI / 2) / Math.PI;
    return [
      s(b.east) - s(b.west),
      t(b.north) - t(b.south),
      s(b.west),
      t(b.south),
    ];
  }
  const { tilePx, borderPx } = MOON_TILES;
  const filePx = tilePx + 2 * borderPx;
  const f = 2 ** (patch.level - holder.level);
  const across = tilePx / f / filePx;
  // The patch's west and south edges, in the holder's tile, 0 to 1.
  const west = (patch.x - holder.x * f) / f;
  const south = (holder.y * f + f - patch.y - 1) / f;
  return [
    across,
    across,
    (borderPx + west * tilePx) / filePx,
    (borderPx + south * tilePx) / filePx,
  ];
}

/** A patch's mesh: in the Moon's own axes, x through longitude 0. */
export interface MoonPatchMesh {
  /** Meters, three to a point. */
  readonly positions: Float64Array;
  /** The unit normal at each point. */
  readonly normals: Float32Array;
  /** Each point's s (east) and t (north) across the patch, 0 to 1. */
  readonly st: Float32Array;
  /** Three to a triangle, counterclockwise seen from outside. */
  readonly indices: Uint16Array;
}

/** The mesh of a patch: the points of the one grid that falls in it. */
export function moonPatchMesh(patch: MoonTile, radiusM: number): MoonPatchMesh {
  const { columns, rows } = moonGrid(patch.level);
  const aroundSteps = Math.round(360 / MOON_TILES.meshStepDeg);
  const step = (2 * Math.PI) / aroundSteps;
  const across = aroundSteps / columns;
  const down = aroundSteps / 2 / rows;
  const count = (across + 1) * (down + 1);
  const positions = new Float64Array(count * 3);
  const normals = new Float32Array(count * 3);
  const st = new Float32Array(count * 2);
  let p = 0;
  let q = 0;
  for (let j = 0; j <= down; j++) {
    // The grid's own row and column, so that neighbors agree to the bit;
    // the column wrapped, so that both sides of 180° are one meridian.
    const lat = Math.PI / 2 - (patch.y * down + j) * step;
    for (let i = 0; i <= across; i++) {
      const lon = -Math.PI + ((patch.x * across + i) % aroundSteps) * step;
      const nx = Math.cos(lat) * Math.cos(lon);
      const ny = Math.cos(lat) * Math.sin(lon);
      const nz = Math.sin(lat);
      positions[p] = nx * radiusM;
      positions[p + 1] = ny * radiusM;
      positions[p + 2] = nz * radiusM;
      normals[p] = nx;
      normals[p + 1] = ny;
      normals[p + 2] = nz;
      p += 3;
      st[q++] = i / across;
      st[q++] = 1 - j / down;
    }
  }
  const indices = new Uint16Array(across * down * 6);
  let k = 0;
  for (let j = 0; j < down; j++) {
    for (let i = 0; i < across; i++) {
      const a = j * (across + 1) + i;
      const b = a + 1;
      const c = a + across + 1;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }
  return { positions, normals, st, indices };
}
