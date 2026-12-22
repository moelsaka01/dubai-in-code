"""Pack the model and its baked light for the browser:  python blender/downtown/pack.py <bake dir> public/downtown

downtown.bin is gzip: a 4-byte header length, a JSON header, then plain byte planes, one per quantity, so that gzip
finds the repetition. Every quad is a corner, two edges and a remainder, a material, a seed, and light at four corners."""
import sys, os, json, gzip, threading
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import model
from shapes import MATS

d, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
plan = json.load(open(os.path.join(d, 'plan.json'))); main, flat, MESH, I, lights, jets = model.load(d); region = plan['region']; main, flat = model.split(main, flat, region)
SCALE = np.array([.0236, .0236, .0128]); ORG = np.array([-660., -760., -4.]); DAY, NIGHT, CELL = 3.2, 5.0, 170.
planes, head = [], {}
def put(name, a):
    a = np.ascontiguousarray(a); head[name] = [sum(len(p) for p in planes), a.dtype.str[1:], list(a.shape)]; planes.append(a.tobytes())
def corners(name, n):
    """The 2 x 2 samples of each quad as (n, 4 corners, rgb), in corner order."""
    i = np.load(os.path.join(d, name)).astype(np.float32); w = i.shape[1]; k = np.arange(n); u, v = (k % (w // 2)) * 2, (k // (w // 2)) * 2
    return np.stack([i[v + b, u + a] for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))], 1)
def light(name, L, top):
    """Brightness at each corner, square-root coded, and one tint per quad."""
    y = L.max(2); c = L.mean(1); c = c / np.maximum(c.max(1, keepdims=True), 1e-5)
    put(name, np.clip(np.sqrt(np.clip(y, 0, top) / top) * 255 + .5, 0, 255).astype(np.uint8).T); put(name + 'C', (np.clip(c, 0, 1) * 31 + .5).astype(np.uint8).T)

P, M, S = main; n = len(P); day, night = corners('main_day.npy', n), corners('main_night.npy', n)
c = P.mean(1); cx, cy = ((c[:, 0] - ORG[0]) // CELL).astype(int), ((c[:, 1] - ORG[1]) // CELL).astype(int)
la, lb = np.linalg.norm(P[:, 1] - P[:, 0], axis=1), np.linalg.norm(P[:, 3] - P[:, 0], axis=1); thin, size = np.minimum(la, lb), np.sqrt(la * lb)
# Four ranks in each cell, coarse first: reflections stop after the first, and the farther a cell the earlier it stops.
small = np.where((thin >= .6) & (size >= 1.9), 0, np.where(thin >= .52, 1, np.where(thin >= .32, 2, 3)))
o = np.lexsort((np.arange(n), M, small, cy, cx)); P, M, S, day, night, cx, cy, small = [a[o] for a in (P, M, S, day, night, cx, cy, small)]
key = cx * 100 + cy; st = np.r_[0, np.nonzero(np.diff(key))[0] + 1, n]; cells = []
for a, b in zip(st, st[1:]): lo, hi = P[a:b].min((0, 1)), P[a:b].max((0, 1)); cells.append([int(a), int(b - a), *[int((small[a:b] < k).sum()) for k in (1, 2, 3)], *[round(float(x), 1) for x in (lo + hi) / 2], round(float(np.linalg.norm(hi - lo) / 2), 1)])
def geometry(tag, P, M, S, scale, org):
    q = np.round((P - org) / scale).astype(np.int64); assert q.min() >= 0 and q.max() < 65536, (q.min((0, 1)), q.max((0, 1)))
    def split(a): a = np.diff(a, axis=0, prepend=a[:1] * 0).astype(np.int64) & 0xffff; return np.concatenate([(a & 255).T, (a >> 8).T]).astype(np.uint8)
    e1, e3 = q[:, 1] - q[:, 0], q[:, 3] - q[:, 0]; r = q[:, 2] - q[:, 0] - e1 - e3
    for k, v in (('P', q[:, 0]), ('A', e1), ('B', e3), ('R', r)): put(tag + k, split(v))
    put(tag + 'M', M); put(tag + 'S', S)
geometry('m', P, M, S, SCALE, ORG); light('mD', day, DAY); light('mN', night, NIGHT)
geometry('f', flat[0], flat[1], flat[2], SCALE, ORG)
# things drawn many times
names = list(MESH); parts, at = [], 0
for k in names: p, m, s = MESH[k]; parts.append([k, at, len(p), len(I[k])]); at += len(p)
geometry('i', np.concatenate([MESH[k][0] for k in names]), np.concatenate([MESH[k][1] for k in names]), np.concatenate([MESH[k][2] for k in names]), np.array([.001] * 3), np.array([-20.] * 3))
T = np.array([p for k in names for p in I[k]], np.float32); put('T', T); m = len(T); light('tD', corners('probe_day.npy', m), DAY); light('tN', corners('probe_night.npy', m), NIGHT)

# top-down maps: a light touch of edge-keeping smoothing takes the grain out of the soft parts and leaves the shadow edges
def smooth(a, passes=2, k=9.):
    y = a.max(2)
    for it in range(passes):
        s = 1 + it; acc, w = a.copy(), np.ones(y.shape, np.float32); l = np.log(y + .02)
        for dx, dy in ((s, 0), (-s, 0), (0, s), (0, -s), (s, s), (-s, -s), (s, -s), (-s, s)): b = np.roll(a, (dy, dx), (0, 1)); g = np.exp(-k * (np.log(b.max(2) + .02) - l) ** 2); acc += b * g[..., None]; w += g
        a = acc / w[..., None]; y = a.max(2)
    return a
def ground(t, top, width, ql):
    p = os.path.join(out, f'light-{t}.webp'); f = os.path.join(d, f'flat_{t}.npy')
    if os.path.exists(p) and os.path.getmtime(p) > os.path.getmtime(f): return  # already packed from this bake
    a = smooth(np.load(f).astype(np.float32)); im = Image.fromarray((np.sqrt(np.clip(a, 0, top) / top) * 255 + .5).astype(np.uint8)[::-1])
    if im.width != width: im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    im.save(p, quality=ql, method=4)
maps = [threading.Thread(target=ground, args=a) for a in (('day', DAY, 4096, 86), ('night', NIGHT, 2048, 86))]
for x in maps: x.start()
head = dict(arrays=head, cells=cells, parts=parts, region=region, scale=SCALE.tolist(), origin=ORG.tolist(), day=DAY, night=NIGHT, palette=[[k, *c] for k, c in MATS], drop=[[round(x, 1) for p in r for x in p] for r in plan['drop']], jets=[[round(a, 1), round(b, 1)] for a, b in jets], lamps=[[round(float(v), 1) for v in l[:4]] + [l[4]] for l in lights if l[4] in ('crown', 'spire')])
h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * (-(len(h) + 4) % 4)
open(os.path.join(out, 'downtown.bin'), 'wb').write(gzip.compress(len(h).to_bytes(4, 'little') + h + b''.join(planes), 8, mtime=0))
for x in maps: x.join()
for k, (at, _, sh) in head['arrays'].items(): print(k, sh, end='  ')
print(); print(n, 'quads', len(cells), 'cells', {f: round(os.path.getsize(os.path.join(out, f)) / 1e6, 2) for f in os.listdir(out)}, 'MB')
for k, v in (('day', day), ('night', night)): print(k, 'mean', v.mean().round(3), 'percentiles', np.percentile(v.max(2), [5, 25, 50, 75, 95, 99.5]).round(3))
