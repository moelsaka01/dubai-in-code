"""Pack the model and its baked light for the browser:  python blender/downtown/pack.py <bake dir> public/downtown

town.bin    what every device loads: the ground, everything drawn many times, and the distant copy of the buildings
detail.bin  the buildings as modelled, for High
light-*     the top-down light of the ground and the big roofs, day and night; -s are the small ones for Low
lake.webp   red: distance to the shore, green: the deep basin round the fountain

A .bin is gzip: a 4-byte header length, a JSON header, then plain byte planes, one per quantity, so that gzip
finds the repetition. Every quad is a corner, two edges and a remainder, a material, a seed, and light at four corners."""
import sys, os, json, gzip, threading
import numpy as np
from PIL import Image, ImageDraw
from scipy.spatial import cKDTree
from scipy.ndimage import distance_transform_edt, gaussian_filter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import model
from shapes import MATS, ID
from downtown import RINGS

d, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True)
plan = json.load(open(os.path.join(d, 'plan.json'))); main, flat, MESH, I, lights, jets, far, styles = model.load(d); region = plan['region']; main, flat = model.split(main, flat, region)
SCALE = np.array([.0236, .0236, .0128]); ORG = np.array([-660., -760., -4.]); DAY, NIGHT, CELL = 3.2, 8.0, 150.

class Pack:
    def __init__(s): s.planes, s.head = [], {}
    def put(s, name, a): a = np.ascontiguousarray(a); s.head[name] = [sum(len(p) for p in s.planes), a.dtype.str[1:], list(a.shape)]; s.planes.append(a.tobytes())
    def light(s, name, L, top):
        """Brightness at each corner, square-root coded, and one tint per quad."""
        y = L.max(2); c = L.mean(1); c = c / np.maximum(c.max(1, keepdims=True), 1e-5)
        s.put(name, np.clip(np.sqrt(np.clip(y, 0, top) / top) * 255 + .5, 0, 255).astype(np.uint8).T); s.put(name + 'C', (np.clip(c, 0, 1) * 31 + .5).astype(np.uint8).T)
    def geometry(s, tag, P, M, S, scale, org):
        q = np.round((P - org) / scale).astype(np.int64); assert q.min() >= 0 and q.max() < 65536, (q.min((0, 1)), q.max((0, 1)))
        def split(a): a = np.diff(a, axis=0, prepend=a[:1] * 0).astype(np.int64) & 0xffff; return np.concatenate([(a & 255).T, (a >> 8).T]).astype(np.uint8)
        e1, e3 = q[:, 1] - q[:, 0], q[:, 3] - q[:, 0]; r = q[:, 2] - q[:, 0] - e1 - e3
        for k, v in (('P', q[:, 0]), ('A', e1), ('B', e3), ('R', r)): s.put(tag + k, split(v))
        s.put(tag + 'M', M); s.put(tag + 'S', S)
    def write(s, name, **head):
        h = json.dumps(dict(arrays=s.head, **head), separators=(',', ':')).encode(); h += b' ' * (-(len(h) + 4) % 4)
        open(os.path.join(out, name), 'wb').write(gzip.compress(len(h).to_bytes(4, 'little') + h + b''.join(s.planes), 8, mtime=0))

def corners(name, n):
    """The 2 x 2 samples of each quad as (n, 4 corners, rgb), in corner order."""
    i = np.load(os.path.join(d, name)).astype(np.float32); w = i.shape[1]; k = np.arange(n); u, v = (k % (w // 2)) * 2, (k // (w // 2)) * 2
    return np.stack([i[v + b, u + a] for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))], 1)
def facing(P): n = np.cross(P[:, 2] - P[:, 0], P[:, 3] - P[:, 1]); return n / np.maximum(np.linalg.norm(n, axis=1), 1e-9)[:, None]

P, M, S, G = main; n = len(P); day, night = corners('main_day.npy', n), corners('main_night.npy', n); N = facing(P)

hidden = day.max((1, 2)) + night.max((1, 2)) < .004  # walls behind a neighbour, black for good reason
def weld(L, tol=.6):
    """Corners that meet, on faces that look the same way, share their light: takes out the noise of the bake and its seams."""
    k = np.round(P.reshape(-1, 3) / tol).astype(np.int64); f = np.repeat(np.round(N * 2).astype(np.int64), 4, 0); key = (k + 4096) @ np.array([1, 8192, 8192 ** 2]) * 125 + (f + 2) @ np.array([1, 5, 25])
    key[np.repeat(hidden, 4)] = -1; _, i = np.unique(key, return_inverse=True); c = np.bincount(i); v = L.reshape(-1, 3); return np.stack([(np.bincount(i, v[:, a]) / c)[i] for a in range(3)], 1).reshape(L.shape).astype(np.float32)
day, night = weld(day), weld(night)

