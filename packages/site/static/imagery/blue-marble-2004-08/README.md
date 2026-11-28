# Earth imagery: Blue Marble, August 2004

The tiles in this folder are NASA's "Blue Marble: Next Generation" base map with topography and bathymetry for August 2004, cut down for the 3D view's whole-Earth imagery.

- **Source:** <https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x21600x10800.jpg>, linked from <https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/>.
- **Fetched:** 2026-11-13. The file was 27,216,225 bytes, with SHA-256 `05d984f723776f3d44fc473cc3d9eb67a48c425e82a56d7133e3761b2e231e86`.
- **Credit:** NASA Earth Observatory. The page of the Blue Marble: Next Generation collection, <https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/>, asks: "Anyone using or republishing Blue Marble: Next Generation please credit 'NASA Earth Observatory.'" The same page says it "was produced by Reto Stöckli, NASA Earth Observatory (NASA Goddard Space Flight Center)."
- **Terms:** NASA's Images and Media Usage Guidelines, <https://www.nasa.gov/nasa-brand-center/images-and-media/>, say that NASA content, images among it, "generally are not subject to copyright in the United States", and that "NASA should be acknowledged as the source of the material". The tiles are used under those guidelines, with the credit above. The image carries no NASA insignia.
- **Checked:** both pages, for the wording quoted here, on 2026-11-14.

## How the tiles were made

The 21600 × 10800 source was scaled to 8192 × 4096 with a Lanczos filter and cut into 512 px square JPEG tiles (quality 86, progressive, 4:2:0 chroma subsampling, optimized Huffman tables), then halved three times for the coarser levels: 170 tiles and about 5.5 MB in all. Nothing else was changed.

The script that does this is `packages/site/tools/cut_tiles.py`, kept outside `static/` so that it is not published. It needs Python 3 and Pillow. To make the tiles again, download the source above, check its SHA-256, and from the repository root run, with the virtual environment in a folder outside the repository:

```sh
python3 -m venv /path/outside/the/repository/venv
/path/outside/the/repository/venv/bin/pip install Pillow==11.3.0
/path/outside/the/repository/venv/bin/python packages/site/tools/cut_tiles.py \
  world.topo.bathy.200408.3x21600x10800.jpg \
  packages/site/static/imagery/blue-marble-2004-08 3 86
```

The arguments are the source, the folder, the finest level (3) and the JPEG quality (86). On 2026-11-14, with Python 3.9.6 and Pillow 11.3.0 on macOS, this made files identical, byte for byte, to the ones committed here. Another Pillow version may encode slightly different bytes for the same pictures.

The files are `<level>/<x>/<y>.jpg`, in the layout of CesiumJS's `GeographicTilingScheme`: level 0 is two tiles side by side, each level has twice as many tiles along each side as the one before, `x` counts east from 180° W and `y` counts south from the north pole. Level 3, the finest, is about 4.9 km per pixel at the equator.

A different image, or a finer level, goes in a new folder beside this one with its own note, so that browsers never mix cached tiles of two sets.
