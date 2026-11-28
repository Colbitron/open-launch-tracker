# Moon imagery: CGI Moon Kit, 2025 color map, in tiles

This folder describes the Moon's tiles: NASA's full-size color map of the Moon, 0.4 km per pixel, cut into a pyramid of small AVIF pictures for close views. **The tiles themselves are not here.** They live in R2 (below), and the site does not draw them yet; Git ignores any tile folder put here. What is committed is this note and `manifest.json`, which lists every tile's path, size and SHA-256, so that the upload and the site can be checked against it and the set made again.

Today's whole-Moon map, `../moon-svs-4720/lroc-color-4k.jpg`, stays as it is: it is the picture for far views, and is to be the fallback for any tile not yet loaded. The tiles are three levels under it.

## Source

- **File:** <https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_16bit_srgb.tif>, the full-size 16-bit sRGB color TIFF linked from <https://svs.gsfc.nasa.gov/4720/>, the same "CGI Moon Kit" page and the same 2025 color map as `../moon-svs-4720/`. Its `Last-Modified` was 2025-12-03.
- **Fetched:** 2026-11-19, with one GET. The file was 2,618,490,100 bytes, with SHA-256 `4be1ed002f72c2a96ab245af64cf8a84c560d5498a2a7e7e3b568d38e2833752`.
- **What it is:** a classic little-endian TIFF, 27360 × 13680, three 16-bit samples, LZW, no predictor, one row a strip. Equirectangular, longitude 0 in the middle, north at the top, as the 4K map. 27,360 pixels round the equator is about 0.40 km a pixel.
- **Credit, terms, not for science:** exactly as `../moon-svs-4720/README.md` gives them, since it is the same kit on the same page: "Please give credit for this item to: NASA's Scientific Visualization Studio", used under NASA's Images and Media Usage Guidelines, <https://www.nasa.gov/nasa-brand-center/images-and-media/>, and "optimized for aesthetics, not science". The globe's credit line does not change.

## Where the tiles live

- **Staging:** the staging bucket, the R2 bucket that serves the published files, under `imagery/moon-svs-4720-tiles/`, so a tile's address is `https://staging-data.openlaunchtracker.org/imagery/moon-svs-4720-tiles/<level>/<x>/<y>.avif`. The tiles were uploaded once, to be served with `Content-Type: image/avif` and `Cache-Control: public, max-age=31536000, immutable`.
- **Production:** the production bucket, under the same key, `imagery/moon-svs-4720-tiles/`, so a tile's address is `https://data.openlaunchtracker.org/imagery/moon-svs-4720-tiles/<level>/<x>/<y>.avif`. The same files were copied there from the staging bucket and checked against `manifest.json`.
- **Never overwritten.** A different cut goes under a new folder name, with its own note and manifest, so that browsers and Cloudflare's cache never mix tiles of two sets.

## The pyramid

| Level | Whole map | Tiles across × down | Km per pixel | A tile spans | AVIF quality | Files | Bytes |
|---|---|---|---|---|---|---|---|
| 0 | 6840 × 3420 | 12 × 6 | 1.60 | 30° | 71 | 72 | 1,871,160 |
| 1 | 13680 × 6840 | 24 × 12 | 0.80 | 15° | 74 | 240 | 6,701,702 |
| 2 | 27360 × 13680 | 48 × 24 | 0.40 | 7.5° | 81 | 960 | 27,427,317 |
| **All** | | | | | | **1,272** | **36,000,179** |

- **Level 2 is NASA's own pixels,** untouched: 27360 = 48 × 570. Each coarser level is the one above halved with a Lanczos filter.
- **Files** are `<level>/<x>/<y>.avif`, `x` counting east from 180° W and `y` south from the north pole, as the Earth tiles are.
- **Each file is 572 × 572:** its 570 px tile and one pixel of its neighbors all round, wrapped across the 180th meridian, and at the poles the edge row repeated. The drawing is to sample the inner 570 px, so two tiles enlarged side by side blend into each other instead of meeting in a line.
- **A tile** is about 24 KB at the equator and 28.6 KB on average at level 2, 54 KB at most.
- **Rows beyond 70° stop at level 0** (below): `rowsNotMade` in the manifest lists them, 240 files in all. A view there is to draw level 0's tile.

## How the tiles were made

The script is `packages/site/tools/cut_moon_tiles.py`, kept outside `static/` so that it is not published. It needs Python 3 and Pillow, in a virtual environment outside the repository, as the Earth imagery's notes describe. Download the source above, check its SHA-256, and from the repository root run:

```sh
/path/outside/the/repository/venv/bin/python -I packages/site/tools/cut_moon_tiles.py \
  lroc_color_16bit_srgb.tif /path/outside/the/repository/moon-svs-4720-tiles \
  packages/site/static/imagery/moon-svs-4720-tiles/manifest.json \
  --quality 71,74,81 --polar-finest 0 --jobs 8
```

The arguments are the source, the folder for the tiles (never inside the repository; the cutter refuses one), the manifest, the AVIF quality of levels 0, 1 and 2, the finest level for the polar rows, and the number of encoders run side by side.

