"""Quad builder and the things that stand in Downtown. Pure numpy: every shape is a list of quads with a material
and a seed (for glass: which room it is; above LIT the lights are on at night)."""
import numpy as np, math, random

MATS = [  # name, linear albedo
    ('sand', (.56, .46, .34)), ('sand2', (.64, .55, .42)), ('white', (.76, .74, .70)), ('conc', (.50, .48, .44)),
    ('stone', (.60, .52, .41)), ('stone2', (.47, .38, .29)), ('glassB', (.05, .09, .13)), ('glassG', (.05, .10, .10)),
    ('glassD', (.04, .05, .06)), ('glassS', (.10, .13, .16)), ('steel', (.52, .55, .58)), ('metal', (.09, .09, .10)),
    ('roof', (.48, .44, .38)), ('mallroof', (.62, .59, .53)), ('wood', (.20, .11, .06)), ('poolw', (.05, .40, .50)),
    ('green', (.055, .10, .03)), ('rail', (.36, .44, .45)), ('winO', (.05, .05, .055)), ('skylight', (.22, .28, .31)),
    ('lamp', (.8, .7, .5)), ('awning', (.55, .20, .12)), ('canvas', (.74, .69, .58)), ('trunk', (.22, .16, .10)),
    ('frond', (.10, .16, .045)), ('leaf', (.07, .13, .035)), ('paint', (.6, .6, .6)), ('carglass', (.03, .035, .04)),
    ('tyre', (.02, .02, .02)), ('head', (.8, .8, .8)), ('tail', (.4, .02, .02)), ('skin', (.35, .22, .15)),
    ('cloth', (.6, .6, .6)), ('cloth2', (.12, .12, .14)), ('g_base', (.52, .44, .34)), ('g_road', (.085, .085, .09)),
    ('g_kerb', (.55, .53, .49)), ('g_grass', (.085, .15, .04)), ('g_walk', (.46, .36, .26)), ('g_prom', (.60, .53, .43)),
    ('g_coping', (.66, .62, .55)), ('g_marks', (.72, .72, .70)), ('g_water', (.06, .30, .31)), ('g_pool', (.05, .36, .48)),
]
ID = {n: i for i, (n, _) in enumerate(MATS)}
ALB = np.array([c for _, c in MATS], np.float32)
LIT = 204
GLASS = [ID[k] for k in ('glassB', 'glassG', 'glassD', 'glassS', 'winO')]
A = np.asarray


class Quads:
    def __init__(self): self.P, self.M, self.S, self.count = [], [], [], 0
    def add(self, p, mat, seed=0):
        p = A(p, np.float32).reshape(-1, 4, 3); n = len(p)
        if not n: return
        self.count += n; self.P.append(p); self.M.append(np.full(n, ID[mat], np.uint8))
        self.S.append(np.broadcast_to(A(seed, np.int64) & 255, (n,)).astype(np.uint8) if np.ndim(seed) == 0 else A(seed).reshape(-1).astype(np.uint8))
    def done(self): return np.concatenate(self.P), np.concatenate(self.M), np.concatenate(self.S)


class Wall:
    """A vertical frame: u along the wall, z up, d outwards."""
    def __init__(s, q, a, b):
        s.q = q; s.a = A(a[:2], float); v = A(b[:2], float) - s.a; s.L = float(np.hypot(*v)); s.t = v / max(s.L, 1e-6); s.n = A((s.t[1], -s.t[0]))
    def pt(s, u, z, d):
        u, z, d = np.broadcast_arrays(A(u, float), A(z, float), A(d, float))
        return np.stack([s.a[0] + s.t[0] * u + s.n[0] * d, s.a[1] + s.t[1] * u + s.n[1] * d, z], -1)
    def box(s, u0, u1, z0, z1, d0, d1, faces, mat, seed=0):
        u0, u1, z0, z1, d0, d1 = np.broadcast_arrays(*[A(v, float) for v in (u0, u1, z0, z1, d0, d1)]); P = s.pt
        for f in faces:
            c = {'f': ((u0, z0, d1), (u1, z0, d1), (u1, z1, d1), (u0, z1, d1)), 't': ((u0, z1, d0), (u0, z1, d1), (u1, z1, d1), (u1, z1, d0)),
                 'b': ((u0, z0, d1), (u0, z0, d0), (u1, z0, d0), (u1, z0, d1)), 'l': ((u0, z0, d0), (u0, z0, d1), (u0, z1, d1), (u0, z1, d0)),
                 'r': ((u1, z0, d1), (u1, z0, d0), (u1, z1, d0), (u1, z1, d1)), 'k': ((u1, z0, d0), (u0, z0, d0), (u0, z1, d0), (u1, z1, d0))}[f]
            s.q.add(np.stack([P(*k) for k in c], -2), mat, seed if np.ndim(seed) == 0 else np.broadcast_to(seed, u0.shape))


