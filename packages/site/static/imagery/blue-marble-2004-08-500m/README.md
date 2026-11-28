# Earth imagery: Blue Marble, August 2004, 500 m, levels 4 to 6

This folder describes the day side's sharper tiles: NASA's "Blue Marble: Next Generation" base map with topography and bathymetry for August 2004, at its full 500 m, cut into levels 4, 5 and 6 of the 3D view's tiles. **The tiles themselves are not here.** They live in the staging and production data buckets (below), from which the 3D view draws them wherever the build is told that host's address, as the staging and production builds are. What is committed is this note and `manifest.json`, which lists every tile's path, size and SHA-256, so that the upload and the site can be checked against it and the set made again.

Levels 0 to 3 stay as they are, in `../blue-marble-2004-08/`, cut from NASA's 2 km map of the same month. The 3D view draws levels 0 to 3 from there and levels 4 to 6 from the bucket (`packages/site/README.md`, "Levels 4 to 6, from the data host"). The night side's matching set is `../black-marble-2016-500m/`.

## Sources

NASA publishes the 500 m map as eight JPEGs of 21600 × 21600, each 90° × 90°, linked from <https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/>. Each address is `https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x21600x21600.<name>.jpg`. B1 was fetched on 2026-11-19 at 23:44 UTC, the other seven on 2026-11-20 at 00:22 UTC, each with one GET:

| File | Covers | Bytes | SHA-256 |
|---|---|---|---|
| A1 | 180° W to 90° W, 90° N to 0° | 54,280,546 | `c4a7e680f116928fe7d18fd00ebe99e5e3a5546e01e6b5590cb002f8bcfe5280` |
| A2 | 180° W to 90° W, 0° to 90° S | 24,328,476 | `5cb88e3a7ae06c6bf4e02ba7a2b0f1830b866f8c71c77731bf3b7fa6ec3465ec` |
| B1 | 90° W to 0°, 90° N to 0° | 54,137,687 | `e97d841e2868dc2272c62aae396da17fc6b5cfbbd1de851dede201992cc8400c` |
| B2 | 90° W to 0°, 0° to 90° S | 47,001,732 | `a26bbe66210cdf590f94c19ea9932998de375436b9a2a0a0578199863b1ff6f3` |
| C1 | 0° to 90° E, 90° N to 0° | 89,081,015 | `125548df79d482b91fc6e24a381775b293c6fa27180c5f220736a6b1e3599243` |
| C2 | 0° to 90° E, 0° to 90° S | 39,324,538 | `b5b602a0258afe81154c63542aac8e242cddbc4f3175df62cb05e1144925afec` |
| D1 | 90° E to 180° E, 90° N to 0° | 69,167,032 | `89bb1fb179220e226aacab885a763b81fee72cca6ab89ecdef87ef32961fe2b0` |
| D2 | 90° E to 180° E, 0° to 90° S | 43,499,590 | `2f9d601698e66c37558792950c37ac2141105b52cc4485a258909817935a364e` |

- **Together** 420,820,616 bytes, 86400 × 43200 pixels: about 464 m a pixel at the equator.
- **Where each file goes** was checked, not taken from the names alone: each file shrunk to 2048 px matched the committed level 3 tiles of its own place at 35.9 to 42.1 dB (PSNR), and those of every other place at 14.2 dB or less.
- **Credit:** NASA Earth Observatory. The page of the Blue Marble: Next Generation collection, <https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/>, asks: "Anyone using or republishing Blue Marble: Next Generation please credit 'NASA Earth Observatory.'" The same page says it "was produced by Reto Stöckli, NASA Earth Observatory (NASA Goddard Space Flight Center)."
- **Terms:** NASA's Images and Media Usage Guidelines, <https://www.nasa.gov/nasa-brand-center/images-and-media/>, say that NASA content, images among it, "generally are not subject to copyright in the United States", and that "NASA should be acknowledged as the source of the material". The tiles are used under those guidelines, with the credit above. The image carries no NASA insignia. It is the same collection as `../blue-marble-2004-08/`, so the globe's credit line does not change.
- **Checked:** the wording quoted here is as `../blue-marble-2004-08/README.md` records it, checked on 2026-11-14.

## Where the tiles live

- **Staging:** the staging bucket, under `imagery/blue-marble-2004-08-500m/`, so a tile's address is `https://staging-data.openlaunchtracker.org/imagery/blue-marble-2004-08-500m/<level>/<x>/<y>.avif`. They were uploaded once, through R2's S3 endpoint with a key of their own, with `Content-Type: image/avif` and `Cache-Control: public, max-age=31536000, immutable`. Every tile was then read back at its address, with the site's `Origin`, and matched `manifest.json` byte for byte; each came with that `Cache-Control` and `Access-Control-Allow-Origin: *`.
- **Production:** the production bucket, under the same key, `imagery/blue-marble-2004-08-500m/`, so a tile's address is `https://data.openlaunchtracker.org/imagery/blue-marble-2004-08-500m/<level>/<x>/<y>.avif`. The same files were copied there from the staging bucket and checked against `manifest.json`.
- **Never overwritten.** A different cut goes under a new folder name, with its own note and manifest, so that browsers and Cloudflare's cache never mix tiles of two sets.

## The tiles

