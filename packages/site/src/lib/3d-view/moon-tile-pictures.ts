// The Moon's tiles' pictures, once loaded, and which picture a patch is
// drawn with: its own tile's, or the nearest loaded above it, or, failing
// both, the 4K map. Knows nothing of CesiumJS (docs/adr/0005): a picture
// is whatever the drawing makes of a tile, a texture in moon-layer.ts, and
// `destroy` frees it.
//
// A memory cap: over it, the pictures least recently drawn are destroyed,
// never one drawn in the last frame, and never the 4K map, which this
// cache does not hold.
//
// Nothing loads a tile yet, so every patch is drawn with the 4K map. The
// loader, when it comes, puts each picture here as it is made (`put`). It
// asks only for `wantedMoonTiles`, never a row the cut did not make; a tile
// that answers 404 or does not decode (there is no JPEG set: a browser
// without AVIF has none) switches the whole set off, and every patch keeps
// the 4K map, today's Moon.
import {
  moonTileAbove,
  moonTileKey,
  type MoonPatch,
  type MoonTile,
} from "#lib/3d-view/moon-tiles.js";

/** The picture a patch is drawn with, and the tile it was cut for. */
export interface Holder<Picture> {
  readonly tile: MoonTile;
  readonly picture: Picture;
}

export interface MoonTilePictures<Picture> {
  /** Keeps a tile's picture, of so many bytes. */
  put: (tile: MoonTile, picture: Picture, bytes: number) => void;
  has: (tile: MoonTile) => boolean;
  /**
   * The picture to draw a patch with: the tile's it wants, if loaded, or
   * the nearest loaded tile's above that; undefined for the 4K map.
   */
  holderOf: (patch: MoonPatch) => Holder<Picture> | undefined;
  /**
   * The pictures drawn in this frame, which are then kept; the least
   * recently drawn of the rest are destroyed while over the cap.
   */
  drawn: (holders: Iterable<Holder<Picture>>) => void;
  /** The bytes held. */
  bytes: () => number;
  /** Destroys every picture. */
  clear: () => void;
}

interface Kept<Picture> {
  readonly holder: Holder<Picture>;
  readonly bytes: number;
  lastDrawn: number;
}

export function createMoonTilePictures<Picture>(options: {
  /** The cap, which may follow the canvas's size. */
  readonly mostBytes: () => number;
  readonly destroy: (picture: Picture) => void;
}): MoonTilePictures<Picture> {
  const kept = new Map<string, Kept<Picture>>();
  let held = 0;
  let frame = 0;

  const remove = (key: string, entry: Kept<Picture>) => {
    kept.delete(key);
    held -= entry.bytes;
    options.destroy(entry.holder.picture);
  };

  return {
    put(tile, picture, bytes) {
      const key = moonTileKey(tile);
      const old = kept.get(key);
      if (old !== undefined) remove(key, old);
      kept.set(key, {
        holder: { tile: { level: tile.level, x: tile.x, y: tile.y }, picture },
        bytes,
        lastDrawn: frame,
      });
      held += bytes;
    },
    has: (tile) => kept.has(moonTileKey(tile)),
    holderOf(patch) {
      const from = patch.tileLevel ?? patch.level - 1;
      for (let level = from; level >= 0; level--) {
        const found = kept.get(moonTileKey(moonTileAbove(patch, level)));
        if (found !== undefined) return found.holder;
      }
      return undefined;
    },
    drawn(holders) {
      frame += 1;
      for (const { tile } of holders) {
        const entry = kept.get(moonTileKey(tile));
        if (entry !== undefined) entry.lastDrawn = frame;
      }
      const most = options.mostBytes();
      if (held <= most) return;
      const oldest = [...kept.entries()]
        .filter(([, entry]) => entry.lastDrawn < frame)
        .sort(([, a], [, b]) => a.lastDrawn - b.lastDrawn);
      for (const [key, entry] of oldest) {
        if (held <= most) break;
        remove(key, entry);
      }
    },
    bytes: () => held,
    clear() {
      for (const [key, entry] of [...kept.entries()]) remove(key, entry);
    },
  };
}
