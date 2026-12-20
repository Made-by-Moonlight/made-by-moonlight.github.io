/* ==========================================================================
   Made by Moonlight — layered vector marks, their motion scripts, and the sky
   --------------------------------------------------------------------------
   A "mark" is a layered SVG logo (the owl heart, or a project logo). How it
   animates is written down next to it in <name>.motion.json, as a list of
   beats, so every logo gets its own planned choreography:

     { "colors": ["#hex", …],          effect colours: must be colours of the logo
       "enter":  { "done": ms, "beats": [ … ] },
       "exit":   { "done": ms, "beats": [ … ] },
       "intro":  { … }  (optional, first appearance; defaults to "enter"),
       "idle":   { "shimmer": false }  (optional: no idle shine, e.g. on an opaque tile) }

   A beat is { "at": ms, "do": "<kind>", …options }. Kinds:
     fade   parts, from=0, to=1, dur, ease            opacity
     draw   parts, dur, stagger, erase                stroke draw-on (stroked shapes)
     wipe   parts, angle, dur, stagger, out           straight reveal; angle 0 = left→right,
                                                      90 = top→bottom, -90 = bottom→top
     sweep  parts, center:[x,y], from, to, dur        reveal swept round a point (degrees)
     grow   parts, origin:[x,y]|"center", from:{scale,rotate,x,y}, dur, ease, out
     ribbon from,c1,c2,to ([x,y] in logo units, or "edge:<deg>" off-screen), color, width, dur, len
     trail  points:[[x,y]…] or along:"<part>", color, width, dur, len   a ribbon along a path
     eyes   state:"closed"|"open", dur
     blink  ·  shine strong  ·  burst n, speed  ·  pop  (a small scale bounce)
     lineart, paint, lift   the owl's own beats (line art draw-on, ribbon paint-in, lift-off)
   "parts" is a selector inside the logo: "#id" (a layer) or ".class", comma separated.
   "color" is a hex from "colors" or an index into it.

   Layers in the SVG (ids become data-part, so several logos can share a page):
     #silhouette  optional base shape (the owl heart uses it for the page-wipe)
     #lineart     optional stroked paths (data-t/data-d = start/duration ms)
     #dark        optional details on top; class="eye" shapes open and blink
     any other g[id] is a colour layer. Gradients in <defs> are fine.

   Plain ES module, no dependencies. Uses fetch(), so serve over http.
   ========================================================================== */

const NS = 'http://www.w3.org/2000/svg';
const EASE = {
  out: 'cubic-bezier(.16,1,.3,1)', in: 'cubic-bezier(.7,0,.84,0)', inout: 'cubic-bezier(.65,0,.35,1)',
  back: 'cubic-bezier(.34,1.4,.64,1)', linear: 'linear', ease: 'ease',
};
const ease = (e, d = 'out') => EASE[e || d] || e;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const SHAPES = 'path,rect,circle,ellipse,polygon,polyline,line';
const sources = new Map();
let uid = 0;

function injectStyles() {
  if (document.getElementById('mark-styles')) return;
  const s = document.createElement('style');
  s.id = 'mark-styles';
  s.textContent = `
.mark-wrap{position:absolute;inset:0;visibility:hidden}
.mark-wrap.is-idle{animation:mark-float 6s ease-in-out infinite}
@keyframes mark-float{50%{translate:0 -2%}}
.mark{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.mark-shine{position:absolute;inset:0;pointer-events:none;mix-blend-mode:screen;opacity:0;
  background:linear-gradient(115deg,transparent 38%,var(--shine,#fff) 50%,transparent 62%) 120% 0/300% 100% no-repeat;
  -webkit-mask:var(--src) center/contain no-repeat;mask:var(--src) center/contain no-repeat}
.mark-wipe{position:fixed;z-index:200;pointer-events:none;overflow:visible}
.mark-wipe *{fill:var(--wipe)!important;stroke:none!important}
@media (prefers-reduced-motion:reduce){.mark-wrap.is-idle{animation:none}}`;
  document.head.appendChild(s);
}

/* ---------- colour helpers ---------- */
const hex = (c) => {
  if (!c) return null;
  c = c.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(c)) c = '#' + [...c.slice(1)].map((x) => x + x).join('');
  return /^#[0-9a-f]{6}$/.test(c) ? c : null;
};
const lum = (c) => { const n = parseInt(c.slice(1), 16); return .3 * (n >> 16) + .59 * ((n >> 8) & 255) + .11 * (n & 255); };

/* Seeded random, so the sky draws the same frame for the same time (scrubbing, storyboards). */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/* ==========================================================================
   Sky: ribbons, sparkle streaks and star dust on one canvas. It keeps its own
   clock, which the motion lab can slow down, pause and seek; everything it
   draws is a pure function of that clock.
   ========================================================================== */