def cuts(a, b, step):
    n = max(1, int(math.ceil((b - a) / step - .01))); e = np.linspace(a, b, n + 1); return e[:-1], e[1:]

def block(q, x, y, w, l, rot, z0, z1, mat, seed=0, top=True, topmat=None):
    """A free-standing box, w along rot, l across it."""
    c, s = math.cos(rot), math.sin(rot); r = [(x + c * a - s * b, y + s * a + c * b) for a, b in ((-w / 2, -l / 2), (w / 2, -l / 2), (w / 2, l / 2), (-w / 2, l / 2))]
    for i in range(4): W = Wall(q, r[i], r[(i + 1) % 4]); W.box(0, W.L, z0, z1, 0, 0, 'f', mat, seed)
    if top: q.add([[(*p, z1) for p in r]], topmat or mat, seed)

def circle(x, y, r, n, a0=0.): return [(x + r * math.cos(a0 + 2 * math.pi * i / n), y + r * math.sin(a0 + 2 * math.pi * i / n)) for i in range(n)]

def loft(q, rings, mat, seed=0, close=True):
    """rings: list of (n,3) loops, bottom to top."""
    R = A(rings, float); k = 1 if close else 0; nx = np.roll(R, -1, 1) if close else R[:, 1:]; R0 = R if close else R[:, :-1]
    q.add(np.stack([R0[:-1], nx[:-1], nx[1:], R0[1:]], -2), mat, seed)

def fan(q, ring, z, mat, seed=0):
    r = A(ring, float)[:, :2]; c = r.mean(0); n = np.roll(r, -1, 0); Z = lambda p: np.column_stack([p, np.full(len(p), z)])
    m = (r + n) / 2  # two rings, so shadows have something to fall on
    h = c + (r - c) * .5; hn = np.roll(h, -1, 0)
    q.add(np.stack([Z(h), Z(r), Z(n), Z(hn)], 1), mat, seed); q.add(np.stack([Z(np.repeat(c[None], len(r), 0)), Z(h), Z(hn), Z(hn)], 1), mat, seed)

def disc(q, x, y, r, z, mat, n=24): fan(q, circle(x, y, r, n), z, mat)

def resample(ring, n):
    r = A(ring, float); r = np.vstack([r, r[:1]]); s = np.r_[0, np.cumsum(np.hypot(*np.diff(r, axis=0).T))]; t = np.linspace(0, s[-1], n, endpoint=False)
    return np.column_stack([np.interp(t, s, r[:, 0]), np.interp(t, s, r[:, 1])])

def smooth(r, k):
    for _ in range(k): r = (np.roll(r, 1, 0) + 2 * r + np.roll(r, -1, 0)) / 4
    return r

def normals(r):
    t = np.roll(r, -1, 0) - np.roll(r, 1, 0); t /= np.maximum(np.hypot(*t.T), 1e-6)[:, None]; return np.column_stack([t[:, 1], -t[:, 0]])

