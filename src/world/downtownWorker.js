// Reads the packed Downtown files off the main thread, so that unpacking three million corners never stops a frame.
// Message in: { id, url }. Message out: { id, head, sets, index, places } or { id, error }.
async function read(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const size = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size)));
  const at = (k) => {
    const [o, type, shape] = head.arrays[k];
    const n = shape.reduce((a, b) => a * b, 1), start = 4 + size + o;
    return type === 'f4' ? new Float32Array(buf.slice(start, start + n * 4)) : new Uint8Array(buf, start, n);
  };
  return { head, at };
}

/** Car bodies are curved: corners that meet at a shallow angle share a normal. */
function soften(pos, nor, n) {
  const at = new Map();
  for (let v = 0; v < n * 4; v++) {
    const k = `${pos[v * 4]}_${pos[v * 4 + 1]}_${pos[v * 4 + 2]}_${pos[v * 4 + 3] & 255}`;
    if (at.has(k)) at.get(k).push(v); else at.set(k, [v]);
  }
  const flat = nor.slice();
  for (const list of at.values()) for (const v of list) {
    let x = 0, y = 0, z = 0;
    for (const w of list) if (flat[v * 4] * flat[w * 4] + flat[v * 4 + 1] * flat[w * 4 + 1] + flat[v * 4 + 2] * flat[w * 4 + 2] > 9000) { x += flat[w * 4]; y += flat[w * 4 + 1]; z += flat[w * 4 + 2]; }
    const l = 127 / (Math.hypot(x, y, z) || 1);
    nor[v * 4] = x * l; nor[v * 4 + 1] = y * l; nor[v * 4 + 2] = z * l;
  }
}

/** Quads (corner, two edges, remainder; delta coded byte planes) -> per-vertex positions with material and seed, and normals. */
function unpack(at, tag, light, tall = 1, soft = false) {
  const M = at(`${tag}M`), S = at(`${tag}S`), n = M.length;
  const part = ['P', 'A', 'B', 'R'].map((k) => at(tag + k));
  const pos = new Uint16Array(n * 16), nor = new Int8Array(n * 16), acc = new Int32Array(12);
  const D = light && at(`${tag}D`), DC = light && at(`${tag}DC`), N = light && at(`${tag}N`), NC = light && at(`${tag}NC`);
  const day = light && new Uint8Array(n * 16), night = light && new Uint8Array(n * 16);
  for (let i = 0; i < n; i++) {
    for (let p = 0; p < 4; p++) for (let a = 0; a < 3; a++) {
      const src = part[p], k = p * 3 + a;
      acc[k] = (acc[k] + src[a * n + i] + (src[(a + 3) * n + i] << 8)) & 0xffff;
    }
    const s16 = (v) => (v << 16) >> 16;
    const x = acc[0], y = acc[1], z = acc[2], ax = s16(acc[3]), ay = s16(acc[4]), az = s16(acc[5]), bx = s16(acc[6]), by = s16(acc[7]), bz = s16(acc[8]);
    const cx = ax + bx + s16(acc[9]), cy = ay + by + s16(acc[10]), cz = az + bz + s16(acc[11]), ms = M[i] + S[i] * 256;
    pos.set([x, y, z, ms, x + ax, y + ay, z + az, ms, x + cx, y + cy, z + cz, ms, x + bx, y + by, z + bz, ms], i * 16);
    // Normal from the diagonals, in metres (the height axis has a finer step) and in scene axes.
    const kz = tall, ex = bx - ax, ey = by - ay, ez = (bz - az) * kz, dz = cz * kz;
    let nx = cy * ez - dz * ey, ny = dz * ex - cx * ez, nz = cx * ey - cy * ex;
    const l = 127 / (Math.hypot(nx, ny, nz) || 1);
    nx *= l; ny *= l; nz *= l;
    for (let c = 0; c < 4; c++) {
      const o = i * 16 + c * 4;
      nor[o] = nx; nor[o + 1] = nz; nor[o + 2] = -ny;
      if (!light) continue;
      for (let k = 0; k < 3; k++) {
        day[o + k] = D[c * n + i] * Math.sqrt(DC[k * n + i] / 31);
        night[o + k] = N[c * n + i] * Math.sqrt(NC[k * n + i] / 31);
      }
    }
  }
  if (soft) soften(pos, nor, n);
  return { n, pos, nor, day, night };
}

/** Two triangles a quad. Both end on corner 0, the corner whose flat values the pixels get. */
function quadIndex(n) {
  const index = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) index.set([i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3, i * 4], i * 6);
  return index;
}

/** One light per thing: the mean of four samples of the same point. */
function probe(at, tag, count) {
  const L = at(tag), C = at(`${tag}C`), out = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = ((L[i] + L[count + i] + L[2 * count + i] + L[3 * count + i]) / 4) * Math.sqrt(C[k * count + i] / 31);
  return out;
}

const TALL = 0.0128 / 0.0236; // the height axis has a finer step than the ground axes

self.onmessage = async ({ data: { id, url } }) => {
  try {
    const { head, at } = await read(url), sets = {};
    if (head.arrays.mP) sets.m = unpack(at, 'm', true, TALL);
    if (head.arrays.cP) sets.c = unpack(at, 'c', true, TALL);
    if (head.arrays.fP) sets.f = unpack(at, 'f', false, TALL);
    if (head.arrays.iP) sets.i = unpack(at, 'i', false, 1, true);
    const index = quadIndex((sets.m || sets.c).n);
    let places = null;
    if (head.arrays.T) { const T = at('T'), n = T.length / 6; places = { T, day: probe(at, 'tD', n), night: probe(at, 'tN', n) }; }
    const pass = [index.buffer];
    for (const s of Object.values(sets)) for (const k of ['pos', 'nor', 'day', 'night']) if (s[k]) pass.push(s[k].buffer);
    if (places) pass.push(places.T.buffer, places.day.buffer, places.night.buffer);
    self.postMessage({ id, head, sets, index, places }, pass);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
