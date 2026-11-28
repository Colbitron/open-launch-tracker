"""Cuts NASA's 500 m maps of Earth into levels 4 to 6 of the 3D view's tiles.

Usage: cut_earth_tiles.py <set> <source-dir> <out-dir> <manifest.json>
                          --quality Q4,Q5,Q6 [--jobs N] [--files A1,B1,...]

<set> is the folder name of the set: blue-marble-2004-08-500m (day) or
black-marble-2016-500m (night). Each comes from NASA as eight JPEGs of
21600 x 21600, named A1 to D2: the letters A, B, C, D are 180-90 W, 90 W-0,
0-90 E and 90-180 E, row 1 is 90 N-0 and row 2 is 0-90 S. So file (letter i,
row j) is exactly level 1's tile x = i, y = j - 1. The cutter checks each
file's SHA-256 and refuses any other.

Tiles are 512 px square in the layout of CesiumJS's GeographicTilingScheme,
as packages/site/tools/cut_tiles.py cuts levels 0 to 3: level z is 2^(z+1)
tiles across and 2^z down, x east from 180 W, y south from the north pole.
Files are <out>/<z>/<x>/<y>.avif. Every tile of levels 4, 5 and 6 is made.

Each file is cut on its own. Its level 6 (16384 px for its 90 degrees) is the
file scaled with a Lanczos filter, and each coarser level the one above
halved the same way. So that the file's edges do not show, the file is first
padded with 675 of its neighbors' pixels on each side that has a neighbor
(wrapped across 180 degrees; nothing beyond the poles, where the filter
stops at the map's edge as it would on the whole map). 675 source pixels are
512 at level 6, 256 at level 5 and 128 at level 4: whole pixels at every
level, so a padded file's pixels fall on the whole map's pixels, and far
more than the filter reaches. The border is cropped off after scaling.

Each level has its own AVIF quality, given level 4 first. One thread an
encoder, so that a tile's bytes never depend on how the work was shared out;
--jobs encoders run side by side.

The manifest lists the settings, every source's SHA-256 and every file's
path, size and SHA-256. A second run with the same sources and Pillow (and
libavif) makes the same files and the same manifest, byte for byte.
static/imagery/<set>/README.md says which sources, which Pillow and which
arguments made the set it describes.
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

TILE = 512
LEVELS = (4, 5, 6)
FINEST = LEVELS[-1]
SOURCE_SIDE = 21600
# Level 6 is 16384 px for each file's 90 degrees.
FINEST_SIDE = TILE * 2 ** (FINEST - 1)
# 675 source pixels are 512 at level 6 (21600 / 16384 = 675 / 512).
BORDER = 675
BORDER_FINEST = BORDER * FINEST_SIDE // SOURCE_SIDE
LETTERS = "ABCD"
FILE_NAMES = [f"{letter}{row}" for letter in LETTERS for row in (1, 2)]
# AVIF settings other than the quality. One thread an encoder, so that a tile's
# bytes never depend on how the work was shared out.
AVIF = {"codec": "aom", "speed": 6, "subsampling": "4:2:0", "range": "full", "max_threads": 1}

# Each set's file names and the SHA-256 of each of its eight files, as fetched
# on 2026-11-19 and 2026-11-20 (static/imagery/<set>/README.md). The cutter
# refuses any other file.
SETS = {
    "blue-marble-2004-08-500m": {
        "pattern": "world.topo.bathy.200408.3x21600x21600.{}.jpg",
        "sha256": {
            "A1": "c4a7e680f116928fe7d18fd00ebe99e5e3a5546e01e6b5590cb002f8bcfe5280",
            "A2": "5cb88e3a7ae06c6bf4e02ba7a2b0f1830b866f8c71c77731bf3b7fa6ec3465ec",
            "B1": "e97d841e2868dc2272c62aae396da17fc6b5cfbbd1de851dede201992cc8400c",
            "B2": "a26bbe66210cdf590f94c19ea9932998de375436b9a2a0a0578199863b1ff6f3",
            "C1": "125548df79d482b91fc6e24a381775b293c6fa27180c5f220736a6b1e3599243",
            "C2": "b5b602a0258afe81154c63542aac8e242cddbc4f3175df62cb05e1144925afec",
            "D1": "89bb1fb179220e226aacab885a763b81fee72cca6ab89ecdef87ef32961fe2b0",
            "D2": "2f9d601698e66c37558792950c37ac2141105b52cc4485a258909817935a364e",
        },
    },
    "black-marble-2016-500m": {
        "pattern": "BlackMarble_2016_{}.jpg",
        "sha256": {
            "A1": "f9e9a0fc1c6227bfb174639e5ff70d4f081810b4c72834a1ccdb9687150436f2",
            "A2": "ed5c047b606caca73a829c912c8388db07ecfa6670baf1358fd9e538ef773428",
            "B1": "d0ef6a0b15032d277235d59c336e82c6fbe9693cfa26aaa72fec92962574d11e",
            "B2": "f56f36e2b76993b34dcf83163d8c8a23255251031597337833c9eb2400c5aa9b",
            "C1": "446fcc72755ebc3625f96d39f2bcb247016038b74c90c655a65991e6de71b3b5",
            "C2": "f52cb69c0eadb2efa0868472cca59ac5461df5c4a0ce27846bff1e60cbafbe44",
            "D1": "449fdd6b2f6eec087f56b5a0dcee5ab3213ea0ade75ec746f38cea76f3acd442",
            "D2": "295a0b58aefc581ee3bcc8e513ce4e1a475057ab3de9dc94ccf5c0fe39be9972",
        },
    },
}


def place(name):
    """A file's column (0 to 3) and row (1 or 2)."""
    return LETTERS.index(name[0]), int(name[1])