export class Sky {
  constructor(canvas, { dust = 90 } = {}) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.items = [];          // ribbons and sparks: { kind, run, … } with absolute start times
    this.used = new Set();    // every colour drawn, for the colour check
    this.rate = 1; this.paused = false;
    this.base = 0; this.anchor = performance.now();
    this.dustCount = dust;
    this.tints = ['#ffffff'];
    this.resize();
    addEventListener('resize', () => this.resize());
    const loop = () => { this.draw(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  /* ---- clock ---- */
  time() { return this.paused ? this.base : this.base + (performance.now() - this.anchor) * this.rate; }
  setRate(r) { this.base = this.time(); this.anchor = performance.now(); this.rate = r; }
  pause() { this.base = this.time(); this.paused = true; }
  play() { this.anchor = performance.now(); this.paused = false; }
  seek(t) { this.base = t; this.anchor = performance.now(); this.draw(); }
  clear(run) { this.items = run == null ? [] : this.items.filter((i) => i.run !== run); }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = this.cv.clientWidth; this.h = this.cv.clientHeight;
    this.cv.width = this.w * dpr; this.cv.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = rng(7);
    this.dust = Array.from({ length: this.dustCount }, () => ({
      x: r() * this.w, y: r() * this.h, r: .4 + r() * 1.1, vx: (r() - .5) * .004, vy: -.0015 - r() * .005,
      tw: r() * 6.3, k: r(),
    }));
  }

  /** Dust takes the current logo's colours. */
  tint(colors) { if (colors?.length) this.tints = colors; }

  draw() {
    const t = this.time();
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    const still = reduced();
    for (const d of this.dust) {
      const x = still ? d.x : (((d.x + d.vx * t) % w) + w) % w;
      const y = still ? d.y : (((d.y + d.vy * t) % h) + h) % h;
      ctx.globalAlpha = .08 + .3 * Math.sin(t / 1100 + d.tw) ** 2;
      ctx.fillStyle = this.tints[Math.floor(d.k * this.tints.length)];
      ctx.beginPath(); ctx.arc(x, y, d.r, 0, 6.3); ctx.fill();
    }
    for (const it of this.items) (it.kind === 'ribbon' ? this.#ribbon(it, t) : this.#spark(it, t));
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** A ribbon along a polyline of screen points: { pts, color, edge, width, start, duration, len, run } */
  addRibbon(r) {
    const g = rng(++uid * 7919);
    this.items.push({ kind: 'ribbon', len: .55, ...r, twist: 2 + g(), phase: g() * 6 });
    this.used.add(r.color); if (r.edge) this.used.add(r.edge);
  }

  /** Streaks flying out from points [x, y, fromX, fromY] (screen px). */
  burst(points, colors, { start, speed = 1, run } = {}) {
    const g = rng(++uid * 104729);
    points.forEach(([x, y, ox, oy], i) => {
      const dx = x - ox, dy = y - oy, d = Math.hypot(dx, dy) || 1;
      const ux = dx / d, uy = dy / d, dist = (40 + g() * 120) * speed;
      const c = colors[i % colors.length];
      this.used.add(c);
      this.items.push({ kind: 'spark', run, x, y, ux, uy, vx: ux * dist, vy: uy * dist, len: 6 + g() * 14,
        wd: .8 + g() * 1.4, c, tw: g() * 6, born: start + g() * 500, life: 900 + g() * 1100 });
    });
  }

  #spark(s, t) {
    const age = (t - s.born) / s.life;
    if (age < 0 || age >= 1) return;
    const { ctx } = this;
    const k = 1 - (1 - age) ** 3;
    const x = s.x + s.vx * k, y = s.y + s.vy * k, len = s.len * (1 - age);
    ctx.globalAlpha = (1 - age) * (.6 + .4 * Math.sin(t / 60 + s.tw));
    ctx.strokeStyle = s.c; ctx.lineWidth = s.wd; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - s.ux * len, y - s.uy * len); ctx.stroke();
  }

  #ribbon(r, t) {
    const p = (t - r.start) / r.duration;
    if (p <= 0 || p >= 1) return;
    const e = p < .5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
    const travel = e * (1 + r.len);
    const head = Math.min(1, travel), tail = Math.max(0, travel - r.len);
    if (head - tail < .002) return;
    const P = (u) => {
      const f = u * (r.pts.length - 1), i = Math.min(r.pts.length - 2, Math.floor(f)), k = f - i;
      const a = r.pts[i], b = r.pts[i + 1];
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    };
    const N = 70, pts = [];
    for (let i = 0; i <= N; i++) {
      const u = tail + (head - tail) * (i / N);
      const a = P(u), b = P(Math.min(1, u + .004)), c = P(Math.max(0, u - .004));
      let nx = -(b[1] - c[1]), ny = b[0] - c[0];
      const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      const wave = Math.sin(u * 9 + t / 260 + r.phase) * r.width * (r.wave ?? .9);
      const twist = Math.cos(u * Math.PI * 2 * r.twist + t / 300 + r.phase);
      const taper = Math.sin(Math.PI * (i / N)) ** .7;
      const hw = r.width * taper * (.12 + .88 * Math.abs(twist)) / 2;
      const cx = a[0] + nx * wave, cy = a[1] + ny * wave;
      pts.push({ lx: cx + nx * hw, ly: cy + ny * hw, rx: cx - nx * hw, ry: cy - ny * hw, sheen: Math.abs(twist) });
    }
    const { ctx } = this;
    ctx.fillStyle = r.color;
    for (let i = 0; i < N; i++) {
      const a = pts[i], b = pts[i + 1];
      ctx.globalAlpha = (r.alpha ?? 1) * (.22 + .55 * a.sheen * a.sheen);
      ctx.beginPath();
      ctx.moveTo(a.lx, a.ly); ctx.lineTo(b.lx, b.ly); ctx.lineTo(b.rx, b.ry); ctx.lineTo(a.rx, a.ry);
      ctx.closePath(); ctx.fill();
    }
    if (r.edge) {   // light catching the silk, in the logo's lightest colour
      ctx.strokeStyle = r.edge; ctx.lineWidth = 1; ctx.globalAlpha = .18 * (r.alpha ?? 1);
      ctx.beginPath(); ctx.moveTo(pts[0].lx, pts[0].ly);
      for (const q of pts) ctx.lineTo(q.lx, q.ly);
      ctx.stroke();
    }
  }
}