# ---- Burj Khalifa's floodlights: lamps on every terrace wash the fins above them, and the crown is lit all round ----
terraces = [(*m['c'], m['h']) for m in plan['masses'] if m['style'] == 'burj' and 60 < m['h'] < 712 and m['area'] > 40]
def flood(P, N):
    p = P.reshape(-1, 3); nn = np.repeat(N, 4, 0); I = .08 + .12 * np.exp(-p[:, 2] / 70)
    for x, y, h in terraces:
        z = p[:, 2] - h; v = np.stack([x - p[:, 0], y - p[:, 1]], 1); r = np.hypot(*v.T); face = np.clip((nn[:, :2] * v).sum(1) / np.maximum(r, 1) * .5 + .6, .1, 1)
        I += np.where((z > -1) & (z < 170), 1.25 * np.exp(-np.maximum(z, 0) / 34) * np.exp(-(r / 24) ** 2) * face, 0)
    top = np.clip((p[:, 2] - 570) / 90, 0, 1); I = np.minimum(I, .95) + top ** 2 * .75; c = np.array([1., .82, .58]) * (1 - top[:, None]) + np.array([1., .93, .82]) * top[:, None]
    return (I[:, None] * c).reshape(-1, 4, 3).astype(np.float32)
tall = np.ptp(P[..., 2], axis=1); fin = np.where((M != ID['bsteel']) | (tall > 3), np.where(np.hypot(P[:, :, 0].mean(1) + 24.6, P[:, :, 1].mean(1) - 2.2) < 7, .5 + (P[:, 0, 2] > 690), 2.3), np.where(np.abs(N[:, 2]) > .5, .25, .60)).astype(np.float32)  # the light runs up the fins, not along the floors
b = G == 0; night[b] = night[b] * .25 + flood(P[b], N[b]) * fin[b][:, None, None]

g = G == 999; night[g] = night[g] / (1 + night[g].max(2, keepdims=True) / .55)  # footbridges stand right under their own lamps: hold them back

# ---- the distant copy takes its light from the model it stands for ----
FP, FM, FS, FG = far; FN = facing(FP)
def carry(L):
    c, v = P.mean(1), L.mean(1); w = np.sqrt(model.size(P)[1]) * ~hidden; res = np.zeros((len(FP) * 4, 3), np.float32); q = (FP * .86 + FP.mean(1, keepdims=True) * .14).reshape(-1, 3); qn = np.repeat(FN, 4, 0); key = lambda N: np.where(np.abs(N[:, 2]) > .7, np.where(N[:, 2] > 0, 8, 9), np.floor((np.arctan2(N[:, 1], N[:, 0]) / (2 * np.pi) % 1) * 8).astype(int)); kn, kq = key(N), key(qn)
    for k in range(10):  # faces that look the same way
        a = np.isin(kn, [k] if k > 7 else [k, (k + 1) % 8, (k - 1) % 8]); t = kq == k
        if not a.any() or not t.any(): continue
        dist, i = cKDTree(c[a]).query(q[t], 24, workers=6); g = np.exp(-(dist / np.maximum(dist[:, 3:4], 1.5)) ** 2) * w[a][i] * np.clip((N[a][i] * qn[t][:, None]).sum(-1), 0, 1) ** 3 + 1e-9; res[t] = (v[a][i] * g[..., None]).sum(1) / g.sum(1)[:, None]
    return res.reshape(-1, 4, 3)
fday, fnight = carry(day), carry(night); b = FG == 0; fnight[b] = flood(FP[b], FN[b])