def name_at(column, row):
    return f"{LETTERS[column % 4]}{row}"


def bounds(name):
    column, row = place(name)
    west, north = -180 + 90 * column, 90 - 90 * (row - 1)
    return {"west": west, "east": west + 90, "north": north, "south": north - 90}


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def source_path(folder, source_dir, name):
    return os.path.join(source_dir, SETS[folder]["pattern"].format(name))


def check_sources(folder, source_dir, names):
    """Each file's SHA-256, after checking it against the expected one."""
    found = {}
    for name in names:
        path = source_path(folder, source_dir, name)
        digest = sha256_of(path)
        expected = SETS[folder]["sha256"][name]
        if digest != expected:
            sys.exit(f"{path}: the SHA-256 is {digest}, not {expected}")
        found[name] = digest
    return found


def read(folder, source_dir, name):
    # A file is far larger than Pillow's guard against decompression bombs.
    Image.MAX_IMAGE_PIXELS = None
    image = Image.open(source_path(folder, source_dir, name)).convert("RGB")
    assert image.size == (SOURCE_SIDE, SOURCE_SIDE), image.size
    return image


def edges(image):
    """The border-wide strips along a file's four sides."""
    side = SOURCE_SIDE
    return {
        "west": image.crop((0, 0, BORDER, side)),
        "east": image.crop((side - BORDER, 0, side, side)),
        "north": image.crop((0, 0, side, BORDER)),
        "south": image.crop((0, side - BORDER, side, side)),
    }


def neighbors(name):
    """The files whose edges pad this one: west, east, and across the equator."""
    column, row = place(name)
    other = 3 - row
    return [name_at(column - 1, row), name_at(column + 1, row), name_at(column - 1, other), name_at(column, other), name_at(column + 1, other)]


def padded(name, image, strips):
    """The file with its neighbors' pixels around it: BORDER wide east and west,
    and toward the equator. Returns the picture and how far down the file starts."""
    column, row = place(name)
    other = 3 - row
    side, b = SOURCE_SIDE, BORDER
    top = b if row == 2 else 0
    out = Image.new("RGB", (side + 2 * b, side + b))
    out.paste(image, (b, top))
    out.paste(strips[name_at(column - 1, row)]["east"], (0, top))
    out.paste(strips[name_at(column + 1, row)]["west"], (b + side, top))
    # Across the equator: the strip along the facing side of the file above or below.
    facing = "north" if row == 1 else "south"
    across_y = side if row == 1 else 0
    out.paste(strips[name_at(column, other)][facing], (b, across_y))
    out.paste(strips[name_at(column - 1, other)][facing].crop((side - b, 0, side, b)), (0, across_y))
    out.paste(strips[name_at(column + 1, other)][facing].crop((0, 0, b, b)), (b + side, across_y))
    return out, top


