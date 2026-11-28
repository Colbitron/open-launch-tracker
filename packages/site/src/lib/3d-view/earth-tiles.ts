// Where each tile of Earth's imagery is asked for. This module knows
// nothing of CesiumJS or the page (earth-tiles.test.ts holds it to these
// rules); globe.ts asks for tiles by it.
//
// - Levels 0 to 3 of each set are JPEG pictures in the site itself, under
//   static/imagery/<set>/ (tools/cut_tiles.py).
// - Levels 4 to 6 are AVIF pictures on the data host, the bucket the
//   published files are served from, under imagery/<set>-500m/
//   (tools/cut_earth_tiles.py; each set's manifest.json in static/imagery
//   lists them). Nothing on the data host is at levels 0 to 3.
// - Levels 4 to 6 are never asked of the site's own host. The site holds
//   none of them, and its host sends a 404 there with the year-long
//   `Cache-Control` of the imagery's pictures, so a browser would keep the
//   404 for a year (seen live on staging on 2026-11-20; README, "Earth
//   imagery"). With no data host, as with published files on the site's
//   own origin, those levels are not asked for anywhere.

/** Earth's two sets of imagery: by day, and at night. */
export type EarthSet = "day" | "night";

/** Each set's folder in the site, and on the data host. */
export const EARTH_FOLDERS: Readonly<
  Record<EarthSet, { readonly site: string; readonly data: string }>
> = {
  // NASA's Blue Marble Next Generation, August 2004.
  day: { site: "blue-marble-2004-08", data: "blue-marble-2004-08-500m" },
  // NASA's Black Marble, 2016.
  night: { site: "black-marble-2016", data: "black-marble-2016-500m" },
};

/** The finest level in the site. */
export const FINEST_LEVEL_ON_SITE = 3;

/**
 * The finest level of all: 0.61 km a pixel at the equator, NASA's 500 m
 * maps at their own sharpness.
 */
export const FINEST_LEVEL = 6;

/**
 * The data host's root, where Earth's levels 4 to 6 are, from the setting
 * for where published files are (`PUBLISHED_FILES_ADDRESS`, as
 * readPublishedFilesAddress returns it): the setting itself when it is an
 * address of another origin than the page's, and undefined when it is on
 * the page's own origin, as a path (the default) or as an absolute address,
 * a loopback one included, since the site holds none of those levels.
 *
 * @param pageOrigin The origin the page was served from, such as
 *   `location.origin`.
 */
export function imageryDataRoot(
  publishedFilesAddress: string,
  pageOrigin: string,
): string | undefined {
  if (!/^https?:\/\//.test(publishedFilesAddress)) return undefined;
  return new URL(publishedFilesAddress).origin === pageOrigin
    ? undefined
    : publishedFilesAddress;
}

/**
 * Each set's base address on the data host, by its folder there, or
 * undefined for each when there is no data host.
 */
export function earthDataAddresses(
  dataRoot: string | undefined,
): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.values(EARTH_FOLDERS).map(({ data }) => [
      data,
      dataRoot === undefined ? undefined : `${dataRoot}imagery/${data}/`,
    ]),
  );
}

/** Where one tile is asked for. */
export interface EarthTileAddress {
  /** The site's own host, or the data host. */
  host: "site" | "data";
  /** The folder the tile is in, on that host: on the data host, its set. */
  folder: string;
  url: string;
}

/**
 * Where a tile of a set is asked for, in CesiumJS's geographic tiling (x
 * from the 180th meridian eastward, y from the north pole southward), or
 * undefined if it is asked for nowhere: a level past the finest, or a
 * level only the data host has when there is none.
 *
 * @param roots The site's root and the data host's, each ending in a
 *   slash; the data host's is undefined when there is none.
 */
export function earthTileAddress(
  set: EarthSet,
  level: number,
  x: number,
  y: number,
  roots: { readonly site: string; readonly data: string | undefined },
): EarthTileAddress | undefined {
  const folders = EARTH_FOLDERS[set];
  const tile = `${String(level)}/${String(x)}/${String(y)}`;
  if (level <= FINEST_LEVEL_ON_SITE) {
    return {
      host: "site",
      folder: folders.site,
      url: `${roots.site}imagery/${folders.site}/${tile}.jpg`,
    };
  }
  if (level > FINEST_LEVEL || roots.data === undefined) return undefined;
  return {
    host: "data",
    folder: folders.data,
    url: `${roots.data}imagery/${folders.data}/${tile}.avif`,
  };
}
