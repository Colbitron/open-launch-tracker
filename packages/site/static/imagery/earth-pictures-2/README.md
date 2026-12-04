# The home page's pictures of Earth, set 2

The pictures in `1200/` are Earth as the site's own 3D view draws it from the home page's camera, one for each place of the Sun overhead: every 15° of longitude and every 2° of latitude from 23° S to 23° N, 576 in all. The home page shows the one nearest where the Sun is overhead now, until "Show the live globe" is pressed ([3d-view.md](../../../../../docs/spec/3d-view.md), "The home page's globe").

- **What they show:** Earth from 3.8 Earth radii over 22° N 80° W, lit by the Sun, with the night imagery on the night side, on a see-through background, 1200 px square. No mission or marker.
- **The imagery** is the site's own levels 0 to 3 of `../blue-marble-2004-08/` and `../black-marble-2016/`, whose notes give the sources, credits and terms. The home page shows "Earth imagery: NASA Earth Observatory" under the picture.
- **Made with** `packages/site/make-earth-pictures.ts`, CesiumJS in Chrome, and encoded as AVIF by sharp at quality 50.
- **Never changed in place.** Browsers keep each picture a year. A new set goes in a new folder, `earth-pictures-3`, and this one is removed.
