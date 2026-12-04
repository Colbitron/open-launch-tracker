# Earth imagery: Blue Marble, August 2004

NASA's "Blue Marble: Next Generation" base map with topography and bathymetry for August 2004, cut into levels 0 to 3 of the 3D view's day-side tiles (about 4.9 km a pixel at level 3).

- **Source:** <https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x21600x10800.jpg>, linked from <https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/>. SHA-256 `05d984f723776f3d44fc473cc3d9eb67a48c425e82a56d7133e3761b2e231e86`.
- **Credit:** NASA Earth Observatory. The [collection's page](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/) asks: "Anyone using or republishing Blue Marble: Next Generation please credit 'NASA Earth Observatory.'" It was produced by Reto Stöckli, NASA Earth Observatory (NASA Goddard Space Flight Center).
- **Terms:** NASA's [Images and Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) say NASA content "generally [is] not subject to copyright in the United States" and that "NASA should be acknowledged as the source of the material". The imagery is used under them, with the credit above, and carries no NASA insignia.

## How the tiles were made

`packages/site/tools/cut_tiles.py` scales the source to 8192 × 4096 with a Lanczos filter, cuts 512 px JPEG tiles (quality 86, progressive, 4:2:0, optimized tables) and halves for each coarser level. Nothing else is changed. It needs Python 3 and Pillow 11.3.0, in a virtual environment outside the repository:

```sh
python3 -m venv /path/outside/the/repository/venv
/path/outside/the/repository/venv/bin/pip install Pillow==11.3.0
```

Then, from the repository root, with the source downloaded and its SHA-256 checked:

```sh
/path/outside/the/repository/venv/bin/python packages/site/tools/cut_tiles.py \
  world.topo.bathy.200408.3x21600x10800.jpg \
  packages/site/static/imagery/blue-marble-2004-08 3 86
```

With that Pillow it makes the committed files byte for byte. Files are `<level>/<x>/<y>`, in the layout of CesiumJS's `GeographicTilingScheme`: `x` counts east from 180° W and `y` south from the north pole.

A different image, cut or size goes in a new folder with its own note, so browsers and caches never mix files of two sets.