def rooms(rng, nf, nb, group=3):
    """Seeds for a grid of windows, in runs of neighbouring rooms so lights come on by the flat, not by the pane."""
    g = rng.integers(0, 256, (nf, nb // group + 2)); off = rng.integers(0, group, nf)[:, None]
    return np.clip(np.take_along_axis(g, (np.arange(nb)[None] + off) // group, 1) + rng.integers(-5, 6, (nf, nb)), 0, 255)


def facade(q, a, b, z0, z1, rng, fh=3.6, bay=3.6, glass='glassB', frame='stone', pier=.7, pd=.5, sp=1.0, sd=.25, every=1, balc=None, bmat='white', ends=True):
    """Glazed wall with projecting floor bands and piers, and stacks of balconies. Glass sits on the wall line."""
    W = Wall(q, a, b); H = z1 - z0
    if H < 1 or W.L < .15: return
    if W.L < 1.3 or H < 2.5:
        s, e = cuts(z0, z1, 9); W.box(0, W.L, s, e, 0, pd, 'f', frame); return
    nf, nb = max(1, round(H / fh)), max(1, round(W.L / bay)); fz = z0 + np.arange(nf) * H / nf; bu = np.arange(nb) * W.L / nb; f, w = H / nf, W.L / nb
    Z, U = np.meshgrid(fz, bu, indexing='ij')
    W.box(U, U + w, Z + (sp if sp < f * .7 else 0), Z + f, 0, 0, 'f', glass, rooms(rng, nf, nb))
    if sp:
        s, e = cuts(-sd if ends else 0, W.L + (sd if ends else 0), 7.5); Z2, S2 = np.meshgrid(fz, s, indexing='ij'); E2 = np.broadcast_to(e, Z2.shape)
        W.box(S2, E2, Z2, Z2 + sp, 0, sd, 'ftb', frame)
    if pier:
        s, e = cuts(z0, z1, f * 4); pu = np.arange(0, nb + 1, every) * w; Z3, U3 = np.meshgrid(s, pu, indexing='ij'); E3 = np.broadcast_to(e[:, None], Z3.shape)
        W.box(np.clip(U3 - pier / 2, -pd, W.L), np.clip(U3 + pier / 2, 0, W.L + pd), Z3, E3, 0, pd, 'flr', frame)
    if balc and W.L > 7 and nf > 3:
        depth, on, off = balc; col = [i for i in range(nb) if (i % (on + off)) < on and i + 1 <= nb]
        runs = [];
        for i in col:
            if runs and runs[-1][1] == i: runs[-1][1] = i + 1
            else: runs.append([i, i + 1])
        fl = fz[1:]
        for i, j in runs:
            u0, u1 = i * w + pier / 2, j * w - pier / 2; m = (u0 + u1) / 2
            W.box(u0, u1, fl - .12, fl + .14, 0, depth, 'ftblr', bmat); W.box(u0, u1, fl + .14, fl + 1.15, 0, depth, 'flrk', 'rail' if bmat == 'white' else bmat)

def parapet(q, ring, z, h=1.1, mat='stone', w=.35):
    r = A(ring, float); W = Walls(q, [np.vstack([r, r[:1]])], 8, .1); W.box(0, W.L, z, z + h, -w, 0, 'ftk', mat)

def sculpt(q, fn, z0, z1, rng, fh=3.7, glass='glassB', band='white', bal=lambda z, a, i: .5, rail=None, sill=0., fin=None, th=.32):
    """A tower whose outline changes with height: fn(z) -> (n,2) loop. Slabs project by bal(z, angle, i)."""
    nf = max(1, round((z1 - z0) / fh)); zs = np.linspace(z0, z1, nf + 1); R = [A(fn(z), float) for z in zs]; n = len(R[0]); seed = rooms(rng, nf, n, 2)
    Z = lambda p, z: np.column_stack([p, np.full(len(p), z)]); nx = lambda p: np.roll(p, -1, 0)
    for k in range(nf):
        a, b = R[k], R[k + 1]; z, zt = zs[k], zs[k + 1]
        keep = np.hypot(*(nx(a) - a).T) > .05
        g0 = Z(a, z + th / 2); g1 = Z(b, zt - th / 2)
        q.add(np.stack([g0, nx(g0), nx(g1), g1], 1)[keep], glass, seed[k][keep])
        ang = np.arctan2(*(a - a.mean(0)).T[::-1]); d = np.broadcast_to(bal(z, ang, np.arange(n)), (n,)); o = a + normals(a) * d[:, None]; in_ = a - normals(a) * .3
        lo, hi = z - th / 2, z + th / 2
        for p in ([Z(o, lo), nx(Z(o, lo)), nx(Z(o, hi)), Z(o, hi)], [Z(in_, hi), Z(o, hi), nx(Z(o, hi)), nx(Z(in_, hi))], [Z(o, lo), Z(in_, lo), nx(Z(in_, lo)), nx(Z(o, lo))]): q.add(np.stack(p, 1)[keep], band)
        if rail:
            m = keep & (np.minimum(d, nx(d)) > .9)
            if m.any(): q.add(np.stack([Z(o, hi), nx(Z(o, hi)), nx(Z(o, hi + 1.05)), Z(o, hi + 1.05)], 1)[m], rail); q.add(np.stack([nx(Z(o, hi)), Z(o, hi), Z(o, hi + 1.05), nx(Z(o, hi + 1.05))], 1)[m], rail)
    if fin:
        mat, every, depth, wd = fin
        for k in range(0, nf, 3):
            k2 = min(nf, k + 3); a, b = R[k], R[k2]; na, nb = normals(a), normals(b); i = np.arange(0, n, every); ta = np.column_stack([-na[:, 1], na[:, 0]]) * wd / 2; tb = np.column_stack([-nb[:, 1], nb[:, 0]]) * wd / 2
            P = lambda r, nn, t, d, s, z: Z(r[i] + nn[i] * d + t[i] * s, z)
            z, zt = zs[k], zs[k2]
            q.add(np.stack([P(a, na, ta, depth, -1, z), P(a, na, ta, depth, 1, z), P(b, nb, tb, depth, 1, zt), P(b, nb, tb, depth, -1, zt)], 1), mat)
            q.add(np.stack([P(a, na, ta, 0, -1, z), P(a, na, ta, depth, -1, z), P(b, nb, tb, depth, -1, zt), P(b, nb, tb, 0, -1, zt)], 1), mat)
            q.add(np.stack([P(a, na, ta, depth, 1, z), P(a, na, ta, 0, 1, z), P(b, nb, tb, 0, 1, zt), P(b, nb, tb, depth, 1, zt)], 1), mat)
    return R[-1]

def mast(q, x, y, r0, r1, z0, z1, mat='steel', n=6, seg=3):
    loft(q, [[(*p, z) for p in circle(x, y, r0 + (r1 - r0) * k / seg, n)] for k, z in enumerate(np.linspace(z0, z1, seg + 1))], mat)

def plant(q, rng, cells, z, share, mat='conc'):
    """Roof machinery on some of the roof cells."""
    for c in cells:
        if len(c) != 8 or rng.random() > share: continue
        x, y = (c[0] + c[4]) / 2, (c[1] + c[5]) / 2; s = c[2] - c[0]; w, l, h = rng.uniform(.4, .8) * s, rng.uniform(.35, .7) * s, rng.uniform(1, 2.4)
        block(q, x, y, w, l, 0, z + .25, z + .25 + h, mat)
        if rng.random() < .5: disc(q, x, y, min(w, l) * .36, z + .3 + h, 'metal', 8)

def dome(q, x, y, r, z, h, mat='skylight', n=24, m=5, rib='white'):
    R = [[(*p, z + h * math.sin(math.pi / 2 * k / m)) for p in circle(x, y, max(.05, r * math.cos(math.pi / 2 * k / m)), n)] for k in range(m + 1)]
    loft(q, R, mat, 200)
    for i in range(0, n, 2):
        a = 2 * math.pi * i / n; c, s = math.cos(a), math.sin(a)
        for k in range(m):
            p0, p1 = [(max(.05, r * math.cos(math.pi / 2 * j / m)) + .12, z + h * math.sin(math.pi / 2 * j / m) + .12) for j in (k, k + 1)]
            q.add([[(x + c * p0[0] + s * .18, y + s * p0[0] - c * .18, p0[1]), (x + c * p0[0] - s * .18, y + s * p0[0] + c * .18, p0[1]), (x + c * p1[0] - s * .18, y + s * p1[0] + c * .18, p1[1]), (x + c * p1[0] + s * .18, y + s * p1[0] - c * .18, p1[1])]], rib)

def outward(p, c):
    """Turn quads so they face away from the points c."""
    p = A(p, float); n = np.cross(p[..., 2, :] - p[..., 0, :], p[..., 3, :] - p[..., 1, :]); f = (n * (p.mean(-2) - c)).sum(-1) < 0; p[f] = p[f][:, ::-1]; return p

def vault(q, line, w, z, h, mat='skylight', rib='white', step=4.):
    """A ribbed barrel skylight along a line."""
    p = A(line, float); s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]; n = max(2, int(s[-1] / step)); t = np.linspace(0, s[-1], n + 1)
    c = np.column_stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])]); d = np.gradient(c, axis=0); d /= np.hypot(*d.T)[:, None]; nn = np.column_stack([-d[:, 1], d[:, 0]])
    m = 6; a = np.linspace(0, math.pi, m + 1)
    def grid(c, nn, r, dz): return np.stack([np.column_stack([c + nn * (-r * math.cos(k)), np.full(len(c), z + 1.2 + dz + h * math.sin(k))]) for k in a], 1)
    G = grid(c, nn, w / 2, 0); base = np.column_stack([(c[:-1] + c[1:]) / 2, np.full(n, z)])[:, None]; q.add(outward(np.stack([G[:-1, :-1], G[1:, :-1], G[1:, 1:], G[:-1, 1:]], -2), base), mat, 205)
    for sgn in (-1, 1):
        e = c + nn * sgn * (w / 2 + .3)
        for i in range(n):
            u, v = (e[i], e[i + 1]) if sgn < 0 else (e[i + 1], e[i]); W = Wall(q, u, v); W.box(0, W.L, z, z + 1.3, -.6, 0, 'ft', 'white')
    for i in range(n + 1):
        g0 = grid(c[i:i + 1] - d[i] * .2, nn[i:i + 1], w / 2 + .12, .12)[0]; g1 = grid(c[i:i + 1] + d[i] * .2, nn[i:i + 1], w / 2 + .12, .12)[0]
        q.add(outward(np.stack([g0[:-1], g1[:-1], g1[1:], g0[1:]], 1), np.append(c[i], z)), rib)
    for i, sg in ((0, 1), (n, -1)):
        k = G[i]; mid = np.append(c[i], z + 1.2); f = np.stack([np.repeat(mid[None], m, 0), k[:-1], k[1:], k[1:]], 1); q.add(outward(f, np.append(c[i] + d[i] * sg, z)), 'glassD', 210)