/* ==========================================================================
   Run: one played script. Every beat is a Web Animation (or a sky item) created
   up front with its delay, so a run can be slowed, paused and scrubbed.
   ========================================================================== */
class Run {
  constructor(mark, sky) {
    this.id = ++uid; this.mark = mark; this.sky = sky;
    this.t0 = sky ? sky.time() : 0;
    this.anims = []; this.keys = new Set(); this.end = 0;
  }
  /** Animate el; the first animation of an element+property in a run fills backwards too. */
  animate(el, frames, { at = 0, dur = 400, ease: e = 'out', key = 'opacity', iterations = 1 } = {}) {
    const k = el, tag = key + ':' + (el._k ??= ++uid);
    const fill = this.keys.has(tag) ? 'forwards' : 'both';
    this.keys.add(tag);
    const a = k.animate(frames, { delay: at, duration: Math.max(dur, 1), easing: EASE[e] || e, fill, iterations });
    this.anims.push(a);
    this.end = Math.max(this.end, at + dur);
    return a;
  }
  /** A no-op animation spanning the run, whose `finished` is the run's end (it scales and seeks too). */
  seal(done) {
    this.done = done ?? this.end;
    this.timer = this.mark.el.animate([{}, {}], { duration: Math.max(1, this.done), fill: 'none' });
    this.anims.push(this.timer);
    this.finished = this.timer.finished.then(() => true, () => false);
    return this;
  }
  cancel() { this.anims.forEach((a) => a.cancel()); this.sky?.clear(this.id); }
  setRate(r) { this.anims.forEach((a) => { a.playbackRate = r; }); }
  seek(t) {
    this.anims.forEach((a) => { a.pause(); a.currentTime = t; });
    if (this.sky) { this.sky.pause(); this.sky.seek(this.t0 + t); }
  }
  resume() { this.anims.forEach((a) => a.play()); this.sky?.play(); }
}

/* ==========================================================================
   Mark
   ========================================================================== */
export class Mark {
  /** Fetch an SVG (+ its .motion.json) and mount it, hidden, inside `host`, a sized box. */
  static async load(url, host) {
    const get = (u, json) => {
      if (!sources.has(u)) {
        sources.set(u, fetch(u).then((r) => {
          if (!r.ok) { if (json) return null; throw new Error(`${u}: HTTP ${r.status}`); }
          return json ? r.json() : r.text();
        }).catch((e) => { if (json) return null; throw e; }));
      }
      return sources.get(u);
    };
    const motionUrl = url.replace(/\.svg$/, '.motion.json');
    const [text, motion] = await Promise.all([get(url), get(motionUrl, true)]);
    return new Mark(text, host, new URL(url, location.href).href, motion);
  }

  constructor(text, host, url, motion) {
    injectStyles();
    const svg = document.importNode(new DOMParser().parseFromString(text, 'image/svg+xml').documentElement, true);
    svg.querySelectorAll('title,desc').forEach((n) => n.remove());
    svg.removeAttribute('width'); svg.removeAttribute('height');
    svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    svg.classList.add('mark');
    // Several marks share a page: <defs> ids get a unique prefix (and url(#…) follows);
    // layer ids become data-part.
    const pre = `m${++uid}-`;
    svg.querySelectorAll('defs [id]').forEach((n) => { n.id = pre + n.id; });
    svg.querySelectorAll('[fill^="url(#"],[stroke^="url(#"]').forEach((n) => ['fill', 'stroke'].forEach((a) => {
      const v = n.getAttribute(a); if (v?.startsWith('url(#')) n.setAttribute(a, v.replace('url(#', 'url(#' + pre));
    }));
    svg.querySelectorAll('[id]').forEach((n) => { if (!n.closest('defs')) { n.dataset.part = n.id; n.removeAttribute('id'); } });

    const wrap = document.createElement('div');
    wrap.className = 'mark-wrap';
    wrap.appendChild(svg);
    const shine = document.createElement('div');
    shine.className = 'mark-shine';
    shine.style.setProperty('--src', `url("${url}")`);
    wrap.appendChild(shine);
    host.appendChild(wrap);

    this.el = wrap; this.svg = svg; this.host = host; this.shine = shine; this.url = url;
    this.sil = this.part('silhouette');
    this.dark = this.part('dark');
    this.art = this.part('lineart');
    const special = [this.sil, this.dark, this.art];
    this.layers = [...svg.querySelectorAll('g[data-part]')].filter((g) =>
      !special.includes(g) && !special.some((s) => s?.contains(g)) && !g.parentNode.closest('g[data-part]'));
    this.palette = this.#palette();
    this.motion = motion || DEFAULT_MOTION;
    const want = (this.motion.colors || []).map(hex).filter(Boolean);
    this.offPalette = want.filter((c) => !this.palette.includes(c));
    if (this.offPalette.length) console.warn(`${url}: motion colours not in the logo:`, this.offPalette);
    this.effects = want.length ? want : this.palette.filter((c) => lum(c) > 60);
    if (!this.effects.length) this.effects = this.palette;
    this.light = [...this.effects].sort((a, b) => lum(b) - lum(a))[0];
    wrap.style.setProperty('--shine', this.light);
    this.eyes = this.#findEyes();
    this.#measure();
    this.hidden = true;
  }

