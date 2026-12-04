# Earth imagery at night: Black Marble 2016

NASA's "Black Marble" color map of Earth at night for 2016, a composite of cloud-free nights seen by Suomi NPP's VIIRS, cut into levels 0 to 3 of the 3D view's night-side tiles, the same levels as `../blue-marble-2004-08/`. The 3D view brightens the layer as it draws it (`src/lib/3d-view/day-night.ts`); the files are unchanged.

- **Source:** <https://assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144898/BlackMarble_2016_3km.jpg>, the 3 km map linked from <https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/>. SHA-256 `230aac448ae68c358be433dd518888cccb3a85ccf66f7b44326441c324ad6725`.
- **Credit:** "NASA Earth Observatory images by Joshua Stevens, using Suomi NPP VIIRS data from Miguel Román, NASA GSFC", from [Earth Observatory's article on the maps](https://science.nasa.gov/earth/earth-observatory/night-light-maps-open-up-new-applications-90008/). The globe carries the short line "Earth imagery: NASA Earth Observatory"; the credits page gives the full one.
- **Terms:** NASA's [Images and Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) say NASA content "generally [is] not subject to copyright in the United States" and that "NASA should be acknowledged as the source of the material". The imagery is used under them, with the credit above, and carries no NASA insignia.

## How the tiles were made

Exactly as the day set's, with the same script and settings (`../blue-marble-2004-08/README.md`):

```sh
/path/outside/the/repository/venv/bin/python packages/site/tools/cut_tiles.py \
  BlackMarble_2016_3km.jpg \
  packages/site/static/imagery/black-marble-2016 3 86
```

A different image, cut or size goes in a new folder with its own note, so browsers and caches never mix files of two sets.