# ---- small things, drawn many times: built once around the origin, facing +x ----
def tube(q, pts, r, mat, n=5, seed=0):
    p = A(pts, float); R = []
    for i, c in enumerate(p):
        d = p[min(i + 1, len(p) - 1)] - p[max(i - 1, 0)]; d /= np.linalg.norm(d); u = np.cross(d, (0, 1, 0) if abs(d[1]) < .9 else (1, 0, 0)); u /= np.linalg.norm(u); v = np.cross(d, u); rr = r[i] if np.ndim(r) else r
        R.append([c + rr * (math.cos(2 * math.pi * k / n) * u + math.sin(2 * math.pi * k / n) * v) for k in range(n)])
    loft(q, R, mat, seed)

def palm(seed, h=8.5, nfr=24, segs=4):
    """segs=2 is the far copy: half the fronds, twice as wide."""
    q, r = Quads(), random.Random(seed); lean = r.uniform(.2, .7)
    tube(q, [(lean * (k / 4) ** 2, 0, h * k / 4) for k in range(5)], [.27, .2, .18, .18, .24], 'trunk', 6) if segs == 4 else tube(q, [(0, 0, 0), (lean, 0, h)], [.24, .2], 'trunk', 4)
    for i in range(nfr):
        a = 2.399 * i + r.uniform(-.2, .2); up = 1.2 - 1.75 * i / nfr; L = r.uniform(2.9, 3.6); p = A((lean, 0, h)); d0 = up; pts = [p]
        for k in range(4): e = d0 - .42 * k * (1.15 - .15 * k / 4); p = p + A((math.cos(a) * math.cos(e), math.sin(a) * math.cos(e), math.sin(e))) * L / 4; pts.append(p)
        s = A((-math.sin(a), math.cos(a), 0)); wd = [.10, .50, .58, .42, .06]
        if segs == 2:
            if i % 2: continue
            for sg in (1, -1):
                for k in (0, 2): o = lambda j, w: pts[j] + s * sg * w - A((0, 0, .34)) * w; q.add([[pts[k], o(k, .85 if k else .1), o(k + 2, .1 if k else .85), pts[k + 2]]], 'frond', k)
            continue
        for sg in (1, -1):
            for k in range(4):
                o = lambda j: pts[j] + s * sg * wd[j] - A((0, 0, .34)) * wd[j]
                q.add([[pts[k], o(k), o(k + 1), pts[k + 1]]], 'frond', k)
    return q.done()

