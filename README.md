# Made by Moonlight

Brand website. Plain HTML, CSS and JS: no build step, hosted on GitHub Pages.

## Structure

```
index.html        The site: one full-screen page, a scene per section (home, one per project, say hi)
404.html          Shown by GitHub Pages for missing pages
js/owl.js         Animates the logos: per-logo motion scripts, sky effects, heart-wipe transition
assets/brand/     The owl: owl-heart.svg (layered vector) + its motion script + 1024px PNGs
assets/projects/  One folder per project: logo.svg + logo.motion.json
site.webmanifest  App icon / theme colour
.github/workflows/pages.yml   Deploys the site on every push to main

designs/          Design explorations, the motion lab and storyboards (in the repo, not on the site)
tools/            Logo tracing and storyboard scripts (in the repo, not on the site)
```

To add a project: add a scene to `index.html` (copy one of the `.scene.project` sections and
renumber), give it `data-mark="<slug>"`, and add `<slug>` to the `MARKS` list in the page's script.

## The animated owl and project logos

`js/owl.js` animates layered SVG logos in code, so they stay sharp at any size.
Each logo has a written choreography next to it, `<name>.motion.json`. That file holds the logo's
entrance and exit as a list of timed beats (draw, wipe, sweep, grow, ribbon, trail, eyes, shine, burst…;
the full list is at the top of `js/owl.js`). So every logo moves in its own way:

- **Owl** (`assets/brand/owl-heart.svg`): follows the reference video in `designs/references/`.
  The line art draws in pieces, ribbons swirl in and paint the colours, the face fills, the eyes open,
  then a shine and a sparkle burst.
- **Ninox**: the gold line work is drawn (hexagon, head, eyes, body, tail), then the fill comes in and the eyes open.
- **Plumage**: the quills draw up from the base, then the feathers fan out.
- **Grim**: written in by hand, letter by letter, with white ink wisps.

Effects only ever use the logo's own colours. The `colors` list in a motion file must be colours
that appear in the SVG; the test page and the storyboard tool flag anything else.

Layers in a logo SVG (each `<g id>` becomes a part the motion script can address):

- `<g id="silhouette">` (optional): a base shape. The owl's is also the shape of the page-wipe transition.
- `<g id="lineart">` (optional): stroked paths for a draw-on (`data-t` = start ms, `data-d` = duration ms).
- `<g id="dark">` (optional): details on top. Shapes with `class="eye"` open and blink.
- Any other `<g id="…">` is a layer. Classes on inner groups (e.g. `class="head"`) can be addressed too.
- Gradients in `<defs>` are fine. Keep `transform` attributes off the layer groups themselves.

Tools:

- `designs/motion-lab.html` plays any logo's scripts on loop, with a scrubber, slow motion (0.5× / 0.25×) and a colour check.
- `node tools/storyboard.mjs <chrome-binary>` (with the local server running) writes a contact sheet per logo
  and script, a frame every 150 ms, to `designs/storyboards/`.
- `tools/trace_logo.py` traces raster logos into smooth layers: it upscales 4–8× before tracing.
  `tools/logos/plumage.py` rebuilds the Plumage logo from its source PNG, keeping its see-through violet feather and gradients.
- Ninox's line work was fitted once to clean geometry (straight lines, true circles, an evenly rounded
  hexagon). Its SVG is now the source of truth: edit it directly.

`assets/brand/owl-heart-1024.png` (transparent) and `owl-heart-1024-ink.png` (on the brand ink) are
1024×1024 renders of the vector owl, both well under 1 MB, for GitHub avatars and similar.

## Preview locally

```sh
python3 -m http.server 8000
# open http://localhost:8000  (needed: owl.js loads the SVGs with fetch, which does not work from file://)
```

## Deploy

The site is the repo `Made-by-Moonlight/made-by-moonlight.github.io`. Every push to `main` runs
`.github/workflows/pages.yml`, which copies only the files the site serves (`index.html`, `404.html`,
`js/owl.js`, `assets/`, `robots.txt`, `site.webmanifest`, `CNAME`) and publishes them. So `designs/`
and `tools/` stay in the repo but never appear on the website. If you add a new top-level file the
site needs, add it to the copy step in the workflow.

### Custom domain

Add a file named `CNAME` containing just the domain (e.g. `example.com`), set the same domain
in the repo's **Settings → Pages**, and point the domain's DNS at GitHub as described in
[GitHub's docs](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site).
Tick **Enforce HTTPS** once it's verified.

## To do

- [ ] Links still to add: itch.io, a Grim devlog/page, an email address
- [ ] Once the domain is final, make `og:image` in `index.html` an absolute URL (social previews need one)
