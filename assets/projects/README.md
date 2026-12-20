# Project assets

One folder per project, named with the project's slug: `ninox/`, `plumage/`, `grim/`.

- `logo.svg`: the project's logo as a layered mark, so `js/owl.js` can animate it.
- `logo.motion.json`: how that logo enters and leaves (its own choreography, in its own colours).
  See "The animated owl and project logos" in the main README.
- `screenshot.webp`, …: images for the project page, about 1600px wide, under 300 KB.

The logos here were traced from each project's own raster logo
(ninox: `crates/ninox-gui/assets/icon-1024.png`, plumage: `assets/logo.png`,
grim: `assets/ui/grim_logo_mark.png`): Plumage with `tools/logos/plumage.py`, Grim with
`tools/trace_logo.py` (one layer per letter, traced from the soft alpha). Ninox's line work was
fitted to clean geometry once, so edit its SVG directly. Check a re-traced logo against its source
at 400% before using it: no seams, gaps or wobble.