- **Reading:** Pillow opens the 16-bit TIFF as 8-bit RGB, keeping each sample's high byte. Nothing else is changed: no color, brightness or contrast.
- **AVIF settings:** the `aom` encoder at speed 4, 4:2:0 chroma, full range, one thread an encoder, no color profile. The files are tagged as sRGB (CICP 1/13/6), which the TIFF is.
- **On 2026-11-19,** with Python 3.9.6 and Pillow 11.3.0 (libavif 1.3.0) on macOS, the cut took 2.5 minutes and about 5 GB of memory. A second run made the same 1,272 files and the same manifest, byte for byte. Another Pillow or libavif version may encode different bytes for the same pictures.

## Choosing the AVIF quality

Each level's quality is the one whose mean PSNR against the source is nearest to that of JPEG at quality 86 with the Earth tiles' settings (progressive, 4:2:0, optimized tables), on 12 real tiles of that level, spread over longitude and over latitudes within 70°, each cut as a 572 px file is:

| Level | JPEG 86: mean PSNR | AVIF chosen: mean PSNR | AVIF's bytes against JPEG's | The next step up |
|---|---|---|---|---|
| 0 | 39.66 dB | q71: 39.58 dB | 0.64 | q73: 39.84 dB, 0.68 |
| 1 | 40.37 dB | q74: 40.31 dB | 0.65 | q76: 40.61 dB, 0.71 |
| 2 | 41.85 dB | q81: 41.82 dB | 0.70 | q82: 42.12 dB, 0.77 |

- **Not one quality for all levels.** Each finer level is grainier, and JPEG keeps more of it: one quality would be wasteful at level 0 or short at level 2.
- **Not quality 65.** It matched JPEG 86 on 12 tiles of the 4K map (37.8 dB); on the full size's tiles it reached only 37.6 to 39.6 dB, 1.5 to 2.2 dB short of JPEG's. The full size's tiles are grainier than the 4K map's, and AVIF's lead over JPEG narrows as the grain grows.
- **Speed 4, not 6,** the default: speed 6 needed qualities 76, 77 and 84 to match, at 0.74, 0.72 and 0.81 of JPEG's bytes. Speed 4 takes about ten times as long, which is minutes for the whole set.
- **Not 4:4:4.** Full chroma matched JPEG at level 2 with 0.65 of its bytes, but it needs AVIF's High profile, and not every decoder has it. 4:2:0 is AVIF's baseline, which every browser that shows AVIF decodes.
- libavif's quality moves in uneven steps: 71 and 72 make the same file, as do 74 and 75. The table gives the lowest number of each step.

## The poles

Beyond about 70° the map is a coarser fill (`../moon-svs-4720/README.md`). Measured per degree of latitude on the full size: the root-mean-square change, in 8-bit levels, when the map is halved and enlarged back (what a level 1 tile loses against level 2), and when it is quartered and enlarged back (level 0 against level 2):

| Latitudes | Halved and back | Quartered and back |
|---|---|---|
| 90° to 70° N | 0.30 to 0.39 | 0.43 to 0.48 |
| 67° N to 67° S | 1.5 to 3.4 | 2.0 to 4.9 |
| 70° to 90° S | 0.34 to 0.42 | 0.45 to 0.52 |

Rounding to 8 bits alone accounts for about 0.3. So beyond 70° the fill holds nothing finer than level 0's 1.6 km: shown at level 1 or 2 it would only be level 0 enlarged. The change from map to fill runs from about 67° to 70°, both north and south.

So **the tile rows wholly beyond 70° stop at level 0**: rows 0 and 11 of level 1, and rows 0, 1, 22 and 23 of level 2, are not made. Level 0's rows each span 30°, so none is wholly beyond 70°. Rows that cross 70° are made at every level. The saving is in files and in what a view over a pole asks for, not in bytes: a polar tile would have been 1 to 3 KB.

## The 4K map against the full size

NASA's 4K map, `lroc_color_16bit_srgb_4k.tif` (SHA-256 `9731fa8af425b6c2f88f277ecca82bf8c603f3743894f64ed7b25c5bfefa22ff`), against the full size shrunk to 4096 × 2048 with Pillow, both read as 8-bit:

- **Same place:** no offset. Shifting the shrink by up to 3 full-size pixels, a quarter of one at a time, the best match was no shift at all.
- **Same tone:** mean values within 0.006 of 255 per channel.
- **Nearly the same pixels:** 41.46 dB with a Lanczos filter (bicubic 40.06, box 39.15, bilinear 38.10). In brightness, 67% of pixels are within one level, 0.9% differ by 8 or more, the most by 33. NASA's is a shade crisper (a standard deviation of 24.2 against 23.8 in red): it was shrunk with a sharper filter.
- **Smaller than the JPEG's own loss:** the site's `lroc-color-4k.jpg` differs from NASA's 4K TIFF by 38.04 dB, and from the shrunk full size by 38.09.

So a tile does not shift or change tone as it replaces the 4K map; the step a viewer sees is the gain in sharpness. **Keep today's 4K map** as the far view and the fallback; nothing needs re-making.

## The manifest

`manifest.json` holds:

- `source`: the file's name, size in pixels and SHA-256;
- `cut`: the tile size, the border, the file's side, the format and encoder settings, the resampling filter, the polar latitude and finest polar level, and Pillow's version;
- `levels`: for each level, its size, tiles across and down, quality, the rows not made, its files and bytes;
- `tileCount` and `totalBytes`;
- `tiles`: every file's path, from `0/0/0.avif` to `2/47/21.avif`, with its size and SHA-256.

The cutter writes it; it is not edited by hand.