  /** Every colour the logo itself uses (fills, strokes, gradient stops). */
  #palette() {
    const out = new Set();
    this.svg.querySelectorAll('*').forEach((n) => {
      ['fill', 'stroke', 'stop-color'].forEach((a) => { const c = hex(n.getAttribute(a)); if (c) out.add(c); });
    });
    return [...out];
  }
  /** The effect colours (ribbons, sparkles, dust, halo): only colours of this logo. */
  colors() { return this.effects; }

  part(id) { return this.svg.querySelector(`[data-part="${id}"]`); }
  parts(sel) {
    if (!sel) return [];
    // "#id" anywhere in the selector means the layer with that id (ids are kept as data-part)
    return [...this.svg.querySelectorAll(sel.replace(/#([\w-]+)/g, '[data-part="$1"]'))];
  }
  color(c) { return typeof c === 'number' ? this.effects[c % this.effects.length] : hex(c) || this.effects[0]; }

  /* ---------- playing scripts ---------- */

  /** Play the "intro" script (first appearance), falling back to "enter". */
  intro(sky) { return this.play(this.motion.intro ? 'intro' : 'enter', sky); }
  enter(sky) { return this.play('enter', sky); }
  async leave() {
    this.idle(false);
    if (this.hidden) return;
    const ok = await this.play('exit', this.sky);
    if (ok) this.hide();
  }
  hide() { this.el.style.visibility = 'hidden'; this.hidden = true; this.reset(); }

  /** Play a named script. Resolves true when it reaches its "done" time, false if cancelled. */
  play(name, sky, { idle = true } = {}) {
    this.run?.cancel();
    this.idle(false);
    this.sky = sky;
    this.reset();
    this.el.style.visibility = 'visible'; this.hidden = false;
    sky?.tint(this.effects);
    const script = this.motion[name] || DEFAULT_MOTION[name] || DEFAULT_MOTION.enter;
    if (reduced()) {
      const run = new Run(this, null);
      if (name === 'exit') run.animate(this.el, [{ opacity: 1 }, { opacity: 0 }], { dur: 250, ease: 'linear' });
      else run.animate(this.el, [{ opacity: 0 }, { opacity: 1 }], { dur: 300, ease: 'linear' });
      this.run = run.seal();
      return run.finished;
    }
    const run = new Run(this, sky);
    this.m = this.#metrics();
    for (const b of script.beats) {
      const fn = BEATS[b.do];
      if (!fn) { console.warn('unknown beat', b.do); continue; }
      fn.call(this, run, b, b.at || 0);
    }
    this.run = run.seal(script.done);
    if (name !== 'exit' && idle) run.finished.then((ok) => ok && this.run === run && this.idle());
    return run.finished;
  }

  /** Back to the plain logo: every animation cancelled, eyes open. */
  reset() {
    this.run?.cancel(); this.run = null;
    this.svg.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    this.el.getAnimations().forEach((a) => a.cancel());
    this.shine.getAnimations().forEach((a) => a.cancel());
  }

  /** Floating, random blinks and an occasional soft shimmer, like the idle GIF. */
  idle(on = true) {
    this.el.classList.toggle('is-idle', on && !reduced());
    clearTimeout(this._blink); clearTimeout(this._shimmer);
    if (!on || reduced()) return;
    const shimmer = () => { this._shimmer = setTimeout(() => { this.shineOnce(); shimmer(); }, 5000 + Math.random() * 3000); };
    if (this.motion.idle?.shimmer !== false) shimmer();
    if (!this.eyes.length) return;
    const blink = () => {
      this._blink = setTimeout(async () => {
        await this.blinkOnce();
        if (Math.random() < .25) await this.blinkOnce();
        blink();
      }, 2500 + Math.random() * 4000);
    };
    blink();
  }

  blinkOnce() {
    return Promise.all(this.eyes.map((w) => w.animate(
      [{ transform: 'scaleY(1)' }, { transform: 'scaleY(.08)', offset: .45 }, { transform: 'scaleY(1)' }],
      { duration: 220, easing: 'ease-in-out', composite: 'replace' }).finished.catch(() => {})));
  }

  shineOnce(strong = false) {
    if (reduced()) return;
    this.shine.animate([
      { opacity: strong ? 1 : .55, backgroundPosition: '120% 0' },
      { opacity: strong ? 1 : .55, backgroundPosition: '-20% 0' }], { duration: strong ? 1300 : 1600, easing: EASE.inout });
  }

  /** Points around the logo's outline, in screen px, with its centre: [x, y, cx, cy]. */
  edgePoints(n = 80, seed = 1) {
    const g = rng(seed);
    const shapes = [...(this.sil || this.svg).querySelectorAll(SHAPES)].filter((s) => s.getTotalLength);
    const r = this.svg.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const lens = shapes.map((s) => s.getTotalLength());
    const total = lens.reduce((a, b) => a + b, 0);
    const out = [];
    for (let i = 0; i < n; i++) {
      let d = g() * total, k = 0;
      while (d > lens[k] && k < lens.length - 1) { d -= lens[k]; k++; }
      const p = shapes[k].getPointAtLength(d).matrixTransform(shapes[k].getScreenCTM());
      out.push([p.x, p.y, cx, cy]);
    }
    return out;
  }

  /* ---------- internals ---------- */

  /** Screen geometry for this run: logo units → screen px. */
  #metrics() {
    const r = this.svg.getBoundingClientRect();
    const ctm = this.svg.getScreenCTM();
    const toScreen = ([x, y]) => { const p = new DOMPoint(x, y).matrixTransform(ctm); return [p.x, p.y]; };
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return { r, toScreen, cx, cy, size: Math.min(r.width, r.height), far: Math.hypot(innerWidth, innerHeight) * .6 };
  }
  /** A point given in logo units, or "edge:<deg>" for a point off-screen in that direction. */
  pt(p) {
    if (typeof p === 'string' && p.startsWith('edge:')) {
      const a = +p.slice(5) * Math.PI / 180; return [this.m.cx + Math.cos(a) * this.m.far, this.m.cy + Math.sin(a) * this.m.far];
    }
    return this.m.toScreen(p);
  }

  #measure() {
    const vb = this.svg.viewBox.baseVal;
    const b = this.sil ? this.sil.getBBox() : { x: vb.x, y: vb.y, width: vb.width, height: vb.height };
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    const reach = Math.max(b.width, b.height) * .75;
    this.layers.forEach((l, i) => {
      const lb = l.getBBox();
      let dx = lb.x + lb.width / 2 - cx, dy = lb.y + lb.height / 2 - cy;
      const len = Math.hypot(dx, dy);
      if (len < 1) { dx = Math.cos(i * 2.4); dy = Math.sin(i * 2.4); } else { dx /= len; dy /= len; }
      l._from = { x: dx * reach, y: dy * reach, r: (i % 2 ? 1 : -1) * 28, angle: Math.atan2(dy, dx) };
      l._area = lb.width * lb.height;
      l._dist = len;
    });
  }
  from(l, k = 1) {
    return `translate(${l._from.x * k}px,${l._from.y * k}px) rotate(${l._from.r * k}deg) scale(${1 - .6 * Math.min(1, k)})`;
  }

  #findEyes() {
    if (!this.dark) return [];
    let eyes = [...this.dark.querySelectorAll('.eye')];
    if (!eyes.length) {
      // The owl: of three or more dark shapes, the two highest are the eyes.
      const shapes = [...this.dark.querySelectorAll(SHAPES)];
      if (shapes.length >= 3) {   // (on screen: the raw shapes may sit under a flipping transform)
        eyes = shapes.map((s) => [s, s.getBoundingClientRect().top]).sort((a, b) => a[1] - b[1]).slice(0, 2).map(([s]) => s);
      }
    }
    // Each eye sits in its own wrapper group so it can scale about its own centre.
    return eyes.map((eye) => {
      const w = document.createElementNS(NS, 'g');
      eye.before(w); w.appendChild(eye);
      w.style.transformBox = 'fill-box'; w.style.transformOrigin = 'center';
      return w;
    });
  }
}

