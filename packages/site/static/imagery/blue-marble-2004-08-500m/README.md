# Earth imagery: Blue Marble, August 2004, 500 m, levels 4 to 6

NASA's "Blue Marble: Next Generation" base map with topography and bathymetry for August 2004, at NASA's full 500 m, cut into levels 4 to 6 of the 3D view's tiles. Levels 0 to 3 are in `../blue-marble-2004-08/`. The 3D view draws levels 4 to 6 from the data host wherever a build is given its address.

- **Source:** eight JPEGs of 21600 × 21600, each 90° × 90°, at `https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x21600x21600.<name>.jpg` for `A1` to `D2`, linked from <https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/>. Their SHA-256 are in `manifest.json`, and the cutter refuses any other file.
- **Credit:** NASA Earth Observatory. The [collection's page](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/) asks: "Anyone using or republishing Blue Marble: Next Generation please credit 'NASA Earth Observatory.'" It was produced by Reto Stöckli, NASA Earth Observatory (NASA Goddard Space Flight Center).
- **Terms:** NASA's [Images and Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) say NASA content "generally [is] not subject to copyright in the United States" and that "NASA should be acknowledged as the source of the material". The imagery is used under them, with the credit above, and carries no NASA insignia.

## Where the tiles live

Not in the repository. They are in the staging and production data buckets under `imagery/blue-marble-2004-08-500m/`, such as `https://data.openlaunchtracker.org/imagery/blue-marble-2004-08-500m/<level>/<x>/<y>.avif`, served with `Content-Type: image/avif` and `Cache-Control: public, max-age=31536000, immutable`. `manifest.json` lists every tile's path, size and SHA-256, and the sources' SHA-256, so an upload can be checked against it.

## How the tiles were made

`packages/site/tools/cut_earth_tiles.py` scales each file with a Lanczos filter, padding it with its neighbors' pixels so no seam shows, and cuts 512 px AVIF tiles (`aom`, 4:2:0, one thread per encoder so the bytes never depend on how the work was shared). Nothing else is changed. With the eight files in one folder, from the repository root:

```sh
/path/outside/the/repository/venv/bin/python -I packages/site/tools/cut_earth_tiles.py \
  blue-marble-2004-08-500m /path/to/the/eight/files \
  /path/outside/the/repository/blue-marble-2004-08-500m \
  packages/site/static/imagery/blue-marble-2004-08-500m/manifest.json \
  --quality 65,70,71 --jobs 3
```

The output folder must be outside the repository; the cutter refuses one inside. The virtual environment is `../blue-marble-2004-08/`'s. Another Pillow or libavif version may encode different bytes. Files are `<level>/<x>/<y>`, in the layout of CesiumJS's `GeographicTilingScheme`: `x` counts east from 180° W and `y` south from the north pole.

A different image, cut or size goes in a new folder with its own note, so browsers and caches never mix files of two sets.