def tree(seed):
    """A street tree: trunk, limbs, and a crown of leaf cards. The shader cuts each card into leaves."""
    q, r = Quads(), random.Random(seed); tube(q, [(0, 0, 0), (.08, 0, 1.2), (0, .08, 2.3)], [.17, .13, .10], 'trunk', 6)
    lobes = [(r.uniform(-1.1, 1.1), r.uniform(-1.1, 1.1), r.uniform(3.0, 4.6), r.uniform(1.0, 1.5)) for _ in range(5)]
    for x, y, z, _ in lobes: tube(q, [(0, .08, 2.2), (x * .5, y * .5, z - .7), (x, y, z)], [.08, .05, .02], 'trunk', 4)
    for x, y, z, R in lobes:
        for _ in range(26):
            u, a = r.uniform(-1, 1), r.uniform(0, 2 * math.pi); k = R * r.uniform(.55, 1.05); d = np.array([math.cos(a) * math.sqrt(1 - u * u), math.sin(a) * math.sqrt(1 - u * u), u])
            c = np.array([x, y, z]) + d * k * np.array([1, 1, .8]); n = d + np.array([r.uniform(-.8, .8) for _ in range(3)]); n /= np.linalg.norm(n)
            e = np.cross(n, [0, 0, 1.]); e /= np.linalg.norm(e) + 1e-9; f = np.cross(n, e); h = r.uniform(.42, .62)
            q.add([[tuple(c - e * h - f * h), tuple(c + e * h - f * h), tuple(c + e * h + f * h), tuple(c - e * h + f * h)]], 'leaf')
    return q.done()