| Level | Whole map | Tiles across × down | Km per pixel at the equator | AVIF quality | Files | Bytes |
|---|---|---|---|---|---|---|
| 4 | 16384 × 8192 | 32 × 16 | 2.4 | 65 | 512 | 6,258,274 |
| 5 | 32768 × 16384 | 64 × 32 | 1.2 | 70 | 2,048 | 23,327,083 |
| 6 | 65536 × 32768 | 128 × 64 | 0.61 | 71 | 8,192 | 72,862,166 |
| **All** | | | | | **10,752** | **102,447,523** |

- **Files** are `<level>/<x>/<y>.avif`, 512 px square, in the layout of CesiumJS's `GeographicTilingScheme`, as levels 0 to 3 are: `x` counts east from 180° W and `y` south from the north pole. Every tile of each level is made, from `4/0/0.avif` to `6/127/63.avif`, polar and ocean tiles too, so that the site never meets a missing one.
- **A tile** is 8.9 KB on average at level 6, from 340 bytes (open ocean) to 98,362 bytes (`6/91/19.avif`, in the Karakoram).
- **Level 6 enlarges nothing:** 65,536 pixels round the equator is coarser than NASA's 86,400. A level 7 would only enlarge NASA's pixels.

## How the tiles were made

The script is `packages/site/tools/cut_earth_tiles.py`, kept outside `static/` so that it is not published. It needs Python 3 and Pillow, in a virtual environment outside the repository, as `../blue-marble-2004-08/README.md` describes. Download the eight files above into one folder, and from the repository root run:

```sh
/path/outside/the/repository/venv/bin/python -I packages/site/tools/cut_earth_tiles.py \
  blue-marble-2004-08-500m /path/to/the/eight/files \
  /path/outside/the/repository/blue-marble-2004-08-500m \
  packages/site/static/imagery/blue-marble-2004-08-500m/manifest.json \
  --quality 65,70,71 --jobs 3
```

The arguments are the set, the folder holding the eight files, the folder for the tiles (never inside the repository; the cutter refuses one), the manifest, the AVIF quality of levels 4, 5 and 6, and the number of encoders run side by side. The cutter checks each file's SHA-256 against the table above and refuses any other.

- **One file at a time.** Each file's level 6 is the file scaled from 21600 to 16384 px with a Lanczos filter; level 5 is level 6 halved the same way, and level 4 level 5 halved, as `cut_tiles.py` makes levels 0 to 3. Nothing else is changed: no color, brightness or contrast.
- **No seams at the files' edges.** Before scaling, each file is padded with 675 pixels of its neighbors on every side that has one: east and west always, wrapping across the 180th meridian, and across the equator. Nothing is added beyond the poles, where the filter stops at the map's edge as it would on the whole map. 675 source pixels are 512 at level 6, 256 at level 5 and 128 at level 4, so the padded file's pixels fall exactly on the whole map's, and the border is far wider than the filter reaches. It is cropped off after scaling. Checked around the corners at 0°, 0° and 180°, 0°, over 1,024 level 6 pixels each way from the corner: the cut's pixels at all three levels were identical, every one, to a single cut of the four files' corners put together. NASA's map has a join of its own at the 180th meridian, where its two ends meet: there the neighboring pixel columns differ several times as much as anywhere inside the files, and at level 6 it shows as a faint line (through Chukotka, for one). The cutter neither makes it nor hides it.
- **AVIF settings:** the `aom` encoder at speed 6 (the default), 4:2:0 chroma, full range, one thread an encoder so that a tile's bytes never depend on how the work was shared out, no color profile.
- **On 2026-11-20,** with Python 3.9.6 and Pillow 11.3.0 (libavif 1.3.0) on macOS, the cut took about 4 minutes. Two more cuts of file C1 alone, one with 2 encoders and one with 5, made the same 1,344 files as each other and as the full cut, byte for byte, and the same manifest as each other. Another Pillow or libavif version may encode different bytes for the same pictures.

## Choosing the AVIF quality

Each level's quality is the lowest whose pooled PSNR (from the squared error summed over all the tiles) is at least that of JPEG at quality 86 with the settings of levels 0 to 3 (progressive, 4:2:0, optimized tables). The sample was 64 real tiles of each level, 8 from each file, drawn at random with a fixed seed, ocean and ice among them:

| Level | JPEG 86 | AVIF chosen | AVIF's bytes against JPEG's | The step below |
|---|---|---|---|---|
| 4 | 38.69 dB | q65: 38.80 dB | 0.47 | q63: 38.66 dB |
| 5 | 40.70 dB | q70: 40.90 dB | 0.51 | q68: 40.68 dB |
| 6 | 41.47 dB | q71: 41.52 dB | 0.50 | q70: 41.37 dB |

- libavif's quality moves in uneven steps (63 and 64 make the same file); the table gives the lowest number of each step.
- An earlier measurement on file B1 alone, with 64 tiles of level 6, chose quality 75. The sample over all eight files needs less at every level, so each level was calibrated on that sample, not on B1.

## The manifest

`manifest.json` holds:

- `sources`: each file's name, size in pixels, the degrees it covers and its SHA-256;
- `cut`: the tile size, the border in source pixels, the format and encoder settings, the resampling filter and Pillow's version;
- `levels`: for each level, the whole map's size, tiles across and down, the quality, its files and bytes;
- `tileCount` and `totalBytes`;
- `tiles`: every file's path, from `4/0/0.avif` to `6/127/63.avif`, with its size and SHA-256.

The cutter writes it; it is not edited by hand.
