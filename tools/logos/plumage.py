"""Rebuild assets/projects/plumage/logo.svg from ~/proj/plumage/assets/logo.png.

The source has three feathers with vertical gradients; the violet one sits on top at ~74%
opacity, so the cyan and orange feathers show through it. This keeps that: whole feathers
(cyan and orange continue under the violet), gradients sampled from the source, the violet at
its measured opacity with an opaque backing only where nothing lies under it, and each
feather's darker creases and light veins as flat shapes in their sampled colours.

usage: python3 tools/logos/plumage.py <workdir>   (needs magick + potrace)
"""
import os, sys, subprocess
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from trace_logo import trace, svg

SRC = os.path.expanduser('~/proj/plumage/assets/logo.png')
OUT = os.path.join(os.path.dirname(__file__), '../../assets/projects/plumage/logo.svg')
work = sys.argv[1]; os.makedirs(work, exist_ok=True); os.chdir(work)
sh = lambda *a: subprocess.run(['magick', *a], check=True, stderr=subprocess.DEVNULL)

def readp(p):
    d = open(p, 'rb').read(); parts = d.split(b'\n', 3); w, h = map(int, parts[1].split()); return w, h, parts[3]
def writep(p, w, h, b): open(p, 'wb').write(f'P5\n{w} {h}\n255\n'.encode() + bytes(b))

sh(SRC, '-background', 'black', '-alpha', 'remove', '-depth', '8', 'rgb.ppm')
sh(SRC, '-background', 'black', '-alpha', 'remove', '-colorspace', 'HSL', '-channel', 'R', '-separate', '+channel', '-depth', '8', 'hue.pgm')
sh(SRC, '-alpha', 'extract', '-depth', '8', 'a.pgm')
W, H, HUE = readp('hue.pgm'); _, _, A = readp('a.pgm')
RGB = open('rgb.ppm', 'rb').read().split(b'\n', 3)[3]

# 1. classify every opaque pixel: feather, violet-over-feather overlap, or quill
CLS = {'cyan': (110, 155), 'vcyan': (156, 175), 'violet': (176, 191), 'vorange': (192, 240), 'orange': (0, 40)}
masks = {k: bytearray(W * H) for k in [*CLS, 'quill']}
for i in range(W * H):
    if A[i] <= 128: continue
    r, g, b = RGB[3 * i:3 * i + 3]
    if (max(r, g, b) + min(r, g, b)) / 2 < 70 and b < 110: masks['quill'][i] = 255; continue
    for k, (lo, hi) in CLS.items():
        if lo <= HUE[i] <= hi: masks[k][i] = 255; break
    else: masks['quill'][i] = 255
for k, m in masks.items(): writep(f'm-{k}.pgm', W, H, m)

def union(out, *ins):
    sh(*ins[:1], *sum([[x, '-compose', 'lighten', '-composite'] for x in ins[1:]], []), out)

# 2. whole feathers: own region + overlap(s) + the stretch of quill running across them
def feather(name, *parts):
    union(f'{name}-raw.png', *[f'm-{p}.pgm' for p in parts])
    sh(f'{name}-raw.png', '-morphology', 'Close', 'Disk:18', 'cl.png')
    sh('m-quill.pgm', 'cl.png', '-compose', 'multiply', '-composite', 'qb.png')
    union(f'{name}.png', f'{name}-raw.png', 'qb.png')
    sh(f'{name}.png', '-morphology', 'Close', 'Disk:3', '-morphology', 'Open', 'Disk:2', f'{name}.png')
feather('cyan', 'cyan', 'vcyan'); feather('orange', 'orange', 'vorange'); feather('violet', 'violet', 'vcyan', 'vorange')
# violet backing: the violet feather where neither other feather lies under it (grown 2px into them)
union('under.png', 'cyan.png', 'orange.png')
sh('under.png', '-morphology', 'Erode', 'Disk:2', 'violet.png', '-compose', 'minus_dst', '-composite', 'backing.png')
sh('m-quill.pgm', '-morphology', 'Open', 'Disk:1', 'quills.png')

