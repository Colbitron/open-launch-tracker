"""Makes the site's heading typeface: a subset of Archivo, in one WOFF2.

Usage: subset_archivo.py <Archivo[wdth,wght].ttf> <out.woff2>

The source is Archivo's variable font as Google Fonts publishes it,
ofl/archivo/Archivo[wdth,wght].ttf in github.com/google/fonts, under the SIL
Open Font License 1.1; the script checks its SHA-256 and refuses any other
file. It needs fontTools with WOFF2 support (pip install fonttools brotli).

What it keeps, so that the file stays small (about 24 KB):
  - one width, 118 on the font's scale of 62 to 125, the wide cut the
    headings are drawn in;
  - the weights from 600 to 800 only, still variable between them: the
    headings use nothing lighter or heavier;
  - kerning, the standard ligatures and tabular figures, and no other
    OpenType feature;
  - Latin letters: Basic Latin, Latin-1 and Latin Extended-A, with the
    dashes, quotation marks, ellipsis and minus sign the site's messages
    use (src/lib/messages/en.json);
  - the copyright notice and the license's one-line notice and address in
    the font's own name table (name IDs 0, 13 and 14). These are not the
    license's full text, which the site serves beside the font, from
    static/fonts/archivo/OFL.txt, and links from the Credits page.

A heading in a script it does not cover falls back to the interface's
typeface, letter by letter. src/lib/fonts/README.md says which file and
which fontTools made the file in the repository.
"""
import hashlib
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SOURCE_SHA256 = "0e094a7d3c7c4c25cf1310c4b30014f1dae9332220b1c2c88f4fa996f0b05053"

UNICODES = (
    list(range(0x20, 0x7F))  # Basic Latin
    + list(range(0xA0, 0x100))  # Latin-1 Supplement
    + list(range(0x100, 0x180))  # Latin Extended-A
    # En and em dash, quotation marks, ellipsis, minus sign.
    + [0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2026, 0x2212]
)


USAGE = "Usage: subset_archivo.py <Archivo[wdth,wght].ttf> <out.woff2>"


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(USAGE)
    source, out = sys.argv[1:3]
    with open(source, "rb") as file:
        digest = hashlib.sha256(file.read()).hexdigest()
    if digest != SOURCE_SHA256:
        sys.exit(f"{source}: SHA-256 {digest}, not the Archivo this script expects")

    font = TTFont(source)
    # The source's own date, so that a second run makes the same bytes.
    modified = font["head"].modified
    font = instancer.instantiateVariableFont(
        font, {"wdth": 118, "wght": (600, 800)}, updateFontNames=False
    )

    options = subset.Options()
    options.flavor = "woff2"
    # Kerning, the standard ligatures and figures of one width.
    options.layout_features = ["kern", "liga", "tnum"]
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    options.notdef_outline = True
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=UNICODES)
    subsetter.subset(font)
    font["head"].modified = modified
    font.recalcTimestamp = False
    font.flavor = "woff2"
    font.save(out, reorderTables=False)


if __name__ == "__main__":
    main()
