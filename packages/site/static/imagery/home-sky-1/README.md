# The home page's sky, set 1

`1024/px.jpg` is the starry sky behind the home page's first screen, and behind its live globe, whose canvas is see-through (`docs/spec/3d-view.md`, "The home page's globe"). It is a lighter copy of one face of the sky the 3D view draws on mission pages, which keep CesiumJS's own sky box unchanged: the maintainer's decision of 2026-12-01, "Keep today's sky on the missions and the lighter sky on the home page."

- **Source:** CesiumJS 1.147.0's own sky box face `Build/Cesium/Assets/Textures/SkyBox/tycho2t3_80_px.jpg` in the `cesium` package, 1024 pixels square, 123 KB. CesiumJS's `LICENSE.md` lists its sky box as "Sky box images from NASA", from <http://maps.jpl.nasa.gov/stars.html> and <http://svs.gsfc.nasa.gov/vis/a000000/a003500/a003572/>, under NASA's media guidelines, which say NASA content is generally not subject to copyright in the United States and ask that NASA be acknowledged as the source.
- **What was changed:** the face's darkest sixteenth was cleared to black, the faint haze of unresolved stars that makes it heavy, and the rest stretched to the full range (`v' = (v − 16) × 255 / 239`), then it was encoded as JPEG at quality 80 with mozjpeg: 17 KB. The stars a visitor can pick out stay; the haze between them goes. Under the page's gradient, which dims the sky to four-fifths where the words are, the two look much alike.
- **Made** on 2026-12-01 with sharp 0.34.5, from `packages/site/`:

  ```sh
  node --input-type=module -e '
  import sharp from "sharp";
  await sharp("node_modules/cesium/Build/Cesium/Assets/Textures/SkyBox/tycho2t3_80_px.jpg")
    .linear(255 / 239, (-16 * 255) / 239)
    .jpeg({ quality: 80, mozjpeg: true })
    .toFile("static/imagery/home-sky-1/1024/px.jpg");
  '
  ```

- **Only the home page asks for it,** at its own address, so a visit to a mission page after the home page gets CesiumJS's sky as before, from CesiumJS's own files; the home page's live globe is a viewer of its own, made and let go on the home page, and draws no sky box.
- **Never changed in place.** Browsers keep each picture a year (the site's README, "What the imagery is sent with"). A different sky goes in a new folder, `home-sky-2`.
