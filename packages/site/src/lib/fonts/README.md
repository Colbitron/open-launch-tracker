# The heading typeface

`archivo-headings.woff2` is the only font the site downloads. Headings (`h1`, `h2`) and the site's name are set in it; everything else is in the viewer's own interface typeface. `src/app.css` declares it, and the root layout preloads it.

- **What it is:** Archivo, version 2.001, by the Archivo Project Authors (Omnibus-Type), under the SIL Open Font License 1.1. The license's full text is `static/fonts/archivo/OFL.txt`, which the site serves at `/fonts/archivo/OFL.txt` and the Credits page links to, since the license asks that every copy given out, a font served to a browser included, come with it. The font's own name table holds only the copyright notice and the license's one-line notice and address. Archivo has no Reserved Font Name.
- **Where it came from:** `ofl/archivo/Archivo[wdth,wght].ttf` in [google/fonts](https://github.com/google/fonts), at commit `6c70c829f09ea345d3590406693220ea35c6553f`, SHA-256 `0e094a7d3c7c4c25cf1310c4b30014f1dae9332220b1c2c88f4fa996f0b05053`. The served `OFL.txt` is that commit's `ofl/archivo/OFL.txt`, unchanged. Nothing is fetched from Google when the site runs.
- **How it was made:** `packages/site/tools/subset_archivo.py`, with fontTools 4.60.2 and brotli 1.2.1. It keeps one width (118), the weights 600 to 800 (still variable between them), Latin letters (Basic Latin, Latin-1, Latin Extended-A) with the dashes, quotation marks, ellipsis and minus sign the messages use, and kerning, ligatures and tabular figures. The result is 24,432 bytes, SHA-256 `d1116a9f391d8556922bc2a8bc25f8888107cd19281a6f6e96e6f1632b2aaa9f`; a second run makes the same bytes.

  ```sh
  python3 -m pip install fonttools==4.60.2 brotli==1.2.1
  python3 packages/site/tools/subset_archivo.py 'Archivo[wdth,wght].ttf' packages/site/src/lib/fonts/archivo-headings.woff2
  ```

- **What it covers:** every character in `src/lib/messages/en.json` and in the names of the missions in `data/`, as of 2026-11-30. A heading in a script it does not cover falls back to the interface's typeface, letter by letter. Adding a language in another script means making the file again with that script, or leaving its headings in the interface's typeface.
- **While it loads** (`font-display: swap`), headings are drawn in Arial Bold scaled to Archivo's width and line, one face for each heading weight ("Archivo fallback" in `app.css`), so that they take about the same room before it arrives as after. Measured on 2026-11-30 in Chrome on macOS: heights match, widths are within about 2.5%, and most headings keep their line count; one near a line's end may wrap differently, such as the FAQ's "Why do the models carry no logos or markings?" at 1440 wide, two lines in the fallback and one in Archivo. Where Arial is not installed, as on Android, the fallback is the interface's own typeface, unscaled.
- It is credited on the Credits page, under "Software".
