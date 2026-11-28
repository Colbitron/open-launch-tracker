"""Cuts an equirectangular whole-Earth image into a tile pyramid.

Usage: cut_tiles.py <source.jpg> <out-dir> <max-level> <quality>

Tiles are 512 px square in the layout CesiumJS's GeographicTilingScheme
expects: level z has 2^(z+1) columns and 2^z rows, x counts east from 180° W
and y counts south from the north pole. Files are <out>/<z>/<x>/<y>.jpg.

The finest level is cut from the source scaled with a Lanczos filter, and
each coarser level from the level above it, halved the same way. Needs
Pillow; static/imagery/blue-marble-2004-08/README.md says which version and
which arguments made the tiles in that folder.
"""
import os
import sys

from PIL import Image

TILE = 512
source, out, max_level, quality = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])

# The source is far larger than Pillow's guard against decompression bombs.
Image.MAX_IMAGE_PIXELS = None
image = Image.open(source).convert("RGB")
assert image.width == 2 * image.height, image.size

total = 0
for level in range(max_level, -1, -1):
    columns, rows = 2 ** (level + 1), 2**level
    image = image.resize((columns * TILE, rows * TILE), Image.LANCZOS)
    for x in range(columns):
        os.makedirs(os.path.join(out, str(level), str(x)), exist_ok=True)
        for y in range(rows):
            tile = image.crop((x * TILE, y * TILE, (x + 1) * TILE, (y + 1) * TILE))
            path = os.path.join(out, str(level), str(x), f"{y}.jpg")
            tile.save(path, "JPEG", quality=quality, optimize=True, progressive=True, subsampling="4:2:0")
            total += os.path.getsize(path)
    print(f"level {level}: {columns}x{rows} tiles, running total {total / 1e6:.2f} MB")
