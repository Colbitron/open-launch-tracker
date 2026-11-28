# Moon imagery: CGI Moon Kit, 2025 color map

`lroc-color-4k.jpg` is the 2025 color map of NASA's Scientific Visualization Studio "CGI Moon Kit", made into an 8-bit JPEG for the 3D view's Moon.

- **Source:** <https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_16bit_srgb_4k.tif>, the 4096 × 2048 16-bit sRGB TIFF linked from <https://svs.gsfc.nasa.gov/4720/>. The page says the color maps were adapted from the Lunar Reconnaissance Orbiter camera team's "Hapke Normalized WAC Mosaic", which covers 70° N to 70° S. Beyond those latitudes the map is filled with a coarser, monochrome albedo map from LRO's laser altimeter.
- **Fetched:** 2026-11-18. The file was 61,891,324 bytes, with SHA-256 `9731fa8af425b6c2f88f277ecca82bf8c603f3743894f64ed7b25c5bfefa22ff`. NASA's 2048 × 1024 JPEG of the same map, <https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_2k.jpg>, was fetched the same day for comparison (457,942 bytes, SHA-256 `f7130a1822681fa7512d7dcfd40db8c10b9ba4f06777910348698260ed7a2170`). It was not kept: on a disc 1200 pixels across, and closer in, it is visibly softer; on a disc of about 650 pixels or less the two show the same detail.
- **Made file:** `lroc-color-4k.jpg`, 4096 × 2048, 1,486,204 bytes, SHA-256 `490715f4c16f2f1d8952f0dd22a51d83dcb50bf191efdde73117a34e0dca202c`.
- **Credit:** the page asks: "Please give credit for this item to: NASA's Scientific Visualization Studio". It lists Ernie Wright (STC) as visualizer and Noah Petro (NASA/GSFC) as scientist. Where it is shown, as `docs/spec/site.md` records it ("Credits"): while the Moon is drawn, the globe carries a short line beside the Earth's, "Moon imagery: NASA's Scientific Visualization Studio"; the credits page gives the full credit with both names.
- **Not for science:** the page says of the color maps, "These image [sic] is optimized for aesthetics, not science. Scientific applications should use the source data", pointing to the camera team's mosaic. It also says exposure and white balance were adjusted "to more closely match human vision".
- **Terms:** NASA's Images and Media Usage Guidelines, <https://www.nasa.gov/nasa-brand-center/images-and-media/>, say that NASA content, images among it, "generally are not subject to copyright in the United States", and that "NASA should be acknowledged as the source of the material". The map is used under those guidelines, with the credit above. The image carries no NASA insignia.
- **Checked:** the page's wording quoted here, in the copy of it saved by the project's research on 2026-11-16 (the page was last updated 2026-01-09); the guidelines' wording, as the Earth imagery's notes beside this folder quote it, on 2026-11-14.

## How the file was made

Download the source above and check its SHA-256 before use. The TIFF was converted to 8 bits with macOS's `sips` (sips-316, macOS 26.6.2), written as an uncompressed BMP so that no step in between is lossy, and then saved as a progressive JPEG with Pillow, with the same settings as the Earth tiles: quality 86, 4:2:0 chroma subsampling, optimized Huffman tables. Nothing else was changed: no scaling, color, brightness or contrast. The JPEG carries no color profile; browsers read it as sRGB, which the TIFF is.

```sh
# in a working folder outside the repository; sips is macOS only
sips -s format bmp lroc_color_16bit_srgb_4k.tif --out lroc-color-4k.bmp
# the BMP: 25,165,878 bytes, SHA-256 e53dd64bc16b42a13e1d961d47438d481fb9e2ede22fac654248914c58842f36
/path/outside/the/repository/venv/bin/python -I -c "
from PIL import Image
Image.open('lroc-color-4k.bmp').convert('RGB').save('lroc-color-4k.jpg', 'JPEG',
    quality=86, optimize=True, progressive=True, subsampling='4:2:0')"
```

The virtual environment is the Earth imagery's, with Pillow 11.3.0 on Python 3.9.6, made with `python3 -m venv` and `pip install Pillow==11.3.0` (see `../blue-marble-2004-08/README.md`). On 2026-11-18 a second run made a file identical, byte for byte, to the one committed here. Another `sips` or Pillow version may give slightly different bytes.

## Layout

The map is equirectangular: longitude 0 at the center, east to the right, 180° at both edges, north at the top; the page says "The map is centered on 0° longitude". One pixel is about 2.7 km at the equator. This is the layout CesiumJS 1.147 expects of a Moon texture. Its `EllipsoidPrimitive` takes `s` from the longitude, 0.5 at longitude 0, and `t` from the latitude, 1 at the north pole (`czm_ellipsoidTextureCoordinates`), and loads an image with its first row at `t` = 1. Its own `Scene/Moon.js` draws its bundled `moonSmall.jpg` that way, in the Moon's IAU axes, and that file has the same layout as this one. Do not copy its sampling, though: CesiumJS's `Material` samples an image with `LINEAR` minification and builds no mipmaps, which suits the 256 × 128 `moonSmall.jpg` but not this map. Drawn on a disc under about 1300 pixels across, this map is minified, and its small bright craters turn to grain that sparkles as the view moves (a simulation of plain bilinear lookup, not the real renderer, found it noisier than the 2K map on discs of 160 to 640 pixels). The piece that draws the Moon must filter it: the sides are powers of two, so mipmaps can be built, and `Material` accepts a ready `Texture`. Check the 180° meridian afterwards, where `czm_ellipsoidTextureCoordinates` jumps from 1 to 0 and mipmapping may show a seam (not tested).

## Intended use

The 3D view draws the Moon with it as one textured sphere at the Horizons Moon position, with CesiumJS's built-in Moon hidden (`src/lib/3d-view/moon-layer.ts`; `docs/spec/3d-view.md`, "View centers"). It is fetched only for a mission that offers the Moon as a view center, as the mission is drawn, and given to the material as a mipmapped texture of the site's own; on a WebGL whose largest texture is under 4,096 pixels it is drawn from a copy half the size. The 180° meridian shows no seam (checked on 2026-11-18). The file ships with the site's static files either way.

A different map, or another size, goes in a new folder beside this one with its own note, so that browsers never mix cached files of two sets.