def carfar(kind):
    q = Quads(); L, H, cab = [(4.5, 1.42, (-1.75, -1.0, .55, 1.25)), (4.75, 1.78, (-2.2, -1.9, .6, 1.25)), (4.6, 1.5, (-1.9, -1.3, .5, 1.3))][kind]; w = .9; y = [-w, w]; sh = H * .58
    prof = [(-L / 2, .3), (L / 2, .3), (L / 2 + .02, .55), (L / 2 - .25, sh - .08), (cab[3], sh), (cab[0], sh + .02), (-L / 2 - .02, sh - .05)]
    for i in range(len(prof)): (x0, z0), (x1, z1) = prof[i], prof[(i + 1) % len(prof)]; q.add([[(x0, w, z0), (x0, -w, z0), (x1, -w, z1), (x1, w, z1)]][0:1], 'paint') if i else None
    for s in (-1, 1):
        f = [[(-L / 2, s * w, .3), (L / 2, s * w, .3), (L / 2 - .25, s * w, sh - .08), (-L / 2, s * w, sh - .05)]]; q.add(f if s < 0 else [f[0][::-1]], 'paint')
        c = [[(cab[0], s * w, sh), (cab[3], s * w, sh), (cab[2], s * w * .78, H), (cab[1], s * w * .78, H)]]; q.add(c if s < 0 else [c[0][::-1]], 'carglass')
    q.add([[(cab[3], -w, sh), (cab[3], w, sh), (cab[2], w * .78, H), (cab[2], -w * .78, H)], [(cab[0], w, sh), (cab[0], -w, sh), (cab[1], -w * .78, H), (cab[1], w * .78, H)]], 'carglass')
    q.add([[(cab[1], -w * .78, H), (cab[2], -w * .78, H), (cab[2], w * .78, H), (cab[1], w * .78, H)]], 'paint')
    for x in (-L * .3, L * .31):
        for s in (-1, 1):
            r = [(x + .33 * math.cos(a), s * (w + .02), .33 + .33 * math.sin(a)) for a in [2 * math.pi * k / 8 for k in range(8)]]
            for k in range(0, 8, 2): f = [(x, s * (w + .02), .33), r[k], r[k + 1], r[(k + 2) % 8]]; q.add([f if s < 0 else f[::-1]], 'tyre')
    for s in (-1, 1):
        yy = sorted((s * .5, s * .84)); q.add([[(L / 2 + .04, yy[0], .55), (L / 2 + .04, yy[1], .55), (L / 2 - .08, yy[1], .72), (L / 2 - .08, yy[0], .72)]], 'head'); q.add([[(-L / 2 - .04, yy[1], .6), (-L / 2 - .04, yy[0], .6), (-L / 2 - .04, yy[0], .78), (-L / 2 - .04, yy[1], .78)]], 'tail')
    return q.done()

