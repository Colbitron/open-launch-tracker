# Earth imagery at night: Black Marble 2016, 500 m, levels 4 to 6

This folder describes the night side's sharper tiles: NASA's "Black Marble" map of Earth at night for 2016, in color, at its full 500 m, cut into levels 4, 5 and 6 of the 3D view's tiles. **The tiles themselves are not here.** They live in the staging and production data buckets (below), from which the 3D view draws them wherever the build is told that host's address, as the staging and production builds are. What is committed is this note and `manifest.json`, which lists every tile's path, size and SHA-256, so that the upload and the site can be checked against it and the set made again.

Levels 0 to 3 stay as they are, in `../black-marble-2016/`, cut from NASA's 3 km map of the same year. The 3D view draws levels 0 to 3 from there and levels 4 to 6 from the bucket (`packages/site/README.md`, "Levels 4 to 6, from the data host"). The day side's matching set is `../blue-marble-2004-08-500m/`, with the same levels, so the globe asks for the same tiles of each.

## Sources

NASA publishes the 500 m map as eight JPEGs of 21600 × 21600, each 90° × 90°, linked from <https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/>, which says: "500m (86400x43200). The 500m global map is divided into tiles (21600x21600)". It is a composite of the cloud-free nights of 2016 as the Suomi NPP satellite's VIIRS instrument saw them, released in 2017. Each address is `https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144898/BlackMarble_2016_<name>.jpg`. B1 was fetched on 2026-11-19 at 23:44 UTC, the other seven on 2026-11-20 at 00:22 UTC, each with one GET:

| File | Covers | Bytes | SHA-256 |
|---|---|---|---|
| A1 | 180° W to 90° W, 90° N to 0° | 30,825,698 | `f9e9a0fc1c6227bfb174639e5ff70d4f081810b4c72834a1ccdb9687150436f2` |
| A2 | 180° W to 90° W, 0° to 90° S | 7,830,664 | `ed5c047b606caca73a829c912c8388db07ecfa6670baf1358fd9e538ef773428` |
| B1 | 90° W to 0°, 90° N to 0° | 29,472,401 | `d0ef6a0b15032d277235d59c336e82c6fbe9693cfa26aaa72fec92962574d11e` |
| B2 | 90° W to 0°, 0° to 90° S | 21,337,236 | `f56f36e2b76993b34dcf83163d8c8a23255251031597337833c9eb2400c5aa9b` |
| C1 | 0° to 90° E, 90° N to 0° | 59,097,456 | `446fcc72755ebc3625f96d39f2bcb247016038b74c90c655a65991e6de71b3b5` |
| C2 | 0° to 90° E, 0° to 90° S | 13,553,256 | `f52cb69c0eadb2efa0868472cca59ac5461df5c4a0ce27846bff1e60cbafbe44` |
| D1 | 90° E to 180° E, 90° N to 0° | 39,122,860 | `449fdd6b2f6eec087f56b5a0dcee5ab3213ea0ade75ec746f38cea76f3acd442` |
| D2 | 90° E to 180° E, 0° to 90° S | 14,400,257 | `295a0b58aefc581ee3bcc8e513ce4e1a475057ab3de9dc94ccf5c0fe39be9972` |

- **Together** 215,639,828 bytes, 86400 × 43200 pixels: about 464 m a pixel at the equator.
- **Where each file goes** was checked, not taken from the names alone: each file shrunk to 2048 px matched the committed level 3 tiles of its own place at 35.3 to 49.1 dB (PSNR), and those of every other place at 25.0 dB or less.
- **Credit:** NASA's full line, from Earth Observatory's article on these maps, <https://science.nasa.gov/earth/earth-observatory/night-light-maps-open-up-new-applications-90008/>:

  > NASA Earth Observatory images by Joshua Stevens, using Suomi NPP VIIRS data from Miguel Román, NASA GSFC

  The page of the maps themselves gives no credit line and no license text. The globe carries the short credit it has already, "Earth imagery: NASA Earth Observatory", which is true of this set too; the full line is to go on the credits page, as `../black-marble-2016/README.md` says.
- **Terms:** NASA's Images and Media Usage Guidelines, <https://www.nasa.gov/nasa-brand-center/images-and-media/>, say that NASA content, images among it, "generally are not subject to copyright in the United States", and that "NASA should be acknowledged as the source of the material". The tiles are used under those guidelines, with the credit above. The image carries no NASA insignia, and the eight files' own metadata carries no rights statement. It is the same collection as `../black-marble-2016/`.
- **Checked:** the wording quoted here is as `../black-marble-2016/README.md` records it, checked on 2026-11-16; the files' metadata on 2026-11-20.

## Where the tiles live

- **Staging:** the staging bucket, under `imagery/black-marble-2016-500m/`, so a tile's address is `https://staging-data.openlaunchtracker.org/imagery/black-marble-2016-500m/<level>/<x>/<y>.avif`. They were uploaded once, through R2's S3 endpoint with a key of their own, with `Content-Type: image/avif` and `Cache-Control: public, max-age=31536000, immutable`. Every tile was then read back at its address, with the site's `Origin`, and matched `manifest.json` byte for byte; each came with that `Cache-Control` and `Access-Control-Allow-Origin: *`.
- **Production:** the production bucket, under the same key, `imagery/black-marble-2016-500m/`, so a tile's address is `https://data.openlaunchtracker.org/imagery/black-marble-2016-500m/<level>/<x>/<y>.avif`. The same files were copied there from the staging bucket and checked against `manifest.json`.
- **Never overwritten.** A different cut goes under a new folder name, with its own note and manifest, so that browsers and Cloudflare's cache never mix tiles of two sets.