def file_levels(name, image, strips):
    """Yields (level, picture, left, top) for levels 6, 5 and 4 of one file:
    the padded picture at that level and where the file's own pixels start in it."""
    whole, top = padded(name, image, strips)
    scale = FINEST_SIDE / SOURCE_SIDE
    level_image = whole.resize((round(whole.width * scale), round(whole.height * scale)), Image.LANCZOS)
    del whole
    left, top = BORDER_FINEST, top * FINEST_SIDE // SOURCE_SIDE
    for level in range(FINEST, LEVELS[0] - 1, -1):
        if level != FINEST:
            level_image = level_image.resize((level_image.width // 2, level_image.height // 2), Image.LANCZOS)
            left, top = left // 2, top // 2
        yield level, level_image, left, top


def file_tiles(name, level_image, level, left, top):
    """Yields (x, y, tile) for every tile of one file at one level, x and y on the whole map."""
    column, row = place(name)
    across = 2 ** (level - 1)
    for tx in range(across):
        for ty in range(across):
            box = (left + tx * TILE, top + ty * TILE, left + (tx + 1) * TILE, top + (ty + 1) * TILE)
            yield column * across + tx, (row - 1) * across + ty, level_image.crop(box)


def encode(job):
    data, quality = job
    picture = Image.frombytes("RGB", (TILE, TILE), data)
    out = io.BytesIO()
    picture.save(out, "AVIF", quality=quality, **AVIF)
    return out.getvalue()


def tile_order(path):
    return [int(n) for n in path[: -len(".avif")].split("/")]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("set", choices=sorted(SETS))
    parser.add_argument("source_dir")
    parser.add_argument("out")
    parser.add_argument("manifest")
    parser.add_argument("--quality", type=lambda text: [int(q) for q in text.split(",")], required=True)
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--files", type=lambda text: text.split(","), default=FILE_NAMES)
    args = parser.parse_args()
    assert len(args.quality) == len(LEVELS), args.quality
    quality = dict(zip(LEVELS, args.quality))
    assert all(name in FILE_NAMES for name in args.files), args.files
    names = [name for name in FILE_NAMES if name in args.files]

    out_dir = os.path.realpath(args.out)
    repository = os.path.realpath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
    if (out_dir + os.sep).startswith(repository + os.sep):
        sys.exit(f"refusing to cut tiles inside the repository: {out_dir}")

    needed = sorted({name for name in names} | {n for name in names for n in neighbors(name)}, key=FILE_NAMES.index)
    sources = check_sources(args.set, args.source_dir, needed)
    strips = {}
    for name in needed:
        strips[name] = edges(read(args.set, args.source_dir, name))
        print(f"{name}: edges read", flush=True)

    tiles = {}
    with ProcessPoolExecutor(args.jobs) as pool:
        for name in names:
            image = read(args.set, args.source_dir, name)
            for level, level_image, left, top in file_levels(name, image, strips):
                cells = list(file_tiles(name, level_image, level, left, top))
                jobs = ((tile.tobytes(), quality[level]) for _, _, tile in cells)
                for (x, y, _), data in zip(cells, pool.map(encode, jobs, chunksize=4)):
                    path = f"{level}/{x}/{y}.avif"
                    os.makedirs(os.path.join(args.out, str(level), str(x)), exist_ok=True)
                    with open(os.path.join(args.out, path), "wb") as f:
                        f.write(data)
                    tiles[path] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                del cells
                print(f"{name}: level {level} cut", flush=True)
            del image, level_image

    levels = []
    for level in LEVELS:
        mine = [tile for path, tile in tiles.items() if path.startswith(f"{level}/")]
        levels.append(
            {
                "level": level,
                "width": TILE * 2 ** (level + 1),
                "height": TILE * 2**level,
                "columns": 2 ** (level + 1),
                "rows": 2**level,
                "quality": quality[level],
                "tiles": len(mine),
                "bytes": sum(tile["bytes"] for tile in mine),
            }
        )
        print(f"level {level}: {levels[-1]['tiles']} tiles, {levels[-1]['bytes']} bytes")
    manifest = {
        "sources": [
            {
                "file": os.path.basename(source_path(args.set, args.source_dir, name)),
                "width": SOURCE_SIDE,
                "height": SOURCE_SIDE,
                **bounds(name),
                "sha256": sources[name],
            }
            for name in names
        ],
        "cut": {
            "tile": TILE,
            "border": BORDER,
            "format": "avif",
            "codec": AVIF["codec"],
            "speed": AVIF["speed"],
            "subsampling": AVIF["subsampling"],
            "range": AVIF["range"],
            "resample": "lanczos",
            "pillow": PIL.__version__,
        },
        "levels": levels,
        "tileCount": len(tiles),
        "totalBytes": sum(tile["bytes"] for tile in tiles.values()),
        "tiles": dict(sorted(tiles.items(), key=lambda item: tile_order(item[0]))),
    }
    # Indented as Prettier would have it: short lists of numbers on one line.
    text = json.dumps(manifest, indent=2)
    text = re.sub(
        r"\[\n\s+([0-9,\s-]+?)\n\s+\]",
        lambda m: "[" + ", ".join(n.strip() for n in m.group(1).split(",")) + "]",
        text,
    )
    with open(args.manifest, "w") as f:
        f.write(text + "\n")
    print(f"{len(tiles)} tiles, {manifest['totalBytes']} bytes")


if __name__ == "__main__":
    main()
