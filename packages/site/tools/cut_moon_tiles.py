"""Cuts NASA's full-size color map of the Moon into the 3D view's tile pyramid.

Usage: cut_moon_tiles.py <source.tif> <out-dir> <manifest.json>
                         --quality Q0,Q1,Q2 [--polar-finest LEVEL] [--jobs N]

The source is the CGI Moon Kit's lroc_color_16bit_srgb.tif, 27360 x 13680,
equirectangular. Three levels, each 570 px tiles:

  level 0: 6840 x 3420, 12 x 6 tiles, 30 degrees a tile
  level 1: 13680 x 6840, 24 x 12 tiles, 15 degrees a tile
  level 2: 27360 x 13680, 48 x 24 tiles, 7.5 degrees a tile

Level 2 is the source's own pixels, untouched; each coarser level is the one
above it halved with a Lanczos filter. Each file holds its tile and one pixel
of its neighbors all round (572 x 572): wrapped across 180 degrees, and at the
poles the edge row repeated. Files are <out>/<level>/<x>/<y>.avif, x east from
180 W, y south from the north pole. Each level has its own AVIF quality, given
level 0 first.

Tile rows wholly beyond 70 degrees N or S, where the map is a coarser
fill, are made only at levels up to --polar-finest; finer ones are not made.

The manifest lists the settings, the source's SHA-256 and every file's path,
size and SHA-256. A second run with the same source and Pillow (and libavif) makes
the same files and the same manifest, byte for byte.
static/imagery/moon-svs-4720-tiles/README.md says which source, which Pillow
and which arguments made the set it describes.
"""
import argparse
import hashlib
import io
import json
import os
import re
import sys
from concurrent.futures import ProcessPoolExecutor

import PIL
from PIL import Image

TILE = 570
BORDER = 1
FIRST_COLUMNS = 12
LEVELS = 3
POLAR_LATITUDE = 70
SOURCE_SIZE = (FIRST_COLUMNS * 2 ** (LEVELS - 1) * TILE, FIRST_COLUMNS * 2 ** (LEVELS - 2) * TILE)
# AVIF settings other than the quality. One thread an encoder, so that a tile's
# bytes never depend on how the work was shared out.
AVIF = {"codec": "aom", "speed": 4, "subsampling": "4:2:0", "range": "full", "max_threads": 1}


def encode(job):
    size, data, quality = job
    picture = Image.frombytes("RGB", size, data)
    out = io.BytesIO()
    picture.save(out, "AVIF", quality=quality, **AVIF)
    return out.getvalue()