## The tiles

| Level | Whole map | Tiles across × down | Km per pixel at the equator | AVIF quality | Files | Bytes |
|---|---|---|---|---|---|---|
| 4 | 16384 × 8192 | 32 × 16 | 2.4 | 60 | 512 | 2,014,692 |
| 5 | 32768 × 16384 | 64 × 32 | 1.2 | 58 | 2,048 | 6,017,003 |
| 6 | 65536 × 32768 | 128 × 64 | 0.61 | 62 | 8,192 | 20,149,578 |
| **All** | | | | | **10,752** | **28,181,273** |

- **Files** are `<level>/<x>/<y>.avif`, 512 px square, in the layout of CesiumJS's `GeographicTilingScheme`, as levels 0 to 3 are: `x` counts east from 180° W and `y` south from the north pole. Every tile of each level is made, from `4/0/0.avif` to `6/127/63.avif`, polar and ocean tiles too, so that the site never meets a missing one.
- **A tile** is 2.5 KB on average at level 6, from 339 bytes (dark ocean) to 74,057 bytes (`6/91/21.avif`, Delhi).
- **Level 6 enlarges nothing:** 65,536 pixels round the equator is coarser than NASA's 86,400.

## How the tiles were made

The script is `packages/site/tools/cut_earth_tiles.py`, kept outside `static/` so that it is not published. It needs Python 3 and Pillow, in a virtual environment outside the repository, as `../black-marble-2016/README.md` describes. Download the eight files above into one folder, and from the repository root run:

```sh
/path/outside/the/repository/venv/bin/python -I packages/site/tools/cut_earth_tiles.py \
  black-marble-2016-500m /path/to/the/eight/files \
  /path/outside/the/repository/black-marble-2016-500m \
  packages/site/static/imagery/black-marble-2016-500m/manifest.json \
  --quality 60,58,62 --jobs 3
```

The arguments are the set, the folder holding the eight files, the folder for the tiles (never inside the repository; the cutter refuses one), the manifest, the AVIF quality of levels 4, 5 and 6, and the number of encoders run side by side. The cutter checks each file's SHA-256 against the table above and refuses any other.

Exactly as the day set's 500 m tiles were made (`../blue-marble-2004-08-500m/README.md`, "How the tiles were made"):

- **One file at a time.** Each file's level 6 is the file scaled from 21600 to 16384 px with a Lanczos filter; level 5 is level 6 halved the same way, and level 4 level 5 halved. Nothing else is changed: no color, brightness or contrast was touched in the files. The 3D view brightens the layer as it draws it, and says why, in `src/lib/3d-view/day-night.ts`.
- **No seams at the files' edges.** Each file is padded with 675 pixels of its neighbors (512 at level 6) on every side that has one, wrapping across the 180th meridian, and nothing beyond the poles; the border is cropped off after scaling. Checked around the corners at 0°, 0° and 180°, 0°, over 1,024 level 6 pixels each way from the corner: the cut's pixels at all three levels were identical, every one, to a single cut of the four files' corners put together. NASA's map has a join of its own at the 180th meridian, where its two ends meet: there the neighboring pixel columns differ several times as much as anywhere inside the files, and at level 6 it shows as a faint line (through Chukotka, for one). The cutter neither makes it nor hides it.
- **AVIF settings:** the `aom` encoder at speed 6 (the default), 4:2:0 chroma, full range, one thread an encoder, no color profile.
- **On 2026-11-20,** with Python 3.9.6 and Pillow 11.3.0 (libavif 1.3.0) on macOS, the cut took about 4 minutes. Another Pillow or libavif version may encode different bytes for the same pictures.

## Choosing the AVIF quality

Each level's quality is the lowest whose pooled PSNR (from the squared error summed over all the tiles) is at least that of JPEG at quality 86 with the settings of levels 0 to 3 (progressive, 4:2:0, optimized tables). The sample was 64 real tiles of each level, 8 from each file, drawn at random with a fixed seed, dark ocean among them:

| Level | JPEG 86 | AVIF chosen | AVIF's bytes against JPEG's | The step below |
|---|---|---|---|---|
| 4 | 42.83 dB | q60: 42.96 dB | 0.35 | q58: 42.78 dB |
| 5 | 43.23 dB | q58: 43.29 dB | 0.29 | q57: 43.11 dB |
| 6 | 44.04 dB | q62: 44.21 dB | 0.28 | q60: 43.87 dB |

- libavif's quality moves in uneven steps (58 and 59 make the same file at level 4, as do 60 and 61 at level 6); the table gives the lowest number of each step.
- An earlier measurement on file B1 alone, with 64 tiles of level 6, chose quality 55. So each level was calibrated on the sample over all eight files, not on B1.

## The manifest

`manifest.json` holds:

- `sources`: each file's name, size in pixels, the degrees it covers and its SHA-256;
- `cut`: the tile size, the border in source pixels, the format and encoder settings, the resampling filter and Pillow's version;
- `levels`: for each level, the whole map's size, tiles across and down, the quality, its files and bytes;
- `tileCount` and `totalBytes`;
- `tiles`: every file's path, from `4/0/0.avif` to `6/127/63.avif`, with its size and SHA-256.

The cutter writes it; it is not edited by hand.
