# Moon imagery: CGI Moon Kit, 2025 color map, 256 pixels wide

`lroc-color-256.jpg` is the 4K map in [`../moon-svs-4720/`](../moon-svs-4720/README.md) made 256 × 128 pixels, for the Moon on every mission that does not offer it as a view center. Seen from Earth's side of its orbit the Moon is a disc some 7 to 15 CSS pixels across, which this map covers with room to spare, so those missions never fetch the 4K map.

- **Source, credit and terms:** those of the 4K map, which this is cut from: NASA's Scientific Visualization Studio, <https://svs.gsfc.nasa.gov/4720/>. While the Moon is drawn, the globe carries "Moon imagery: NASA's Scientific Visualization Studio".
- **Made from:** `../moon-svs-4720/lroc-color-4k.jpg`, SHA-256 `490715f4c16f2f1d8952f0dd22a51d83dcb50bf191efdde73117a34e0dca202c`, with sharp 0.34.5, the site's own image tool:

```sh
# from packages/site
node -e '
require("sharp")("static/imagery/moon-svs-4720/lroc-color-4k.jpg")
  .resize(256, 128, { kernel: "lanczos3" })
  .jpeg({ quality: 86, chromaSubsampling: "4:2:0", progressive: false })
  .toFile("static/imagery/moon-svs-4720-256/lroc-color-256.jpg")'
```

The map is equirectangular, longitude 0 at the center, north at the top, as the 4K map is. A different image, cut or size goes in a new folder with its own note.