/* ==========================================================================
   Beats
   ========================================================================== */
const fillBox = (el) => { el.style.transformBox = 'fill-box'; el.style.transformOrigin = 'center'; };

/** Clip polygon (fill-box %) showing the part of a w×h box behind a straight front. */
function wipePoly(w, h, angle, p, out) {
  const a = angle * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
  const proj = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => x * dx + y * dy);
  const m0 = Math.min(...proj), m1 = Math.max(...proj);
  const s = m0 + (m1 - m0) * p, big = 3 * (w + h), cx = w / 2, cy = h / 2, c = cx * dx + cy * dy;
  const fx = cx + dx * (s - c), fy = cy + dy * (s - c);          // a point on the front
  const back = out ? 1 : -1;                                     // which side stays visible
  const pts = [[fx + nx * big, fy + ny * big], [fx - nx * big, fy - ny * big],
    [fx - nx * big + back * dx * big, fy - ny * big + back * dy * big], [fx + nx * big + back * dx * big, fy + ny * big + back * dy * big]];
  return `polygon(${pts.map(([x, y]) => `${(x / w * 100).toFixed(2)}% ${(y / h * 100).toFixed(2)}%`).join(',')}) fill-box`;
}

/** Clip polygon (fill-box %) of a sector swept round (px,py) from angle a0 to a1 (degrees). */
function sweepPoly(w, h, px, py, a0, a1) {
  const R = 3 * (w + h), N = 24, pts = [[px, py]];
  for (let i = 0; i <= N; i++) {
    const a = (a0 + (a1 - a0) * i / N) * Math.PI / 180;
    pts.push([px + Math.cos(a) * R, py + Math.sin(a) * R]);
  }
  return `polygon(${pts.map(([x, y]) => `${(x / w * 100).toFixed(2)}% ${(y / h * 100).toFixed(2)}%`).join(',')}) fill-box`;
}

function strokesOf(els) {
  return els.flatMap((el) => (el.matches(SHAPES) ? [el] : [...el.querySelectorAll(SHAPES)]));
}