def car(kind):
    """Saloon, large SUV or hatchback: bevelled body, glasshouse with pillars, wheels in dark arches."""
    q = Quads(); L, H, wh, cab = [(4.75, 1.45, .33, (-1.95, -1.25, .35, 1.2)), (4.95, 1.86, .39, (-2.3, -2.05, .45, 1.15)), (4.2, 1.52, .32, (-1.95, -1.55, .3, 1.15))][kind]; w = .92; sh = H * .60; h = L / 2
    top = [(-h, .62), (-h + .03, sh - .10), (-h + .16, sh - .02), (cab[0], sh), (0, sh + .01), (cab[3], sh), (h - .55, sh - .09), (h - .14, sh - .20), (h, .60)]; low = [(x * .985, .26 if 0 < i < 8 else .40) for i, (x, _) in enumerate(top)]
    loop = top + low[::-1]; m = (0, .55)
    def ring(y, k): return [(m[0] + (x - m[0]) * (1 - .02 * k), y, m[1] + (z - m[1]) * (1 - .10 * k)) for x, z in loop]
    R = [ring(-w, 1), ring(-w + .09, 0), ring(w - .09, 0), ring(w, 1)]
    for a, b in zip(R, R[1:]): q.add([[a[i], a[i + 1], b[i + 1], b[i]] for i in range(len(loop) - 1)], 'paint')
    for e in (R[0], R[3]): q.add([[e[i], e[i + 1], e[-2 - i], e[-1 - i]] for i in range(8)], 'paint')
    def deck(z, ins, k): x0, x1 = cab[0] + (cab[1] - cab[0]) * k, cab[3] + (cab[2] - cab[3]) * k; y = w - ins; return [(x0, -y * .9, z), (x0 + .12, -y, z), ((x0 + x1) / 2, -y, z), (x1 - .15, -y, z), (x1, -y * .86, z), (x1, y * .86, z), (x1 - .15, y, z), ((x0 + x1) / 2, y, z), (x0 + .12, y, z), (x0, y * .9, z)]
    A, B, C = deck(sh - .01, .06, 0), deck(H - .07, .20, .92), deck(H, .30, 1.06); n = len(A)
    for i in range(n): j = (i + 1) % n; q.add([[A[i], A[j], B[j], B[i]]], 'carglass'); q.add([[B[i], B[j], C[j], C[i]]], 'paint')
    q.add([[C[0], C[1], C[8], C[9]], [C[1], C[2], C[7], C[8]], [C[2], C[3], C[6], C[7]], [C[3], C[4], C[5], C[6]]], 'paint')
    for i in (1, 2, 3, 6, 7, 8):
        s = -1 if i < 5 else 1; q.add([[(A[i][0] - .035, A[i][1] + s * .012, A[i][2]), (A[i][0] + .035, A[i][1] + s * .012, A[i][2]), (B[i][0] + .03, B[i][1] + s * .012, B[i][2]), (B[i][0] - .03, B[i][1] + s * .012, B[i][2])]], 'paint' if i not in (2, 7) else 'tyre')
    for x in (-L * .29, L * .305):
        for s in (-1, 1):
            for r, y, z, mat in ((wh + .07, .004, wh + .02, 'tyre'), (wh, .03, wh, 'tyre'), (wh * .66, .045, wh, 'metal'), (wh * .22, .05, wh, 'tyre')):
                c = [(x + r * math.cos(a), s * (w + y), z + r * math.sin(a)) for a in [2 * math.pi * k / 12 for k in range(12)]]
                q.add([[c[i], c[i + 1], c[10 - i], c[11 - i]] for i in range(5)], mat)
    for s in (-1, 1):
        q.add([[(-L * .2, s * (w + .006), .30), (L * .21, s * (w + .006), .30), (L * .21, s * (w + .006), .40), (-L * .2, s * (w + .006), .40)]], 'tyre')
        q.add([[(h + .012, s * .50, .62), (h - .05, s * .86, .62), (h - .13, s * .86, sh - .22), (h - .10, s * .50, sh - .22)]], 'head'); q.add([[(-h - .012, s * .46, .70), (-h + .0, s * .87, .70), (-h + .025, s * .87, sh - .13), (-h + .01, s * .46, sh - .13)]], 'tail')
        q.add([[(cab[3] - .25, s * (w + .02), sh + .02), (cab[3] - .12, s * (w + .16), sh + .02), (cab[3] - .12, s * (w + .16), sh + .15), (cab[3] - .25, s * (w + .02), sh + .15)]], 'paint')
    q.add([[(h + .004, -.46, .42), (h + .004, .46, .42), (h - .02, .46, .60), (h - .02, -.46, .60)], [(-h - .004, -.8, .30), (-h - .004, .8, .30), (-h - .004, .8, .46), (-h - .004, -.8, .46)]], 'tyre')
    return q.done()

def person(kind):
    q = Quads(); robe = kind in (1, 2); top = 'cloth2' if kind == 2 else 'cloth'
    if robe: tube(q, [(0, 0, .02), (0, 0, .8), (0, 0, 1.42), (0, 0, 1.5)], [.25, .19, .21, .06], top, 7)
    else:
        for s in (-1, 1): tube(q, [(s * .12, s * .09, .02), (0, s * .09, .85)], [.07, .1], 'cloth2', 5)
        tube(q, [(0, 0, .82), (0, 0, 1.4), (0, 0, 1.5)], [.17, .21, .06], top, 7)
    for s in (-1, 1): tube(q, [(0, s * .22, 1.4), (.06 * s, s * .28, .85)], [.06, .045], top, 4)
    tube(q, [(0, 0, 1.48), (0, 0, 1.56), (0, 0, 1.68), (0, 0, 1.76)], [.05, .1, .105, .03], 'skin' if kind != 2 else 'cloth2', 6)
    return q.done()