def groups(P, G, rank):
    """Sort into groups (a tower, a block, a square of ground), coarse faces first; returns the order and the header table."""
    c = P.mean(1); g = G.astype(np.int64).copy(); loose = g >= 998; g[loose] = 10000 + ((c[loose, 0] - ORG[0]) // CELL) * 100 + (c[loose, 1] - ORG[1]) // CELL
    o = np.lexsort((np.arange(len(P)), rank, g)); g, rank, P = g[o], rank[o], P[o]; st = np.r_[0, np.nonzero(np.diff(g))[0] + 1, len(P)]
    return o, [[int(g[a]), int(a), int(b - a), *[int((rank[a:b] < k).sum()) for k in (1, 2, 3)], *[round(float(x), 1) for x in (*P[a:b].min((0, 1)), *P[a:b].max((0, 1)))]] for a, b in zip(st, st[1:])]

t, s = model.size(P); o, cells = groups(P, G, np.where((t >= .6) & (s >= 1.9), 0, np.where(t >= .52, 1, np.where(t >= .32, 2, 3)))); D = Pack(); D.geometry('m', P[o], M[o], S[o], SCALE, ORG); D.light('mD', day[o], DAY); D.light('mN', night[o], NIGHT); D.write('detail.bin', cells=cells)
t, s = model.size(FP); o, fcells = groups(FP, FG, np.where(FM >= 64, 0, np.where((s >= 2.4) | (FG == 0), 1, 2))); T = Pack(); T.geometry('c', FP[o], FM[o], FS[o], SCALE, ORG); T.light('cD', fday[o], DAY); T.light('cN', fnight[o], NIGHT)
T.geometry('f', *flat[:3], SCALE, ORG)
# things drawn many times
names = list(MESH); parts, at = [], 0
for k in names: p, m, s = MESH[k]; parts.append([k, at, len(p), len(I[k])]); at += len(p)
T.geometry('i', np.concatenate([MESH[k][0] for k in names]), np.concatenate([MESH[k][1] for k in names]), np.concatenate([MESH[k][2] for k in names]), np.array([.001] * 3), np.array([-20.] * 3))
X = np.array([p for k in names for p in I[k]], np.float32); T.put('T', X); m = len(X); T.light('tD', corners('probe_day.npy', m), DAY); L = corners('probe_night.npy', m); T.light('tN', L * np.minimum(1, np.percentile(L.max(2), 90) / np.maximum(L.max(2, keepdims=True), 1e-5)), NIGHT)  # no palm shines because its probe sat on a lamp
T.write('town.bin', cells=fcells, parts=parts, region=region, scale=SCALE.tolist(), origin=ORG.tolist(), day=DAY, night=NIGHT, palette=[[k, *c] for k, c in MATS], styles=styles, drop=[[round(x, 1) for p in r for x in p] for r in plan['drop']], jets=[[round(a, 1), round(b, 1)] for a, b in jets])

# ---- top-down maps ----
def smooth(a, passes=3, k=9.):
    """Edge-keeping smoothing: takes the grain out of the soft parts and leaves the shadow edges."""
    for it in range(passes):
        s = 1 + it; acc, w = a.copy(), np.ones(a.shape[:2], np.float32); f = np.stack([gaussian_filter(a[..., i], .8) for i in range(3)], 2).max(2); l = np.log(f + .02)
        for dx, dy in ((s, 0), (-s, 0), (0, s), (0, -s), (s, s), (-s, -s), (s, -s), (-s, s)): b = np.roll(a, (dy, dx), (0, 1)); g = np.exp(-k * (np.roll(l, (dy, dx), (0, 1)) - l) ** 2); acc += b * g[..., None]; w += g
        a = acc / w[..., None]
    return a
def ground(t, top, width):
    a = np.load(os.path.join(d, f'flat_{t}.npy')).astype(np.float32); a = smooth(a, *((3, 9.) if t == 'day' else (6, 2.2)));
    if t == 'night': y = a.max(2, keepdims=True) + 1e-4; c = np.stack([gaussian_filter(a[..., i], 7) for i in range(3)], 2); a = y * c / (c.max(2, keepdims=True) + 1e-4)  # colour varies slowly, brightness keeps its edges
    im = Image.fromarray((np.sqrt(np.clip(a, 0, top) / top) * 255 + .5).astype(np.uint8)[::-1])
    for w, tag in ((width, ''), (1536, '-s')): (im if im.width == w else im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)).save(os.path.join(out, f'light-{t}{tag}.webp'), quality=86 if t == 'day' else 94, method=4)
def lake():
    x0, y0, x1, y1 = region; W = 990; H = 800; im = Image.new('L', (W, H)); g = ImageDraw.Draw(im); a = plan['areas']['water']; px = lambda p: ((p[0] - x0) * W / (x1 - x0), (y1 - p[1]) * H / (y1 - y0))
    for i in range(0, len(a['i']), 3): g.polygon([px(a['v'][j]) for j in a['i'][i:i + 3]], fill=255)
    dist = distance_transform_edt(np.asarray(im) > 0); yy, xx = np.mgrid[:H, :W]; X, Y = x0 + (xx + .5) * (x1 - x0) / W, y1 - (yy + .5) * (y1 - y0) / H; c = np.array([(a, b) for a, b, _ in RINGS]); t = np.clip((X - c[0, 0]) / (c[-1, 0] - c[0, 0]), 0, 1); cy = np.polyval(np.polyfit(c[:, 0], c[:, 1], 2), X); cx = np.clip(X, c[0, 0] - 6, c[-1, 0] + 6)
    wob = 6 * np.sin(X * .06) + 5 * np.sin(Y * .09 + X * .03); deep = np.clip((40 + wob - np.hypot(X - cx, Y - cy)) / 5, 0, 1) * np.clip((dist - 5) / 5, 0, 1)
    Image.fromarray(np.stack([np.clip(dist * 6, 0, 255), gaussian_filter(deep, 1) * 255, dist * 0], 2).astype(np.uint8)).save(os.path.join(out, 'lake.webp'), quality=88)
jobs = [threading.Thread(target=f, args=a) for f, a in ((ground, ('day', DAY, 4096)), (ground, ('night', NIGHT, 2048)), (lake, ()))]
if '--no-maps' not in sys.argv: [x.start() for x in jobs]; [x.join() for x in jobs]
old = os.path.join(out, 'downtown.bin'); os.path.exists(old) and os.remove(old)
print(n, 'quads', len(cells), 'groups; distant', len(FP), 'painted', int((FM >= 64).sum()), 'for Low', sum(c[4] for c in fcells), {f: round(os.path.getsize(os.path.join(out, f)) / 1e6, 2) for f in os.listdir(out)}, 'MB')
for k, v in (('day', day), ('night', night), ('Burj night', night[G == 0])): print(k, 'mean', v.mean().round(3), 'percentiles', np.percentile(v.max(2), [5, 25, 50, 75, 95, 99.5]).round(3))