const BEATS = {
  fade(run, b, at) {
    this.parts(b.parts).forEach((el, i) => run.animate(el, [{ opacity: b.from ?? 0 }, { opacity: b.to ?? 1 }],
      { at: at + i * (b.stagger || 0), dur: b.dur ?? 400, ease: ease(b.ease, 'ease') }));
  },

  draw(run, b, at) {
    const shapes = strokesOf(this.parts(b.parts));
    const list = b.reverse ? shapes.reverse() : shapes;
    list.forEach((s, i) => {
      s.setAttribute('pathLength', '1');
      s.style.strokeDasharray = '1 1';
      const frames = b.erase
        ? [{ strokeDashoffset: 0 }, { strokeDashoffset: -1 }]
        : [{ strokeDashoffset: 1, opacity: 0 }, { opacity: 1, offset: .02 }, { strokeDashoffset: 0, opacity: 1 }];
      run.animate(s, frames, { at: at + i * (b.stagger || 0), dur: b.dur ?? 600, ease: ease(b.ease, 'inout'), key: 'draw' });
    });
  },

  wipe(run, b, at) {
    this.parts(b.parts).forEach((el, i) => {
      const bb = el.getBBox(), w = bb.width || 1, h = bb.height || 1;
      const frames = b.out
        ? [{ clipPath: wipePoly(w, h, b.angle ?? 0, 0, true) }, { clipPath: wipePoly(w, h, b.angle ?? 0, 1, true) }]
        : [{ clipPath: wipePoly(w, h, b.angle ?? 0, 0, false) }, { clipPath: wipePoly(w, h, b.angle ?? 0, 1, false) }];
      run.animate(el, frames, { at: at + i * (b.stagger || 0), dur: b.dur ?? 600, ease: ease(b.ease, 'inout'), key: 'clip' });
    });
  },

  sweep(run, b, at) {
    this.parts(b.parts).forEach((el) => {
      const bb = el.getBBox(), w = bb.width || 1, h = bb.height || 1;
      const [cx, cy] = b.center ? [b.center[0] - bb.x, b.center[1] - bb.y] : [w / 2, h / 2];
      const a0 = b.from ?? 0, a1 = b.to ?? 360, steps = 16, frames = [];
      for (let k = 0; k <= steps; k++) {
        const a = a0 + (a1 - a0) * k / steps;
        frames.push({ clipPath: b.out ? sweepPoly(w, h, cx, cy, a, a1) : sweepPoly(w, h, cx, cy, a0, a) });
      }
      run.animate(el, frames, { at, dur: b.dur ?? 900, ease: ease(b.ease, 'inout'), key: 'clip' });
    });
  },

  grow(run, b, at) {
    this.parts(b.parts).forEach((el, i) => {
      if (Array.isArray(b.origin)) { el.style.transformBox = 'view-box'; el.style.transformOrigin = `${b.origin[0]}px ${b.origin[1]}px`; }
      else fillBox(el);
      const f = b.from || {};
      const T = `translate(${f.x || 0}px,${f.y || 0}px) rotate(${f.rotate || 0}deg) scale(${f.scale ?? 1})`;
      const frames = b.out
        ? [{ transform: 'none', opacity: 1 }, { transform: T, opacity: b.fade === false ? 1 : 0 }]
        : [{ transform: T, opacity: b.fade === false ? 1 : 0 }, { transform: 'none', opacity: 1 }];
      run.animate(el, frames, { at: at + i * (b.stagger || 0), dur: b.dur ?? 700, ease: ease(b.ease, b.out ? 'in' : 'out'), key: 'grow' });
    });
  },

  ribbon(run, b, at) {
    if (!run.sky) return;
    const P = [this.pt(b.from), this.pt(b.c1), this.pt(b.c2), this.pt(b.to)];
    const pts = [];
    for (let i = 0; i <= 60; i++) {
      const u = i / 60, v = 1 - u;
      pts.push([0, 1].map((k) => v * v * v * P[0][k] + 3 * v * v * u * P[1][k] + 3 * v * u * u * P[2][k] + u * u * u * P[3][k]));
    }
    run.sky.addRibbon({ run: run.id, pts, color: this.color(b.color), edge: this.light, width: this.m.size * (b.width ?? .2),
      start: run.t0 + at, duration: b.dur ?? 1600, len: b.len ?? .8, alpha: b.alpha, wave: b.wave });
    run.end = Math.max(run.end, at + (b.dur ?? 1600));
  },

  trail(run, b, at) {
    if (!run.sky) return;
    let pts;
    if (b.along) {
      const el = this.parts(b.along)[0]; const s = el.matches(SHAPES) ? el : el.querySelector(SHAPES);
      const L = s.getTotalLength(), ctm = s.getScreenCTM();
      pts = Array.from({ length: 121 }, (_, i) => { const p = s.getPointAtLength(L * i / 120).matrixTransform(ctm); return [p.x, p.y]; });
      if (b.reverse) pts.reverse();
    } else pts = b.points.map((p) => this.pt(p));
    run.sky.addRibbon({ run: run.id, pts, color: this.color(b.color), edge: this.light, width: this.m.size * (b.width ?? .05),
      start: run.t0 + at, duration: b.dur ?? 1000, len: b.len ?? .4, alpha: b.alpha, wave: b.wave ?? .3 });
    run.end = Math.max(run.end, at + (b.dur ?? 1000));
  },

  eyes(run, b, at) {
    const closed = b.state === 'closed';
    this.eyes.forEach((w) => run.animate(w, closed
      ? [{ transform: 'scaleY(.1)' }, { transform: 'scaleY(.1)' }]
      : [{ transform: 'scaleY(.1)' }, { transform: 'scaleY(1)' }], { at, dur: closed ? 1 : (b.dur ?? 380), ease: EASE.out, key: 'eye' }));
  },

  blink(run, b, at) {
    this.eyes.forEach((w) => run.animate(w,
      [{ transform: 'scaleY(1)' }, { transform: 'scaleY(.08)', offset: .45 }, { transform: 'scaleY(1)' }],
      { at, dur: 220, ease: 'ease-in-out', key: 'eye' }));
  },

  shine(run, b, at) {
    const strong = !!b.strong;
    run.animate(this.shine, [
      { opacity: strong ? 1 : .55, backgroundPosition: '120% 0' },
      { opacity: strong ? 1 : .55, backgroundPosition: '-20% 0', offset: .98 },
      { opacity: 0, backgroundPosition: '-20% 0' }], { at, dur: strong ? 1300 : 1600, ease: EASE.inout, key: 'shine' });
    if (strong) {
      const glow = `color-mix(in srgb, ${this.light} 55%, transparent)`;
      run.animate(this.svg, [
        { filter: 'drop-shadow(0 0 0 transparent)' },
        { filter: `drop-shadow(0 0 28px ${glow})`, offset: .35 },
        { filter: 'drop-shadow(0 0 0 transparent)' }], { at, dur: 1600, ease: 'ease-out', key: 'filter' });
    }
  },

  burst(run, b, at) {
    if (!run.sky) return;
    run.sky.burst(this.edgePoints(b.n ?? 60, run.id), b.colors ? b.colors.map((c) => this.color(c)) : this.effects,
      { start: run.t0 + at, speed: b.speed ?? 1, run: run.id });
  },

  pop(run, b, at) {
    run.animate(this.el, [{ scale: 1 }, { scale: b.scale ?? 1.05, offset: b.peak ?? .12 }, { scale: 1 }],
      { at, dur: b.dur ?? 6000, ease: 'ease-out', key: 'scale' });
  },

  /* ---- the owl's own beats ---- */

  /** The owl's line art draws in pieces (each stroke has data-t / data-d), then fades. */
  lineart(run, b, at) {
    if (!this.art) return;
    const k = b.speed ?? 1;
    const strokes = [...this.art.querySelectorAll(SHAPES)];
    run.animate(this.art, [{ opacity: 1 }, { opacity: 1 }], { at, dur: 1, key: 'opacity' });
    strokes.forEach((s) => {
      s.setAttribute('pathLength', '1'); s.style.strokeDasharray = '1 1';
      run.animate(s, [{ strokeDashoffset: 1, opacity: 0 }, { opacity: 1, offset: .02 }, { strokeDashoffset: 0, opacity: 1 }],
        { at: at + (+s.dataset.t || 0) * k, dur: (+s.dataset.d || 600) * k, ease: EASE.inout, key: 'draw' });
    });
    if (b.fadeAt != null) run.animate(this.art, [{ opacity: 1 }, { opacity: 0 }], { at: b.fadeAt, dur: b.fadeDur ?? 700, ease: 'ease', key: 'opacity' });
  },

  /** Ribbons swirl in from four sides and paint the colour layers in; the face fills. */
  paint(run, b, at) {
    const { cx, cy, size: s, far } = this.m;
    const dir = (a, d) => [cx + Math.cos(a) * d, cy + Math.sin(a) * d];
    const ribbonMs = b.ribbonMs ?? 2000, revealMs = b.revealMs ?? 750;
    const sectors = [-3 * Math.PI / 4, -Math.PI / 4, Math.PI / 4, 3 * Math.PI / 4].map((a) => ({ a, layers: [] }));
    this.layers.forEach((l) => {
      const best = sectors.reduce((p, sec) => (angleGap(l._from.angle, sec.a) < angleGap(l._from.angle, p.a) ? sec : p));
      best.layers.push(l);
    });
    const used = sectors.filter((sec) => sec.layers.length);
    const ribbonColors = (this.svg.dataset.ribbons || '').split(',').map(hex).filter(Boolean);
    used.forEach((sec, i) => {
      const main = sec.layers.reduce((p, q) => (q._area > p._area ? q : p));
      const color = ribbonColors[i % (ribbonColors.length || 1)] || hex(main.getAttribute('fill')) || this.effects[i % this.effects.length];
      const swirl = (i % 2 ? 1 : -1) * .55;
      const P = [dir(sec.a + swirl, far), dir(sec.a + swirl * .15, s * 1.05), dir(sec.a + Math.PI - swirl * .5, s * .42), dir(sec.a, s * .18)];
      const pts = [];
      for (let k = 0; k <= 60; k++) {
        const u = k / 60, v = 1 - u;
        pts.push([0, 1].map((j) => v * v * v * P[0][j] + 3 * v * v * u * P[1][j] + 3 * v * u * u * P[2][j] + u * u * u * P[3][j]));
      }
      run.sky?.addRibbon({ run: run.id, pts, color, edge: this.light, width: s * .2, start: run.t0 + at + i * 90, duration: ribbonMs, len: .8 });
    });
    const arrive = at + ribbonMs * .55;
    if (this.sil) {
      // the face fills in: faint first, then fully lit (no colour that isn't the logo's own)
      run.animate(this.sil, [{ opacity: 0 }, { opacity: .32, offset: .45 }, { opacity: 1 }],
        { at: arrive - ribbonMs * .1, dur: revealMs * 1.6, ease: 'ease-out' });
    }
    used.forEach((sec, i) => {
      sec.layers.sort((p, q) => q._dist - p._dist);
      sec.layers.forEach((l, k) => {
        fillBox(l);
        run.animate(l, [{ opacity: 0, transform: this.from(l, .08) + ' scale(1.06)' }, { opacity: 1, transform: 'none' }],
          { at: arrive + i * 120 + k * 70, dur: revealMs, ease: EASE.out, key: 'paint' });
      });
    });
    if (this.dark) run.animate(this.dark, [{ opacity: 0 }, { opacity: 1 }], { at: arrive + revealMs * .8, dur: 250, ease: 'linear' });
    run.end = Math.max(run.end, at + ribbonMs);
  },

  /** The owl's exit: colours lift off outward along ribbons, the line art lingers, then goes. */
  lift(run, b, at) {
    const { cx, cy, size: s, far } = this.m;
    const dur = b.dur ?? 520;
    const n = this.layers.length;
    this.layers.forEach((l, i) => {
      fillBox(l);
      run.animate(l, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: this.from(l, .35) }],
        { at: at + (n - 1 - i) * 14, dur, ease: EASE.in, key: 'paint' });
    });
    const ribbonColors = (this.svg.dataset.ribbons || '').split(',').map(hex).filter(Boolean);
    [-3 * Math.PI / 4, -Math.PI / 4, Math.PI / 4, 3 * Math.PI / 4].forEach((a, i) => {
      const dir = (ang, d) => [cx + Math.cos(ang) * d, cy + Math.sin(ang) * d];
      const sw = (i % 2 ? 1 : -1) * .5;
      const P = [dir(a, s * .15), dir(a - sw, s * .5), dir(a + sw * .3, s * 1.1), dir(a + sw, far)];
      const pts = [];
      for (let k = 0; k <= 60; k++) {
        const u = k / 60, v = 1 - u;
        pts.push([0, 1].map((j) => v * v * v * P[0][j] + 3 * v * v * u * P[1][j] + 3 * v * u * u * P[2][j] + u * u * u * P[3][j]));
      }
      run.sky?.addRibbon({ run: run.id, pts, color: ribbonColors[i % (ribbonColors.length || 1)] || this.effects[i % this.effects.length],
        edge: this.light, width: s * .14, start: run.t0 + at + i * 40, duration: dur * 1.6, len: .7 });
    });
    if (this.dark) run.animate(this.dark, [{ opacity: 1 }, { opacity: 0 }], { at, dur: 160, ease: 'linear' });
    if (this.sil) run.animate(this.sil, [{ opacity: 1 }, { opacity: 0 }], { at: at + dur * .4, dur: dur * .6, ease: 'linear' });
    if (this.art) {
      const strokes = [...this.art.querySelectorAll(SHAPES)];
      run.animate(this.art, [{ opacity: 1 }, { opacity: 1, offset: .55 }, { opacity: 0 }], { at, dur: dur + 380, ease: 'linear' });
      strokes.forEach((st) => { st.setAttribute('pathLength', '1'); st.style.strokeDasharray = '1 1';
        run.animate(st, [{ strokeDashoffset: 0, opacity: 1 }, { strokeDashoffset: 0, opacity: 1 }], { at, dur: 1, key: 'draw' }); });
    }
    run.end = Math.max(run.end, at + dur * 1.6);
  },
};