def streetlamp():
    q = Quads(); tube(q, [(0, 0, 0), (0, 0, 8.6), (.3, 0, 9.4), (1.8, 0, 9.7)], [.13, .08, .06, .05], 'metal', 5); block(q, 1.9, 0, .9, .32, 0, 9.58, 9.72, 'metal'); q.add([[(1.45, .16, 9.57), (2.35, .16, 9.57), (2.35, -.16, 9.57), (1.45, -.16, 9.57)]], 'lamp'); return q.done()

def lantern():
    q = Quads(); tube(q, [(0, 0, 0), (0, 0, .5), (0, 0, 3.6)], [.14, .07, .05], 'metal', 5); block(q, 0, 0, .34, .34, 0, 3.6, 4.15, 'lamp', top=False); block(q, 0, 0, .5, .5, 0, 4.15, 4.25, 'metal'); return q.done()

def benchm():
    q = Quads(); block(q, 0, 0, .5, 1.9, 0, .38, .47, 'wood')
    for y in (-.7, .7): block(q, 0, y, .42, .14, 0, 0, .38, 'conc')
    block(q, 0, 1.75, .9, .9, 0, 0, .6, 'white', top=False); loft(q, [[(*p, z) for p in circle(0, 1.75, r, 6)] for r, z in ((.42, .55), (.6, .95), (.05, 1.3))], 'leaf'); return q.done()

def bollardm():
    q = Quads(); tube(q, [(0, 0, 0), (0, 0, .85)], [.08, .07], 'metal', 6); disc(q, 0, 0, .07, .85, 'metal', 6); return q.done()

def cafe():
    q = Quads(); tube(q, [(0, 0, 0), (0, 0, 2.6)], [.04, .03], 'metal', 4); loft(q, [[(*p, z) for p in circle(0, 0, r, 8, .39)] for r, z in ((1.7, 2.15), (1.68, 2.3), (.05, 2.95))], 'canvas'); disc(q, 0, 0, .5, .74, 'wood', 8)
    for k in range(4): a = k * math.pi / 2 + .5; x, y = .95 * math.cos(a), .95 * math.sin(a); block(q, x, y, .42, .42, a, .0, .45, 'wood'); block(q, x * 1.2, y * 1.2, .06, .42, a, .45, .9, 'wood')
    return q.done()
def inside(ring, x, y):
    """Point in polygon, even-odd."""
    c = False; j = len(ring) - 1
    for i in range(len(ring)):
        (a, b), (d, e) = ring[i], ring[j]
        if (b > y) != (e > y) and x < (d - a) * (y - b) / (e - b) + a: c = not c
        j = i
    return c


class Walls(Wall):
    """Many short walls at once: the same box on every segment of some polylines, cut to at most `step` long."""
    def __init__(s, q, lines, step=8., least=.05):
        A0, B0 = [], []
        for l in lines:
            l = A(l, float)[:, :2]; a, b = l[:-1], l[1:]; L = np.hypot(*(b - a).T); n = np.maximum(1, np.ceil(L / step)).astype(int); n[L < least] = 0
            i = np.repeat(np.arange(len(a)), n); k = np.concatenate([np.arange(m) for m in n]) if len(n) else np.zeros(0); f0, f1 = (k / n[i])[:, None], ((k + 1) / n[i])[:, None]
            A0.append(a[i] + (b - a)[i] * f0); B0.append(a[i] + (b - a)[i] * f1)
        s.q = q; s.a = np.concatenate(A0); v = np.concatenate(B0) - s.a; s.L = np.maximum(np.hypot(*v.T), 1e-6); s.t = v / s.L[:, None]; s.n = np.column_stack([s.t[:, 1], -s.t[:, 0]])
    def pt(s, u, z, d):
        N = len(s.a); u, z, d = [np.broadcast_to(A(v, float), (N,)) for v in (u, z, d)]
        return np.column_stack([s.a[:, 0] + s.t[:, 0] * u + s.n[:, 0] * d, s.a[:, 1] + s.t[:, 1] * u + s.n[:, 1] * d, z])