def wholly_polar(level, y):
    """Whether tile row y of a level lies wholly beyond 70 degrees N or S."""
    span = 180 / (FIRST_COLUMNS // 2 * 2**level)
    north_edge, south_edge = 90 - y * span, 90 - (y + 1) * span
    return south_edge >= POLAR_LATITUDE or north_edge <= -POLAR_LATITUDE


def padded(image):
    """The image with one pixel more all round: wrapped east-west, the edge rows repeated."""
    width, height = image.size
    out = Image.new("RGB", (width + 2 * BORDER, height + 2 * BORDER))
    out.paste(image, (BORDER, BORDER))
    out.paste(image.crop((width - BORDER, 0, width, height)), (0, BORDER))
    out.paste(image.crop((0, 0, BORDER, height)), (width + BORDER, BORDER))
    out.paste(out.crop((0, BORDER, width + 2 * BORDER, 2 * BORDER)), (0, 0))
    out.paste(out.crop((0, height, width + 2 * BORDER, height + BORDER)), (0, height + BORDER))
    return out


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


# The SHA-256 of the full-size TIFF this pyramid was cut from (static/imagery/
# moon-svs-4720-tiles/README.md). The cutter refuses any other source.
EXPECTED_SOURCE_SHA256 = "4be1ed002f72c2a96ab245af64cf8a84c560d5498a2a7e7e3b568d38e2833752"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source")
    parser.add_argument("out")
    parser.add_argument("manifest")
    parser.add_argument("--quality", type=lambda text: [int(q) for q in text.split(",")], required=True)
    parser.add_argument("--polar-finest", type=int, default=LEVELS - 1)
    parser.add_argument("--jobs", type=int, default=4)
    args = parser.parse_args()
    assert len(args.quality) == LEVELS, args.quality

    out_dir = os.path.realpath(args.out)
    repository = os.path.realpath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
    if (out_dir + os.sep).startswith(repository + os.sep):
        sys.exit(f"refusing to cut tiles inside the repository: {out_dir}")
    source_sha256 = sha256_of(args.source)
    if source_sha256 != EXPECTED_SOURCE_SHA256:
        sys.exit(f"the source's SHA-256 is {source_sha256}, not {EXPECTED_SOURCE_SHA256}")
    # The source is far larger than Pillow's guard against decompression bombs.
    Image.MAX_IMAGE_PIXELS = None
    image = Image.open(args.source)
    assert image.size == SOURCE_SIZE, image.size
    # Pillow reads the 16-bit samples as 8-bit RGB, keeping each sample's high byte.
    image = image.convert("RGB")

    levels = []
    tiles = {}
    with ProcessPoolExecutor(args.jobs) as pool:
        for level in range(LEVELS - 1, -1, -1):
            columns = FIRST_COLUMNS * 2**level
            rows = columns // 2
            if image.width != columns * TILE:
                image = image.resize((columns * TILE, rows * TILE), Image.LANCZOS)
            whole = padded(image)
            cells = [
                (x, y)
                for x in range(columns)
                for y in range(rows)
                if level <= args.polar_finest or not wholly_polar(level, y)
            ]
            side = TILE + 2 * BORDER
            jobs = (
                ((side, side), whole.crop((x * TILE, y * TILE, x * TILE + side, y * TILE + side)).tobytes(), args.quality[level])
                for x, y in cells
            )
            total = 0
            for (x, y), data in zip(cells, pool.map(encode, jobs, chunksize=4)):
                path = f"{level}/{x}/{y}.avif"
                os.makedirs(os.path.join(args.out, str(level), str(x)), exist_ok=True)
                with open(os.path.join(args.out, path), "wb") as f:
                    f.write(data)
                tiles[path] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                total += len(data)
            polar_rows = [y for y in range(rows) if level > args.polar_finest and wholly_polar(level, y)]
            levels.append(
                {
                    "level": level,
                    "width": columns * TILE,
                    "height": rows * TILE,
                    "columns": columns,
                    "rows": rows,
                    "quality": args.quality[level],
                    "rowsNotMade": polar_rows,
                    "tiles": len(cells),
                    "bytes": total,
                }
            )
            print(f"level {level}: {len(cells)} tiles, {total} bytes", flush=True)
            del whole

    manifest = {
        "source": {
            "file": os.path.basename(args.source),
            "width": SOURCE_SIZE[0],
            "height": SOURCE_SIZE[1],
            "sha256": source_sha256,
        },
        "cut": {
            "tile": TILE,
            "border": BORDER,
            "fileSide": TILE + 2 * BORDER,
            "format": "avif",
            "codec": AVIF["codec"],
            "speed": AVIF["speed"],
            "subsampling": AVIF["subsampling"],
            "range": AVIF["range"],
            "resample": "lanczos",
            "polarLatitude": POLAR_LATITUDE,
            "polarFinest": args.polar_finest,
            "pillow": PIL.__version__,
        },
        "levels": sorted(levels, key=lambda entry: entry["level"]),
        "tileCount": len(tiles),
        "totalBytes": sum(tile["bytes"] for tile in tiles.values()),
        "tiles": dict(sorted(tiles.items(), key=lambda item: [int(n) for n in item[0][: -len(".avif")].split("/")])),
    }
    # Indented as Prettier would have it: short lists of numbers on one line.
    text = json.dumps(manifest, indent=2)
    text = re.sub(
        r"\[\n\s+([0-9,\s]+?)\n\s+\]",
        lambda m: "[" + ", ".join(n.strip() for n in m.group(1).split(",")) + "]",
        text,
    )
    with open(args.manifest, "w") as f:
        f.write(text + "\n")
    print(f"{len(tiles)} tiles, {manifest['totalBytes']} bytes")


if __name__ == "__main__":
    main()