function angleGap(a, b) {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
}

/* For a logo without a motion script: a plain, tidy fade. */
const DEFAULT_MOTION = {
  enter: { done: 600, beats: [{ at: 0, do: 'grow', parts: 'svg > g[data-part]', from: { scale: .94 }, dur: 600 }] },
  exit: { done: 350, beats: [{ at: 0, do: 'grow', parts: 'svg > g[data-part]', from: { scale: .96 }, dur: 350, out: true }] },
};

/* ==========================================================================
   Heart wipe: a page transition shaped like a mark's silhouette.
   const wipe = heartWipe(owl, { color: '#ff3d8f', x, y });
   await wipe.cover();  …swap content or navigate…  await wipe.uncover();
   ========================================================================== */
export function heartWipe(mark, { color = '#f4efd8', x = innerWidth / 2, y = innerHeight / 2 } = {}) {
  injectStyles();
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', mark.svg.getAttribute('viewBox') || '0 0 1024 1024');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('mark-wipe');
  svg.style.setProperty('--wipe', color);
  let node = mark.sil.cloneNode(true);
  node.removeAttribute('style');
  for (let p = mark.sil.parentNode; p && p !== mark.svg; p = p.parentNode) {
    const g = document.createElementNS(NS, 'g');
    if (p.getAttribute('transform')) g.setAttribute('transform', p.getAttribute('transform'));
    g.appendChild(node);
    node = g;
  }
  svg.appendChild(node);
  const size = 200;
  const place = (px, py) => Object.assign(svg.style, { width: `${size}px`, height: `${size}px`, left: `${px - size / 2}px`, top: `${py - size / 2}px` });
  const cover = (px, py) => Math.hypot(Math.max(px, innerWidth - px), Math.max(py, innerHeight - py)) / (size * .3);
  const e = 'cubic-bezier(.76,0,.24,1)';
  place(x, y);
  document.body.appendChild(svg);
  const anim = (frames, o) => svg.animate(frames, { fill: 'both', ...o }).finished.catch(() => {});
  return {
    el: svg,
    cover() {
      if (reduced()) return anim([{ opacity: 0, transform: `scale(${cover(x, y)})` }, { opacity: 1, transform: `scale(${cover(x, y)})` }], { duration: 250 });
      return anim([{ transform: 'scale(0) rotate(-12deg)' }, { transform: `scale(${cover(x, y)}) rotate(0deg)` }], { duration: 900, easing: e });
    },
    async uncover() {
      const cx = innerWidth / 2, cy = innerHeight / 2;
      place(cx, cy);
      if (reduced()) await anim([{ opacity: 1, transform: `scale(${cover(cx, cy)})` }, { opacity: 0, transform: `scale(${cover(cx, cy)})` }], { duration: 250 });
      else await anim([{ transform: `scale(${cover(cx, cy)}) rotate(0deg)` }, { transform: 'scale(0) rotate(12deg)' }], { duration: 800, easing: e });
      svg.remove();
    },
  };
}

/* Cross-page version: cover, go to `href`; the next page calls revealAfterWipe(). */
export async function wipeTo(mark, href, opts = {}) {
  sessionStorage.setItem('mbm-wipe', opts.color || '#f4efd8');
  await heartWipe(mark, opts).cover();
  location.href = href;
}
export async function revealAfterWipe(mark) {
  const color = sessionStorage.getItem('mbm-wipe');
  if (!color) return;
  sessionStorage.removeItem('mbm-wipe');
  const wipe = heartWipe(mark, { color });
  wipe.el.style.transform = 'scale(40)';
  await wipe.uncover();
}
