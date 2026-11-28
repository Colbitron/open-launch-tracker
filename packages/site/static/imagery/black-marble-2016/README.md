# Earth imagery at night: Black Marble 2016

The tiles in this folder are NASA's "Black Marble" map of Earth at night for 2016, in color, cut down for the night side of the 3D view's globe. The day side is the set beside this one, `blue-marble-2004-08/`.

- **Source:** <https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144898/BlackMarble_2016_3km.jpg>, the 3 km color map (13500 × 6750) linked from <https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/>. It is a composite of the cloud-free nights of 2016 as the Suomi NPP satellite's VIIRS instrument saw them, released in 2017.
- **Fetched:** 2026-11-16. The file was 8,106,233 bytes, with SHA-256 `230aac448ae68c358be433dd518888cccb3a85ccf66f7b44326441c324ad6725`.
- **Credit:** NASA's full line, from Earth Observatory's article on these maps, <https://science.nasa.gov/earth/earth-observatory/night-light-maps-open-up-new-applications-90008/>:

  > NASA Earth Observatory images by Joshua Stevens, using Suomi NPP VIIRS data from Miguel Román, NASA GSFC

  The page of the maps themselves gives no credit line and no license text. The globe carries the short credit it had already, "Earth imagery: NASA Earth Observatory", which is true of this set and of the day set; the full line above is on the credits page (`docs/spec/site.md`, "Credits").
- **Terms:** NASA's Images and Media Usage Guidelines, <https://www.nasa.gov/nasa-brand-center/images-and-media/>, say that NASA content, images among it, "generally are not subject to copyright in the United States", and that "NASA should be acknowledged as the source of the material". The tiles are used under those guidelines, with the credit above. The image carries no NASA insignia, and the file's own metadata carries no rights statement.
- **Checked:** the three pages, for the wording quoted here, on 2026-11-16.

## How the tiles were made

Exactly as the day set's were. The 13500 × 6750 source was scaled to 8192 × 4096 with a Lanczos filter and cut into 512 px square JPEG tiles (quality 86, progressive, 4:2:0 chroma subsampling, optimized Huffman tables), then halved three times for the coarser levels: 170 tiles and 2,452,268 bytes in all, the largest 64,230 bytes. Nothing else was changed: no color, brightness or contrast was touched in the files. The 3D view brightens the layer as it draws it, and says why, in `src/lib/3d-view/day-night.ts`.

| Level | Tiles | Bytes     |
| ----- | ----- | --------- |
| 0     | 2     | 41,059    |
| 1     | 8     | 141,129   |
| 2     | 32    | 495,382   |
| 3     | 128   | 1,774,698 |

The script is `packages/site/tools/cut_tiles.py`, kept outside `static/` so that it is not published. The source file is not committed. To make the tiles again, download the source above, check its SHA-256, and from the repository root run, with the virtual environment in a folder outside the repository:

```sh
python3 -m venv /path/outside/the/repository/venv
/path/outside/the/repository/venv/bin/pip install Pillow==11.3.0
/path/outside/the/repository/venv/bin/python packages/site/tools/cut_tiles.py \
  BlackMarble_2016_3km.jpg \
  packages/site/static/imagery/black-marble-2016 3 86
```

The arguments are the source, the folder, the finest level (3) and the JPEG quality (86). On 2026-11-16, with Python 3.9.6 and Pillow 11.3.0 on macOS, this made files identical, byte for byte, to the ones committed here. Another Pillow version may encode slightly different bytes for the same pictures.

The files are `<level>/<x>/<y>.jpg`, in the layout of CesiumJS's `GeographicTilingScheme`, the same as the day set's: level 0 is two tiles side by side, each level has twice as many tiles along each side as the one before, `x` counts east from 180° W and `y` counts south from the north pole. Level 3, the finest, is about 4.9 km per pixel at the equator, which is coarser than the source's 3 km: the two sets have the same levels, so the globe asks for the same tiles of each.

A different image, or a finer level, goes in a new folder beside this one with its own note, so that browsers never mix cached tiles of two sets.
