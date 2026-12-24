// Draws the demo clip frame by frame from the site itself, in a headless Chrome, and hands the frames to ffmpeg.
//
//   node scripts/film.mjs <site url> <out.mkv> [--cut wide|tall|close|lake|sail] [--size 3840x2160] [--from 0] [--to 24] [--samples 8]
//   node scripts/film.mjs <site url> <folder> --stills 0.5,7,12 ...       PNGs instead of a clip
//
// It is not a screen recording: time advances by exactly 1/60 s a frame however long a frame takes to draw. Every frame
// is drawn at full size --samples times, shifted by fractions of a pixel, and averaged (src/app.js setFilm, src/post.js).
// With --from the cars are where they would be by then, so a second drawn again fits into a finished clip.
// An older build without setFilm (v0.1, for the comparison) is averaged here instead. Needs Chrome and ffmpeg.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FPS, SECONDS, pose } from './film-cut.mjs';

const [url, out, ...rest] = process.argv.slice(2);
const opt = { cut: 'wide', size: '3840x2160', from: '0', to: String(SECONDS), samples: '8', stills: '', chrome: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' };
for (let i = 0; i < rest.length; i += 2) opt[rest[i].slice(2)] = rest[i + 1];
const [W, H] = opt.size.split('x').map(Number), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const times = opt.stills ? opt.stills.split(',').map(Number) : Array.from({ length: Math.round((opt.to - opt.from) * FPS) }, (_, i) => +opt.from + i / FPS);

// Labelled going in as well as coming out: ffmpeg 9 converts what has no label, and the clip came out 5% too dark.
const bt709 = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
const raw = ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', opt.stills ? 'rgb24' : 'yuv420p', '-s', `${W}x${H}`, '-r', String(FPS), ...(opt.stills ? [] : ['-color_range', 'tv', ...bt709]), '-i', '-'];
const encoder = opt.stills ? null : spawn('ffmpeg', [...raw, '-vf', 'vflip', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '7', '-bf', '0', ...bt709, out], { stdio: ['pipe', 'inherit', 'inherit'] });
if (encoder) encoder.stdin.on('error', (e) => { console.error(`ffmpeg stopped taking frames: ${e.message}`); process.exit(1); });
async function take(i, frame) {
  if (encoder) { if (!encoder.stdin.write(frame)) await new Promise((k) => encoder.stdin.once('drain', k)); return; }
  const p = spawn('ffmpeg', [...raw, '-frames:v', '1', '-vf', 'vflip,format=rgb24', join(out, `${opt.cut}-${times[i].toFixed(2)}.png`)], { stdio: ['pipe', 'inherit', 'inherit'] });
  p.stdin.end(frame);
  await new Promise((k) => p.on('close', k));
}

const profile = mkdtempSync(join(tmpdir(), 'dubai-film-'));
const chrome = spawn(opt.chrome, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--window-size=1280,720', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let close = () => {};
try {
  // Chrome is driven, and hands over the frames, through a pipe. Not through a local port: a firewall that inspects local
  // connections kept gigabytes of frames in memory.
  let id = 0, session, parts = [];
  const waiting = new Map();
  chrome.stdio[4].on('data', (d) => {
    for (let end; (end = d.indexOf(0)) >= 0; d = d.subarray(end + 1)) {
      const m = JSON.parse(Buffer.concat([...parts, d.subarray(0, end)]).toString('utf8'));
      parts = [];
      if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.j(new Error(m.error.message)) : w.r(m.result); }
      else if (m.method === 'Runtime.exceptionThrown') console.error(m.params.exceptionDetails.exception?.description);
    }
    if (d.length) parts.push(d);
  });
  const send = (method, params = {}) => new Promise((r, j) => { waiting.set(++id, { r, j }); chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId: session })}\0`); });
  close = () => { session = undefined; send('Browser.close').catch(() => {}); };
  const page = (await send('Target.getTargets')).targetInfos.find((t) => t.type === 'page');
  session = (await send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId;
  const run = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  await send('Runtime.enable');
  // Load small, then grow: the opening frames of the page itself need not be drawn at film size.
  await send('Emulation.setDeviceMetricsOverride', { width: 640, height: Math.round(640 * H / W / 2) * 2, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${url}?q=high&notour` });
  for (let i = 0; i < 300; i++) { await sleep(200); if (await run('!!window.__dubai').catch(() => false)) break; }
  await run('window.__dubai.ready.then(() => window.__dubai.detailed).then(() => 1)');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  const info = await run(`(async () => {
    const a = window.__dubai, gl = a.renderer.getContext(), W = ${W}, H = ${H}, N = ${opt.samples};
    a.tour.stop(); a.controls.enabled = false; a.res.enabled = false; a.res.scale = 1; a.renderer.setAnimationLoop(null);
    for (let i = 0; i < 150 && a.downtown && ![...a.downtown.blocks.values()].some((b) => b.near); i++) await new Promise((k) => setTimeout(k, 200));
    const film = a.setFilm ? a.setFilm(true) : null;
    window.dispatchEvent(new Event('resize'));
    if (film) a.setFilm(true);
    let now = performance.now() + 1e6;
    a.frame(now);
    const pixels = new Uint8Array(W * H * 4), still = ${!!opt.stills}, bytes = new Uint8Array(W * H * (still ? 3 : 1.5)), sum = film ? null : new Uint16Array(W * H * 4);
    const halton = (n, b) => { let f = 1, v = 0; for (let i = n; i > 0; i = Math.floor(i / b)) { f /= b; v += f * (i % b); } return v; };
    window.__film = async (i, p, first) => {
      const c = a.camera, t0 = performance.now();
      const place = () => { c.position.set(...p.position); c.near = 5; c.fov = p.fov; c.aspect = W / H; c.lookAt(...p.target); c.updateProjectionMatrix(); a.env.uniforms.uPixelScale.value = H / (2 * Math.tan(p.fov * Math.PI / 360)); };
      place(); a.env.setTime(p.hour); a.env.uniforms.uTime.value = p.clock;
      const f = film && a.setFilm.state();
      if (first && film && !still) for (let s = ${+opt.from}; s > 1e-6; s -= 0.1) a.frame(now += Math.min(s, 0.1) * 1000); // the traffic, up to where a later start finds it
      if (first) for (let k = 0; k < 30; k++) a.frame(now); // let every map that is spread over frames catch up
      if (film) { for (let k = 1; k <= N; k++) { f.n = k; a.frame(k === 1 ? (now += 1000 / ${FPS}) : now); a.env.uniforms.uTime.value = p.clock; } gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels); }
      else {
        sum.fill(0);
        for (let k = 1; k <= N; k++) { c.setViewOffset(W, H, halton(k, 2) - 0.5, halton(k, 3) - 0.5, W, H); a.frame(now); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels); for (let j = 0; j < sum.length; j++) sum[j] += pixels[j]; }
        for (let j = 0; j < sum.length; j++) pixels[j] = sum[j] / N + 0.5;
      }
      const t1 = performance.now();
      if (still) for (let j = 0, k = 0; k < bytes.length; j += 4) { bytes[k++] = pixels[j]; bytes[k++] = pixels[j + 1]; bytes[k++] = pixels[j + 2]; }
      else { // BT.709, video range, colour at half size: what the finished videos store, and half the bytes to hand over
        for (let j = 0, k = 0; k < W * H; j += 4) bytes[k++] = 16.5 + 0.182586 * pixels[j] + 0.614231 * pixels[j + 1] + 0.062007 * pixels[j + 2];
        for (let y = 0, u = W * H, v = u + W * H / 4, w = W * 4; y < H; y += 2) for (let j = y * w, end = j + w; j < end; j += 8) {
          const r = pixels[j] + pixels[j + 4] + pixels[j + w] + pixels[j + w + 4], g = pixels[j + 1] + pixels[j + 5] + pixels[j + w + 1] + pixels[j + w + 5], b = pixels[j + 2] + pixels[j + 6] + pixels[j + w + 2] + pixels[j + w + 6];
          bytes[u++] = 128.5 - 0.025161 * r - 0.084643 * g + 0.109804 * b;
          bytes[v++] = 128.5 + 0.109804 * r - 0.099733 * g - 0.010071 * b;
        }
      }
      return { ms: t1 - t0, err: gl.getError(), frame: bytes.toBase64() };
    };
    return { canvas: [a.renderer.domElement.width, a.renderer.domElement.height], buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], film: !!film, lost: gl.isContextLost() };
  })()`);
  console.log(JSON.stringify(info));
  if (info.buffer[0] !== W || info.buffer[1] !== H) throw new Error('the graphics chip did not give a picture of that size');
  const start = Date.now();
  let draw = 0, saved = Promise.resolve();
  for (let i = 0; i < times.length; i++) {
    const { ms, err, frame } = await run(`__film(${i}, ${JSON.stringify(pose(opt.cut, times[i]))}, ${i === 0 || !!opt.stills})`);
    if (err) throw new Error(`WebGL error ${err} at frame ${i}`);
    await saved; // one frame is saved while the next is drawn, never more
    saved = new Promise((k) => setImmediate(k)).then(() => take(i, Buffer.from(frame, 'base64')));
    draw += ms;
    if (i % 60 === 59 || i === times.length - 1) console.log(`${i + 1}/${times.length} frames, ${((Date.now() - start) / (i + 1) / 1000).toFixed(2)} s each (drawing ${(draw / (i + 1)).toFixed(0)} ms)`);
  }
  await saved;
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  if (encoder) { encoder.stdin.end(); await new Promise((k) => encoder.on('close', k)); }
  // Let Chrome close by itself: killed, it leaves processes behind that hold on to its folder, about 70 MB each time.
  const closed = new Promise((k) => chrome.on('exit', k));
  close();
  await Promise.race([closed, sleep(8000)]);
  chrome.kill();
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.error(`left behind: ${profile}`); }
}
