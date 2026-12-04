# Moon imagery: CGI Moon Kit, 2025 color map, in tiles

NASA's full-size color map of the Moon, 0.4 km a pixel, cut into three levels of AVIF tiles for close views, under `../moon-svs-4720/lroc-color-4k.jpg`. The site does not load them yet.

- **Source:** <https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_16bit_srgb.tif>, the full-size 16-bit sRGB TIFF from the same page as `../moon-svs-4720/`. SHA-256 `4be1ed002f72c2a96ab245af64cf8a84c560d5498a2a7e7e3b568d38e2833752`.
- **Credit, terms, not for science:** as `../moon-svs-4720/README.md` gives them: same kit, same page.

## Where the tiles live

Not in the repository. They are in the staging and production data buckets under `imagery/moon-svs-4720-tiles/`, such as `https://data.openlaunchtracker.org/imagery/moon-svs-4720-tiles/<level>/<x>/<y>.avif`, served with `Content-Type: image/avif` and `Cache-Control: public, max-age=31536000, immutable`. `manifest.json` lists every tile's path, size and SHA-256, and the sources' SHA-256, so an upload can be checked against it.

## How the tiles were made

Level 2 is NASA's own pixels, untouched; each coarser level is halved with a Lanczos filter. Each file is a 570 px tile with one pixel of its neighbors all round, so enlarged tiles blend at their edges. Rows beyond 70° stop at level 0 (`rowsNotMade` in the manifest). From the repository root:

```sh
/path/outside/the/repository/venv/bin/python -I packages/site/tools/cut_moon_tiles.py \
  lroc_color_16bit_srgb.tif /path/outside/the/repository/moon-svs-4720-tiles \
  packages/site/static/imagery/moon-svs-4720-tiles/manifest.json \
  --quality 71,74,81 --polar-finest 0 --jobs 8
```

The virtual environment is `../blue-marble-2004-08/`'s. Git ignores any tile folder put here. A different image, cut or size goes in a new folder with its own note, so browsers and caches never mix files of two sets.