# 3. vertical gradients, sampled from each feather's own (non-overlap) pixels
def gradient(gid, region, step=48):
    _, _, M = readp(f'm-{region}.pgm'); rows = {}
    for i in range(W * H):
        if M[i]:
            r = rows.setdefault((i // W) // step, [0, 0, 0, 0]); r[0] += RGB[3 * i]; r[1] += RGB[3 * i + 1]; r[2] += RGB[3 * i + 2]; r[3] += 1
    rows = {k: v for k, v in rows.items() if v[3] > 400}
    ks = sorted(rows); y0, y1 = ks[0] * step + step / 2, ks[-1] * step + step / 2
    stops = ''.join(f'      <stop offset="{((k * step + step / 2) - y0) / (y1 - y0):.3f}" stop-color="#{"".join(f"{int(v[j] / v[3]):02x}" for j in range(3))}"/>\n' for k, v in sorted(rows.items()) for _ in [0])
    return f'    <linearGradient id="{gid}" gradientUnits="userSpaceOnUse" x1="0" y1="{y0:.0f}" x2="0" y2="{y1:.0f}">\n{stops}    </linearGradient>\n'
defs = gradient('pl-cyan', 'cyan') + gradient('pl-violet', 'violet') + gradient('pl-orange', 'orange')

# 4. detail: veins (lighter) and creases (darker) than the local average inside each region.
#    In the source these are see-through light/dark over the feather, so they are rebuilt as white
#    and black at their measured opacity, which picks up the colour underneath like the source.
sh(SRC, '-background', 'black', '-alpha', 'remove', '-colorspace', 'gray', '-depth', '8', 'lum.pgm')
_, _, LUM = readp('lum.pgm')
acc = {'light': [0.0, 0], 'dark': [0.0, 0]}
for region in ['cyan', 'violet', 'orange', 'vcyan', 'vorange']:
    sh(f'm-{region}.pgm', '-morphology', 'Erode', 'Disk:1', 'mk.png')
    sh('lum.pgm', 'mk.png', '-compose', 'multiply', '-composite', '-blur', '0x22', 'num.png')
    sh('mk.png', '-blur', '0x22', 'den.png')
    sh('num.png', 'den.png', '-fx', 'v>0.02 ? u/v : 0', '-depth', '8', f'loc-{region}.pgm')
    _, _, LOC = readp(f'loc-{region}.pgm'); _, _, M = readp(f'm-{region}.pgm')
    light, dark = bytearray(W * H), bytearray(W * H)
    for i in range(W * H):
        if M[i] and LOC[i]:
            if LUM[i] > LOC[i] + 10: light[i] = 255; acc['light'][0] += (LUM[i] - LOC[i]) / (255 - LOC[i]); acc['light'][1] += 1
            elif LUM[i] < LOC[i] - 7: dark[i] = 255; acc['dark'][0] += (LOC[i] - LUM[i]) / LOC[i]; acc['dark'][1] += 1
    writep(f'light-{region}.pgm', W, H, light); writep(f'dark-{region}.pgm', W, H, dark)
for kind in ('light', 'dark'):
    union(f'{kind}.png', *[f'{kind}-{r}.pgm' for r in ['cyan', 'violet', 'orange', 'vcyan', 'vorange']])
    sh(f'{kind}.png', '-morphology', 'Close', 'Disk:5', '-morphology', 'Open', 'Disk:3',
       '-define', f'connected-components:area-threshold={220 if kind == "light" else 600}', '-define', 'connected-components:mean-color=true',
       '-connected-components', '8', '-threshold', '50%', f'{kind}.png')
OP = {'light': round(1.6 * acc['light'][0] / acc['light'][1], 2), 'dark': round(1.25 * acc['dark'][0] / acc['dark'][1], 2)}  # thresholding keeps only the core
print('detail opacity', OP)
# each detail belongs to the top feather where it sits
sh('violet.png', '-negate', 'notviolet.png')
for kind in ('light', 'dark'):
    sh(f'{kind}.png', 'violet.png', '-compose', 'multiply', '-composite', f'{kind}-in-violet.png')
    for f in ('cyan', 'orange'):
        sh(f'{kind}.png', f'{f}.png', '-compose', 'multiply', '-composite', 'notviolet.png', '-compose', 'multiply', '-composite', f'{kind}-in-{f}.png')

def layer(lid, body): return f'  <g id="{lid}">\n{body}  </g>\n'
def fillg(fill, inner, extra=''): return f'   <g fill="{fill}"{extra}>\n{inner}   </g>\n' if inner else ''
def details(f):
    # (the darker creases are soft shading in the source; traced, they turn into scribbles, so they
    #  are left out on purpose: the gradients carry the shading instead)
    return (fillg('#fff', trace(f'light-in-{f}.png', turd=40), f' fill-opacity="{OP["light"]}"'))

ALPHA = 0.74   # measured: 0.733 over cyan, 0.742 over orange
parts = [
    layer('feather-cyan', fillg('url(#pl-cyan)', trace('cyan.png', turd=60)) + details('cyan')),
    layer('feather-orange', fillg('url(#pl-orange)', trace('orange.png', turd=60)) + details('orange')),
    layer('feather-violet', fillg('url(#pl-violet)', trace('backing.png', turd=60))
          + fillg('url(#pl-violet)', trace('violet.png', turd=60), f' fill-opacity="{ALPHA}"')
          + details('violet')),
    f'  <g id="quills" fill="#251e50">\n{trace("quills.png", turd=40)}  </g>\n',
]
open(OUT, 'w').write(svg('Plumage', parts, defs=defs))
print('wrote', os.path.normpath(OUT), os.path.getsize(OUT) // 1024, 'KB')
