"""Trace white-on-black mask PNGs into layered SVG groups with potrace (stdlib only).

Used to turn raster project logos into layered marks for js/owl.js. Typical flow:
  1. Split the logo into one mask per colour region with ImageMagick
     (e.g. `magick logo.png -alpha off +dither -remap palette.png q.png`, then one
     `-fill white -opaque <colour> -fill black +opaque white` per colour).
  2. Build the SVG:
        from trace_logo import trace, group, svg
        parts = [group('silhouette', '#fff', trace('base.png')),
                 group('feather-cyan', '#0cbcd4', trace('cyan.png')),
                 group('dark', '#251e50', trace('quills.png'))]
        open('logo.svg', 'w').write(svg('Name', parts))
Requires `potrace` and `magick` on PATH.
"""
import subprocess, re, tempfile, os

def trace(mask_png, turd=12, alphamax=1.0, opttol=0.2, up=4, blur=2.5, soft=False):
    """Return the inner SVG (a <g> with paths, in source pixel units) for the white areas of mask_png.

    The mask is upscaled `up` times and lightly blurred before tracing, so the curves come out
    smooth and even instead of following the source's pixel steps. `turd` is in source pixels.
    soft=True keeps the mask's grey (anti-aliased) edges until after upscaling, which preserves
    small details such as the counters of small letters."""
    with tempfile.TemporaryDirectory() as d:
        pbm = os.path.join(d, 'm.pbm'); out = os.path.join(d, 'o.svg')
        subprocess.run(['magick', mask_png, '-alpha', 'off', '-colorspace', 'gray', *([] if soft else ['-threshold', '50%']),
                        '-resize', f'{up * 100}%', '-blur', f'0x{blur}', '-threshold', '50%', '-negate', pbm],
                       check=True, stderr=subprocess.DEVNULL)
        subprocess.run(['potrace', pbm, '-s', '-o', out, '-t', str(turd * up * up), '-a', str(alphamax), '-O', str(opttol)], check=True)
        svg = open(out).read()
    g = re.search(r'<g transform="translate\(([-\d.]+),([-\d.]+)\) scale\(([-\d.]+),([-\d.]+)\)"[^>]*>(.*?)</g>', svg, re.S)
    if not g or '<path' not in g.group(5):
        return ''
    tx, ty, sx, sy = (float(v) for v in g.groups()[:4])
    # bake potrace's flip/scale and our upscale into the coordinates: paths come out in source px
    k = 1 / up
    body = ''.join(f'\n    <path d="{bake(d, sx * k, sy * k, tx * k, ty * k)}"/>'
                   for d in re.findall(r'<path d="([^"]+)"', g.group(5)))
    return body[1:] + '\n'

def bake(d, sx, sy, tx, ty):
    """Apply x*sx+tx, y*sy+ty to potrace path data (M/m, L/l, C/c, Z), rounding to 0.1 px."""
    out, cmd, nums = [], None, []
    toks = re.findall(r'[MmLlCcZz]|-?[\d.]+(?:e-?\d+)?', d)
    f = lambda v: f'{v:.1f}'.rstrip('0').rstrip('.') if abs(v) >= .05 else '0'
    def flush():
        if cmd is None: return
        if cmd in 'Zz': out.append('Z'); return
        rel = cmd.islower()
        pts = [(nums[i] * sx + (0 if rel else tx), nums[i + 1] * sy + (0 if rel else ty)) for i in range(0, len(nums), 2)]
        out.append(cmd + ' '.join(f'{f(x)} {f(y)}' for x, y in pts))
    for t in toks:
        if t in 'MmLlCcZz':
            flush(); cmd, nums = t, []
        else:
            nums.append(float(t))
    flush()
    return ''.join(out)

def group(id, fill, inner, extra=''):
    """A layer group. `fill` may be a colour or a url(#gradient) defined in svg(defs=...)."""
    return f'  <g id="{id}" fill="{fill}"{extra}>\n{inner}  </g>\n' if inner else ''

def svg(title, parts, w=1024, h=1024, attrs='', defs=''):
    d = f'  <defs>\n{defs}  </defs>\n' if defs else ''
    return (f'<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}"{attrs}>\n'
            f'  <title>{title}</title>\n' + d + ''.join(parts) + '</svg>\n')
