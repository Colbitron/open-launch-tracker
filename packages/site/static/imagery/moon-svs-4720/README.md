# Moon imagery: CGI Moon Kit, 2025 color map

`lroc-color-4k.jpg` is the 2025 color map of NASA's Scientific Visualization Studio "CGI Moon Kit", made into an 8-bit JPEG for the 3D view's Moon. The color maps are adapted from the Lunar Reconnaissance Orbiter camera team's mosaic, which covers 70° N to 70° S, filled beyond with a coarser monochrome albedo map.

- **Source:** <https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_16bit_srgb_4k.tif>, the 4096 × 2048 16-bit sRGB TIFF linked from <https://svs.gsfc.nasa.gov/4720/>. SHA-256 `9731fa8af425b6c2f88f277ecca82bf8c603f3743894f64ed7b25c5bfefa22ff`.
- **Credit:** the page asks: "Please give credit for this item to: NASA's Scientific Visualization Studio" (visualizer Ernie Wright, STC; scientist Noah Petro, NASA/GSFC). While the Moon is drawn, the globe carries "Moon imagery: NASA's Scientific Visualization Studio"; the credits page gives both names.
- **Not for science:** the page says the color maps are "optimized for aesthetics, not science".
- **Terms:** NASA's [Images and Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) say NASA content "generally [is] not subject to copyright in the United States" and that "NASA should be acknowledged as the source of the material". The imagery is used under them, with the credit above, and carries no NASA insignia.

## How the file was made

Converted to 8 bits with macOS's `sips`, through an uncompressed BMP so no step in between is lossy, then saved as a progressive JPEG with Pillow at the Earth tiles' settings. Nothing else is changed; the JPEG carries no color profile and is read as sRGB, which the TIFF is.

```sh
# in a working folder outside the repository; sips is macOS only
sips -s format bmp lroc_color_16bit_srgb_4k.tif --out lroc-color-4k.bmp
/path/outside/the/repository/venv/bin/python -I -c "
from PIL import Image
Image.open('lroc-color-4k.bmp').convert('RGB').save('lroc-color-4k.jpg', 'JPEG',
    quality=86, optimize=True, progressive=True, subsampling='4:2:0')"
```

The map is equirectangular, longitude 0 at the center, north at the top, as CesiumJS expects of a Moon texture. The 3D view draws it as a mipmapped texture on one sphere at the Moon's Horizons position (`src/lib/3d-view/moon-layer.ts`), fetched only for a mission that offers the Moon as a view center; every other mission draws the Moon with the 256-pixel copy in `../moon-svs-4720-256/`.

A different image, cut or size goes in a new folder with its own note, so browsers and caches never mix files of two sets.
