// Fixed-camera stills for comparing versions. Drives the installed Chrome over its DevTools protocol, no packages.
//   node scripts/shots.mjs <outDir> [--only a,b] [--url http://localhost:5173] [--size 1280x720]
// Prints the frame time of each view too (median of 40 frames, governor off), so a look change shows its cost.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const VIEWS = {
  burjNight: 't=1&cam=8242,380,-4372,7729,380,-5781',
  marinaNight: 't=1&cam=-6750,390,7800,-5276,190,6442',
  szrNight: 't=1&cam=2950,340,-750,7729,350,-5781',
  lowNight: 't=1&cam=8060,120,-4830,7729,300,-5781',
  marinaDay: 't=0.3&cam=-6750,390,7800,-5276,190,6442',
  burjDay: 't=0.3&cam=8242,380,-4372,7729,380,-5781',
  marinaDusk: 't=0.64&cam=-6750,390,7800,-5276,190,6442',
  arabGold: 't=0.5&cam=-1034,150,-310,-1280,150,367',
  closeDay: 't=0.3&cam=-5560,120,6560,-5330,95,6380',
  closeNight: 't=1&cam=-5560,120,6560,-5330,95,6380',
};
const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i < 0 ? d : args[i + 1]; };
const out = args[0] && !args[0].startsWith('--') ? args[0] : 'studio/stills/now';
// --view "name:t=1&cam=x,y,z,tx,ty,tz" adds a view of your own (several, separated by spaces) and takes only those.
const own = opt('view', '').split(' ').filter(Boolean).map((v) => [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)]);
for (const [name, q] of own) VIEWS[name] = q;
const only = own.length ? own.map(([n]) => n) : opt('only', '').split(',').filter(Boolean);
const base = opt('url', 'http://localhost:5173');
const [W, H] = opt('size', '1280x720').split('x').map(Number);
const exe = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
if (!exe) throw new Error('Chrome not found. Set CHROME to its path.');

mkdirSync(out, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'dubai-shots-'));
const port = 9300 + Math.floor(Math.random() * 600);
const chrome = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let code = 0;
try {
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    await sleep(200);
    page = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null);
  }
  if (!page) throw new Error('Chrome did not start');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const waiting = new Map();
  const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.j(new Error(m.error.message)); else w.r(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((r, j) => { waiting.set(++id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  let gpu = null;
  for (const [name, q] of Object.entries(VIEWS)) {
    if (only.length && !only.includes(name)) continue;
    errors.length = 0;
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: `${base}/?q=high&${q}` });
    for (let i = 0; i < 100; i++) { await sleep(150); if (await run('!!window.__dubai').catch(() => false)) break; }
    const info = await run(`(async () => {
      const a = window.__dubai; if (!a) return { failed: 'app did not start: ' + document.body.innerText.slice(0, 200) };
      await a.ready; await a.detailed; a.res.enabled = false; a.res.scale = 1; window.dispatchEvent(new Event('resize'));
      const st = document.createElement('style'); st.textContent = 'body > *:not(canvas), #ui, .hud { opacity: 0 !important }'; 
      const next = () => new Promise(requestAnimationFrame);
      for (let i = 0; i < 50; i++) await next();
      a.renderer.setAnimationLoop(null);
      const gl = a.renderer.getContext(), px = new Uint8Array(4), ms = [];
      for (let i = 0; i < 44; i++) { const t = performance.now(); a.frame(t); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); if (i > 3) ms.push(performance.now() - t); }
      ms.sort((x, y) => x - y);
      const s = a.stats(), d = gl.getExtension('WEBGL_debug_renderer_info');
      const url = (a.frame(performance.now()), a.renderer.domElement.toDataURL('image/png'));
      return { url, ms: ms[20], p90: ms[36], calls: s.calls, tris: s.triangles, gpu: d && gl.getParameter(d.UNMASKED_RENDERER_WEBGL) };
    })()`);
    if (info.failed) throw new Error(info.failed);
    if (!gpu) console.log('GPU:', gpu = info.gpu);
    writeFileSync(join(out, `${name}.png`), Buffer.from(info.url.split(',')[1], 'base64'));
    console.log(`${name.padEnd(12)} ${info.ms.toFixed(1)} ms (p90 ${info.p90.toFixed(1)})  ${info.calls} calls  ${(info.tris / 1e3).toFixed(0)}K tris${errors.length ? `  ERRORS: ${errors.slice(0, 3).join(' | ').slice(0, 900)}` : ''}`);
    if (errors.length) code = 1;
  }
  ws.close();
} catch (e) {
  console.error(e.message);
  code = 1;
} finally {
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Chrome may still hold a file */ }
}
process.exit(code);
