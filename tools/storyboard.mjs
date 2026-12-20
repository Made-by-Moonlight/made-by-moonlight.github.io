// Storyboards: one contact sheet per logo and motion script, a frame every 150 ms.
//
//   python3 -m http.server 8000            (from the repo root, in another terminal)
//   node tools/storyboard.mjs <chrome-or-chromium-binary> [logo …]
//
// Writes designs/storyboards/<logo>-<script>.jpg and prints any console errors and any
// effect colour that isn't one of the logo's own. Needs ImageMagick (`magick`) on PATH.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [bin, ...only] = process.argv.slice(2);
if (!bin) { console.error('usage: node tools/storyboard.mjs <chrome-binary> [logo …]'); process.exit(1); }
const BASE = process.env.LAB_URL || 'http://localhost:8000/designs/motion-lab.html';
const OUT = new URL('../designs/storyboards/', import.meta.url).pathname;
const STEP = +(process.env.STEP || 150);
const W = 1280, H = 800;
mkdirSync(OUT, { recursive: true });

const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(bin, ['--no-sandbox', '--hide-scrollbars', `--remote-debugging-port=${port}`,
  `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 60 && !targets; i++) { await sleep(200); try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch {} }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map(); const errors = [];
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) errors.push(d.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: BASE });
for (let i = 0; i < 100 && !(await evaluate('!!window.labReady')); i++) await sleep(100);

const logos = only.length ? only : ['owl', 'ninox', 'plumage', 'grim'];
const report = [];
for (const logo of logos) {
  for (const script of ['intro', 'enter', 'exit']) {
    const has = await evaluate(`(async () => { await lab.open(${JSON.stringify(logo)}, 'enter'); return !!document.querySelector('#scripts [data-k="${script}"]'); })()`);
    if (!has) continue;
    const len = await evaluate(`lab.open(${JSON.stringify(logo)}, ${JSON.stringify(script)})`);
    const box = await evaluate(`(() => { const r = document.getElementById('box').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
    const pad = box[2] * .35;
    const clip = { x: Math.max(0, box[0] - pad), y: Math.max(0, box[1] - pad), width: box[2] + pad * 2, height: box[3] + pad * 2, scale: 280 / (box[2] + pad * 2) };
    const dir = join(tmpdir(), `sb-${logo}-${script}`); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir);
    const frames = [];
    for (let t = 0; t <= len; t += STEP) {
      await evaluate(`lab.seek(${t})`);
      await sleep(40);
      const shot = await send('Page.captureScreenshot', { format: 'png', clip });
      const f = join(dir, `${String(t).padStart(5, '0')}.png`);
      writeFileSync(f, Buffer.from(shot.result.data, 'base64'));
      frames.push([f, t]);
    }
    const used = await evaluate('lab.used'), palette = await evaluate('lab.palette');
    const off = used.filter((c) => !palette.includes(c));
    report.push(`${logo}/${script}: ${frames.length} frames, ${Math.round(len)} ms` + (off.length ? `  OFF-PALETTE: ${off.join(' ')}` : '  colours ok'));
    const out = join(OUT, `${logo}-${script}.jpg`);
    try { execFileSync('magick', ['montage', ...frames.flatMap(([f, t]) => ['-label', `${t} ms`, f]),
      '-tile', '8x', '-geometry', '+4+4', '-background', '#0b0e16', '-fill', '#8a8f9c', '-pointsize', '12',
      '-quality', '82', out], { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { console.error(String(e.stderr), frames.length, 'frames'); }
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(report.join('\n'));
console.log(errors.length ? 'console:\n  ' + [...new Set(errors)].join('\n  ') : 'console: no errors');
ws.close(); chrome.kill(); process.exit(0);
