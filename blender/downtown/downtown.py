"""Downtown Dubai, about 990 x 800 m around Burj Khalifa, built as real geometry from the site plan.
build(plan) -> tall/detail quads, flat quads (ground and big roofs, lit by a top-down map), instances and lamps."""
import numpy as np, math, random
from shapes import *

def ringwall(m): return [e for r in m['edges'] for e in r]
def outer(m): return [(e[0], e[1]) for e in m['edges'][0]]
REGION = [0, 0, 0, 0]
def cellf(cells, z):
    """The ground and big roofs are lit from a map, so their size is free; past its edge they are lit at their corners and stay small."""
    x0, y0, x1, y1 = REGION; i = [x0 <= min(c[::2]) and max(c[::2]) <= x1 and y0 <= min(c[1::2]) and max(c[1::2]) <= y1 for c in cells]
    return cellq([c for c, k in zip(cells, i) if k], z, 12) + cellq([c for c, k in zip(cells, i) if not k], z, 5)
def cellq(cells, z, most=4):
    if PAINT[0] or most > 4:  # (most 5: outside the map, at most 2 by 2)
        most = 2 if most == 5 else most  # the distant copy: neighbouring squares become one, up to four by four
        full = sorted({(c[1], c[0], c[2] - c[0]) for c in cells if len(c) == 8}); rest = [c for c in cells if len(c) != 8]; have = {(round(x, 2), round(y, 2)) for y, x, _ in full}
        for y, x, w in full:
            k = lambda i, j: (round(x + i * w, 2), round(y + j * w, 2))
            if k(0, 0) not in have: continue
            n = 1
            while n < most and k(n, 0) in have: n += 1
            m = 1
            while m < most and all(k(i, m) in have for i in range(n)): m += 1
            have -= {k(i, j) for i in range(n) for j in range(m)}; rest.append([x, y, x + n * w, y, x + n * w, y + m * w, x, y + m * w])
        cells = rest
    return [[(c[0], c[1], z), (c[2], c[3], z), (c[4], c[5], z), ((c[6], c[7], z) if len(c) == 8 else (c[4], c[5], z))] for c in cells]
def off(m, k): return m['off'].get(str(k)) or m['off'].get(k)

def tier(q, rng, ring, z0, z1, crown=True, **k):
    n = len(ring)
    for i in range(n): facade(q, ring[i], ring[(i + 1) % n], z0, z1, rng, **k)
    fan(q, ring, z1, 'roof'); parapet(q, ring, z1, 1.2, k.get('frame', 'stone'))

def stone_tower(q, rng, m, lights, k):
    """Burj Residences and their neighbours: stone frames, glazed bays, balcony stacks, stepped crown with a lantern."""
    h = m['h']; st = dict(fh=3.7, bay=3.5, glass=('glassB', 'glassG', 'glassB')[k % 3], frame=('stone', 'sand2', 'stone')[k % 3], pier=.8, pd=.55, sp=.9, sd=.3, balc=(1.7, 2, 2))
    z1, z2 = h * .80, h * .91; r1, r2, r3 = off(m, -2.5), off(m, -5), off(m, -8)
    for a in ringwall(m):
        zb = a[4]; facade(q, a[:2], a[2:4], zb, min(zb + 9, z1), rng, fh=4.5, bay=5.2, glass='glassD', frame='conc', pier=1.3, pd=.8, sp=.8, sd=.7); facade(q, a[:2], a[2:4], zb + 9, z1, rng, **st)
    ring = outer(m); fan(q, ring, z1, 'roof'); parapet(q, ring, z1, 1.3, st['frame'])
    for i in range(0, len(ring)):  # cornice
        W = Wall(q, ring[i], ring[(i + 1) % len(ring)]); s, e = cuts(-1, W.L + 1, 8); W.box(s, e, z1 - 1.2, z1 - .4, 0, 1.2, 'ftb', st['frame'])
    top = z1
    if r1: tier(q, rng, r1, z1, z2, **{**st, 'balc': None}); top = z2
    if r2: tier(q, rng, r2, z2, h - 4, **{**st, 'balc': None, 'bay': 3, 'pier': 1.1}); top = h - 4
    if r3 and len(r3) > 2:  # open lantern: columns, a ring beam, a hipped cap and a mast
        for i in range(len(r3)):
            W = Wall(q, r3[i], r3[(i + 1) % len(r3)]); n = max(1, int(W.L / 2.6)); u = np.linspace(0, W.L, n + 1); W.box(u - .4, u + .4, top, h + 3, -.8, 0, 'flrk', st['frame']); s, e = cuts(-.8, W.L + .8, 8); W.box(s, e, h + 3, h + 4.4, -1, .8, 'ftbk', st['frame'])
        c = np.mean(r3, 0); loft(q, [[(*(c + (A(p) - c) * s), z) for p in r3] for s, z in ((1.05, h + 4.4), (.55, h + 7.5), (.08, h + 9))], 'conc'); mast(q, *c, .35, .08, h + 9, h + 21)
        lights.append((*c, top + 1.2, 900, 'crown')); lights.append((*c, h + 1, 700, 'crown'))
    for i in range(0, len(ring), 3): W = Wall(q, ring[i], ring[(i + 1) % len(ring)]); p = W.pt(W.L / 2, z1 + 1.5, -1.2); lights.append((*p, 260, 'crown'))

def lobby(q, rng, flat, m, r, z, glass='glassD'):
    """A tall glazed ground floor with columns, a canopy, and paving out to the mapped footprint."""
    if any(e[4] > 1 for e in ringwall(m)): return  # it stands on a podium
    sculpt(q, lambda _: r, .15, z, rng, (z - .15) / 2, glass, 'white', lambda z, a, i: .4, fin=('stone', 3, .8, .9)); R = squeeze(r, 1.0); n = normals(R); o = R + n * 3.2; k = len(R)
    for a, b in ((z - .6, z - .1),): loft(q, [[(*p, h) for p in o] for h in (a, b)], 'white'); q.add([[(*o[i], b), (*o[(i + 1) % k], b), (*R[(i + 1) % k], b), (*R[i], b)] for i in range(k)], 'white'); q.add([[(*o[(i + 1) % k], a), (*o[i], a), (*R[i], a), (*R[(i + 1) % k], a)] for i in range(k)], 'white')
    flat.add(cellf(m['roof'], .14), 'g_base')

def loops(m, n, k=2, rect=None):
    r = resample(outer(m), n) if rect is None else rect
    return smooth(r, k)

def rounded(m, n, p=3.2):
    """A superellipse on the footprint's own axes, for towers the map only knows as a rectangle."""
    r = resample(outer(m), 200); c = r.mean(0); w, v = np.linalg.eigh(np.cov((r - c).T)); ax, ay = v[:, 1], v[:, 0]; ex, ey = np.abs((r - c) @ ax).max(), np.abs((r - c) @ ay).max()
    t = np.linspace(0, 2 * np.pi, n, endpoint=False); s = lambda x: np.sign(x) * np.abs(x) ** (2 / p); o = c + np.outer(ex * s(np.cos(t)), ax) + np.outer(ey * s(np.sin(t)), ay)
    a = (o[:, 0] * np.roll(o[:, 1], -1) - np.roll(o[:, 0], -1) * o[:, 1]).sum(); o = o if a > 0 else o[::-1]
    return resample(o, n)

def squeeze(r, k): c = r.mean(0); return c + (r - c) * k

def cap(q, r, z, lights, mat='roof', wall='white'):
    fan(q, r, z, mat); parapet(q, r, z, 1.6, wall); c = r.mean(0); r2 = squeeze(r, .55); loft(q, [[(*p, z) for p in r2], [(*p, z + 5) for p in r2]], 'conc'); fan(q, r2, z + 5, 'roof')
    for i in range(0, len(r), max(1, len(r) // 6)): p = squeeze(r, .88)[i]; lights.append((*p, z + 1, 220, 'crown'))

def address(q, rng, m, lights):
    """The Address Downtown: a curved shaft that climbs in steps to a sail crown with two masts."""
    b = loops(m, 56, 2); c = b.mean(0); _, v = np.linalg.eigh(np.cov((b - c).T)); ax = v[:, 1]; ax = ax if ax[1] > 0 else -ax; s = (b - c) @ ax; L = np.abs(s).max(); side = A((-ax[1], ax[0]))
    H = 256
    def lim(z):
        f = 1.0 if z < 150 else [.84, .70, .56, .42, .30][min(4, int((z - 150) // 22))]
        return f
    def ring(z):
        z = min(z, H - .01); f = lim(z); t = np.minimum(s, L * (2 * f - 1) if f < 1 else L); n = b + np.outer(t - s, ax); w = 1 - .10 * z / H; return c + np.outer((n - c) @ ax, ax) + np.outer(((n - c) @ side) * w, side)
    zs = [14, 150, 172, 194, 216, 238, H]
    for z0, z1 in zip(zs, zs[1:]):
        sculpt(q, lambda z, a=z0: ring(a + .1 if z > a else a + .1), z0, z1, rng, 3.6, 'glassB', 'white', lambda z, a, i: 1.0 + .75 * (np.sin(i * .9) > -.2), 'rail')
        r = ring(z0 + .1); cap(q, r, z1, lights)
    # the crown: a tall curved blade along the low side, swept up to the masts
    for sd in (-1, 1):
        for k in range(22):
            f0, f1 = k / 22, (k + 1) / 22; P = lambda f: c + ax * L * (.98 - 1.72 * f) + side * sd * (6.2 - 1.6 * f); zt = lambda f: 158 + 134 * math.sin(f * math.pi / 2) ** .85; u, w = P(f0), P(f1); z0, z1 = zt(f0), zt(f1)
            q.add([[(*u, z0 - 5), (*w, z1 - 5), (*w, z1), (*u, z0)][::sd]], 'white'); i = side * sd * -1.1
            q.add([[(*(u + i), z0 - 5), (*(w + i), z1 - 5), (*(w + i), z1), (*(u + i), z0)][::-sd]], 'white'); q.add([[(*u, z0), (*w, z1), (*(w + i), z1), (*(u + i), z0)][::-sd]], 'white')
            if sd > 0 and k > 2: v0, v1 = P(f0) - side * 2 * (6.2 - 1.6 * f0), P(f1) - side * 2 * (6.2 - 1.6 * f1); q.add([[(*u, z0 - .6), (*w, z1 - .6), (*v1, z1 - .6), (*v0, z0 - .6)], [(*v0, z0 - .7), (*v1, z1 - .7), (*w, z1 - .7), (*u, z0 - .7)]], 'white')
            if k % 2 == 0 and f0 > .2: g = u; block(q, *g, .5, .5, 0, max(150, z0 - 34), z0 - 4, 'white', top=False)
    for sd in (-1, 1): p = c - ax * L * .74 + side * sd * 4.4; mast(q, *p, .9, .12, H - 4, 306)
    for k in range(9): p = c + ax * L * (.8 - 1.5 * k / 9); lights.append((*p, 156 + 100 * k / 9 + 3, 700, 'crown'))

def primo(q, rng, flat, m, lights):
    b = loops(m, 52, 3); lobby(q, rng, flat, m, b, 12); f = lambda z: squeeze(b, 1 - .16 * max(0, (z - 200) / 156) ** 2)
    sculpt(q, f, 12, 318, rng, 3.8, 'glassD', 'white', lambda z, a, i: .55 + .55 * (np.sin(a * 2 + 1) > .3), 'rail', fin=('stone', 4, .8, .5)); r = f(318); cap(q, r, 318, lights)
    sculpt(q, lambda z: squeeze(b, .84 - .5 * ((z - 318) / 38) ** 2), 318, 354, rng, 6, 'glassB', 'white', lambda z, a, i: .3, fin=('white', 2, 1.4, .5)); fan(q, squeeze(b, .37), 354.1, 'roof'); lights += [(*b.mean(0), 322, 1500, 'crown')]

def wave(q, rng, flat, m, lights, ph):
    b = rounded(m, 48, 3.4); lobby(q, rng, flat, m, b, 12); h = m['h']
    sculpt(q, lambda z: b, 12, h, rng, 3.6, 'glassB', 'white', lambda z, a, i: 1.45 + 1.15 * np.sin(z * .042 + i * .26 + ph), 'rail'); cap(q, b, h, lights)
    mast(q, *b.mean(0), .5, .1, h + 5, h + 26)

def curve(q, rng, flat, m, lights):
    b = loops(m, 48, 2); lobby(q, rng, flat, m, b, 14); h = m['h']; s = h * .86
    sculpt(q, lambda z: b, 14, s, rng, 3.7, 'glassB', 'white', lambda z, a, i: .35 + 1.3 * (np.sin(i * .52) > .1), 'rail', fin=('stone', 6, .7, .9)); cap(q, b, s, lights); r = squeeze(b, .8)
    sculpt(q, lambda z: r, s, h, rng, 3.7, 'glassG', 'white', lambda z, a, i: .4, fin=('white', 3, .6, .6)); cap(q, r, h, lights)

def glassy(q, rng, flat, m, lights, g):
    b = rounded(m, 44, 4.5) if len(outer(m)) < 6 else loops(m, 44, 1); lobby(q, rng, flat, m, b, 10); h = m['h']
    sculpt(q, lambda z: squeeze(b, 1 - .10 * (z / h) ** 3), 10, h, rng, 3.9, g, 'steel', lambda z, a, i: .25, fin=('steel', 2, .55, .22)); r = squeeze(b, .9); cap(q, r, h, lights, wall='steel')
    sculpt(q, lambda z: squeeze(b, .62), h, h + 12, rng, 4, g, 'steel', lambda z, a, i: .3); fan(q, squeeze(b, .62), h + 12, 'roof')

def veil(q, rng, flat, m, lights):
    """Boulevard Plaza: glass drawn up to a point behind a patterned veil of pointed arches."""
    b = rounded(m, 48, 2.3); h = m['h']; c = b.mean(0); _, v = np.linalg.eigh(np.cov((b - c).T)); ax, s = v[:, 1], (b - c) @ v[:, 1]
    f = lambda z: squeeze(b + np.outer(np.full(len(b), 1.) * 9 * max(0, z / h - .5) ** 2, ax), 1 - .62 * max(0, (z / h - .55) / .45) ** 2.2)
    sculpt(q, f, 0, h, rng, 4, 'glassD', 'steel', lambda z, a, i: .25); lights.append((*c, h + 2, 500, 'crown')); fan(q, f(h), h, 'metal')
    flat.add(cellf(m['roof'], .14), 'g_base')
    n = len(b); zs = np.arange(4, h - 6, 6.)
    for j, z in enumerate(zs[:-1]):
        r0, r1 = f(z), f(zs[j + 1]); r0, r1 = r0 + normals(r0) * 1.1, r1 + normals(r1) * 1.1
        for d in (1, -1):
            i = np.arange(n)[(np.arange(n) + j) % 2 == 0]; a, e = r0[i], r1[(i + d) % n]; t = np.roll(r0, -1, 0)[i] - a; t = t / np.maximum(np.hypot(*t.T), .01)[:, None] * .22; Z = lambda p, z: np.column_stack([p, np.full(len(p), z)])
            q.add(np.stack([Z(a - t, z), Z(a + t, z), Z(e + t, zs[j + 1]), Z(e - t, zs[j + 1])], 1), 'white')

def burj(q, rng, tiers, lights):
    """Burj Khalifa from the mapped outline of every setback: steel fins the height of each tube, spandrels at each
    floor, dark plant floors, a railed terrace on every step, and above 710 m the pipes and the pinnacle.
    Every wall starts on the roof of whatever stands in front of it (e[4]), all the way up: nothing hangs."""
    x0, y0 = -24.6, 2.2; c = circle(x0, y0, 6.4, 12); zc = np.r_[np.arange(0, 700, 20.), 704]; loft(q, [[(*p, z) for p in c] for z in zc], 'bsteel')  # the core, behind the slits between wings
    MECH = [(70, 77), (148, 156), (228, 236), (310, 318), (392, 400), (474, 482), (560, 566), (636, 640)]
    for m in tiers:
        h = m['h']
        if m['area'] < 20:  # round pipes on the 710 m deck, and the pinnacle that stands between them
            tip = h > 800; rad = 1.7 if tip else math.sqrt(m['area'] / math.pi); X, Y = (x0, y0) if tip else m['c']; zs = np.linspace(706, h, int((h - 706) / (12 if PAINT[0] else 5)) + 1); n = 6 if PAINT[0] else 12
            R = [rad * (1 - .55 * ((z - 706) / (h - 706)) ** 1.3) if tip else rad for z in zs]; loft(q, [[(*p, z) for p in circle(X, Y, r, n)] for r, z in zip(R, zs)], 'bsteel'); fan(q, circle(X, Y, R[-1], n), h, 'bsteel')
            for r, z in [] if PAINT[0] else list(zip(R, zs))[1::2]:  # collars
                o = circle(X, Y, r + .32, n); loft(q, [[(*p, k) for p in o] for k in (z - .45, z + .45)], 'bsteel'); q.add([[(*o[i], z + .45), (*o[(i + 1) % n], z + .45), (X, Y, z + .45), (X, Y, z + .45)] for i in range(n)], 'bsteel')
            lights.append((X, Y + rad + 1.2, 712, 260, 'spire')); continue
        ring = outer(m)
        for e in ringwall(m):
            zb = e[4]; W = Wall(q, e[:2], e[2:4])
            if W.L < .1: continue
            if zb > 2: a, c = cuts(0, min(zb, h) - .05, 60); W.box(0, W.L, a, c, 0, 0, 'f', 'bsteel')  # the wall behind a neighbour, seen through the slits between the wings
            if h - zb < 1: continue
            nb = max(1, round(W.L / 1.45)); w = W.L / nb; nf = max(1, round((h - zb) / 3.9)); f = (h - zb) / nf; z = zb + np.arange(nf) * f; pl = np.zeros(nf, bool)
            for a, c in MECH: pl |= (z + f / 2 > a) & (z + f / 2 < c)
            nw = max(1, round(W.L / 4)); us = np.arange(nw) * W.L / nw; Z, U = np.meshgrid(z, us, indexing='ij'); g = ~pl
            sd = rooms(rng, nf, nw)
            if PAINT[0]:
                lo = [k for k in range(nf) if k == 0 or pl[k] != pl[k - 1] or k % 4 == 0] + [nf]; nq = max(1, math.ceil(nb / 8))
                for k, k1 in zip(lo, lo[1:]):
                    u = np.arange(nq) * W.L / nq; W.box(u, u + W.L / nq, zb + k * f, zb + k1 * f, 0, .3, 'f', 'metal' if pl[k] else style('bglass', 'bsteel', .9 / f, .30 / w, 0, 0, 1, 2), 0 if pl[k] else int(grid(k1 - k, max(1, round(nb / nq)))))
                continue
            if g.any(): W.box(U[g], U[g] + W.L / nw, Z[g] + .9, Z[g] + f, 0, 0, 'f', 'bglass', sd[g]); s, t = cuts(0, W.L, 7); Z2, S2 = np.meshgrid(z[g], s, indexing='ij'); W.box(S2, np.broadcast_to(t, Z2.shape), Z2, Z2 + .9, 0, .16, 'ftb', 'bsteel')
            if pl.any(): W.box(0, W.L, z[pl], z[pl] + f, -.5, -.5, 'f', 'metal'); W.box(0, W.L, z[pl][:, None] + np.arange(4)[None] * f / 4, z[pl][:, None] + np.arange(4)[None] * f / 4 + .35, -.5, .05, 'ftb', 'bsteel')
            s, t = cuts(zb, h, 13); u = np.arange(nb + (nb < 2)) * w; Z3, U3 = np.meshgrid(s, u, indexing='ij'); W.box(U3 - .1, U3 + .1, Z3, np.broadcast_to(t[:, None], Z3.shape), 0, .5, 'flr', 'bsteel')
        q.add(cellq(m['roof'], h), 'roof'); parapet(q, ring, h, 1.3, 'bsteel', .2)
        if h > 60: lights.append((*m['c'], h + 1.5, 200, 'spire'))

def old(q, rng, m, lights, r):
    """Old Town, the Souk and The Palace: thick sand walls, small deep windows, arches at the ground, stepped roofs."""
    h = m['h']; mat = 'sand' if r.random() < .6 else 'sand2'
    for e in ringwall(m):
        zb = e[4]; W = Wall(q, e[:2], e[2:4]); H = h - zb
        if H < .3 or W.L < .2: continue
        if W.L < 3 or H < 3: s, t = cuts(zb, h + .9, 9); W.box(0, W.L, s, t, 0, 0, 'f', mat); continue
        nf = max(1, round(H / 3.6)); nb = max(1, round(W.L / 3.6)); w, f = W.L / nb, H / nf; ww = min(1.5, w * .42); u = (np.arange(nb) + .5) * w
        if PAINT[0]:
            rooms(rng, nf, nb, 1); a1 = np.arange(0, nb, 4); b1 = np.minimum(a1 + 4, nb); W.box(a1 * w, b1 * w, zb, h, 0, 0, 'f', style('winO', mat, .46, 1 - ww / w, 0, 0, 1, 3), grid(nf, b1 - a1)); W.box(a1 * w, b1 * w, h, h + .9, 0, 0, 'f', mat)
            if zb < .5 and W.L > 6 and r.random() < .55: r.uniform(.3, .7), r.uniform(18, 34)
            if W.L > 9 and nf > 1: r.random()
            continue
        s, t = cuts(zb, h + .9, 7.5); g = np.r_[0, u + ww / 2]; g1 = np.r_[u - ww / 2, W.L]; Z, U = np.meshgrid(s, g, indexing='ij'); W.box(U, np.broadcast_to(g1, Z.shape), Z, np.broadcast_to(t[:, None], Z.shape), 0, 0, 'f', mat)
        z = zb + np.arange(nf) * f; arch = zb < .5; lo = z + np.where((np.arange(nf) == 0) & arch, 0., f * .30); hi = z + f * .84
        L0, U0 = np.meshgrid(lo, u, indexing='ij'); H0 = np.broadcast_to(hi[:, None], L0.shape); W.box(U0 - ww / 2, U0 + ww / 2, L0, H0, -.45, -.45, 'f', 'winO', rooms(rng, nf, nb, 1)); W.box(U0 - ww / 2, U0 - ww / 2, L0, H0, -.45, 0, 'r', mat); W.box(U0 + ww / 2, U0 + ww / 2, L0, H0, -.45, 0, 'l', mat); W.box(U0 - ww / 2, U0 + ww / 2, L0 - .1, L0, -.45, 0, 't', mat)
        top = np.r_[lo[1:], h + .9]; T0 = np.broadcast_to(top[:, None], L0.shape); W.box(U0 - ww / 2, U0 + ww / 2, H0, T0, 0, 0, 'f', mat)
        if arch and W.L > 6 and r.random() < .55: lights.append((*W.pt(W.L * r.uniform(.3, .7), .7, 1.3), r.uniform(18, 34), 'warm'))  # lanterns washing the walls
        if W.L > 9 and nf > 1 and r.random() < .5:  # timber oriels
            for i in range(1, nb - 1, 3): W.box(u[i] - 1.1, u[i] + 1.1, z[1:] + .6, z[1:] + f * .9, 0, .9, 'ftblr', 'wood')
        n = int(W.L / 2.4)
        if n: c = (np.arange(n) + .5) * W.L / n; W.box(c - .5, c + .5, h + .9, h + 1.45, -.35, 0, 'ftr', mat)  # merlons
    parapet(q, outer(m), h, .9, mat); q.add(cellq(m['roof'], h), 'roof' if r.random() < .5 else mat)
    big = [c for c in m['roof'] if len(c) == 8]
    if big and h > 8:
        c = r.choice(big); x, y = c[0] + 1.5, c[1] + 1.5; k = r.random()
        if k < .22:  # wind tower
            block(q, x, y, 3, 3, 0, h, h + 3.5, mat, top=False)
            for a in range(4):
                for o in (-1.35, -.45, .45, 1.35): dx, dy = [(1.4, o), (o, 1.4), (-1.4, o), (o, -1.4)][a]; block(q, x + dx, y + dy, .28, .28, 0, h + 3.5, h + 6.6, mat, top=False)
            block(q, x, y, 2.2, 2.2, .78, h + 3.5, h + 6.6, 'wood', top=False); block(q, x, y, 3.4, 3.4, 0, h + 6.6, h + 7.4, mat); q.add([[(x - 1.7, y + 1.7, h + 6.6), (x + 1.7, y + 1.7, h + 6.6), (x + 1.7, y - 1.7, h + 6.6), (x - 1.7, y - 1.7, h + 6.6)]], mat)
        elif k < .5:  # pergola
            for i in range(6): block(q, x, y - 1.8 + i * .72, 4.4, .14, 0, h + 2.7, h + 2.9, 'wood')
            for dx in (-2, 2):
                block(q, x + dx, y, .16, 3.8, 0, h + 2.55, h + 2.75, 'wood')  # the beam the slats lie on
                for dy in (-1.7, 1.7): block(q, x + dx, y + dy, .16, .16, 0, h, h + 2.7, 'wood', top=False)
        elif k < .62: dome(q, x, y, 2, h, 2.1, 'sand2', 12, 4, 'sand2')
        plant(q, rng, big, h, .10)

def podium(q, rng, flat, m, r, lights):
    h = m['h']
    for e in ringwall(m):
        zb = e[4]; facade(q, e[:2], e[2:4], zb, min(h, zb + 5.5), rng, fh=5.5, bay=5, glass='glassD', frame='stone', pier=1.1, pd=.9, sp=0, sd=.8); facade(q, e[:2], e[2:4], zb + 5.5, h, rng, fh=3.7, bay=4, glass='glassB', frame='white' if r.random() < .3 else 'stone', pier=.9, pd=.5, sp=1.1, sd=.35, balc=(1.4, 1, 2))
        W = Wall(q, e[:2], e[2:4])
        if zb < 1 and W.L > 4: s, t = cuts(0, W.L, 5); W.box(s + .3, t - .3, 3.9, 4.1, .9, 2.6, 'ftb', 'awning' if r.random() < .3 else 'canvas')
    parapet(q, outer(m), h, 1.2, 'stone'); flat.add(cellf(m['roof'], h), 'mallroof')
    big = [c for c in m['roof'] if len(c) == 8]; plant(q, rng, big, h, .06)
    if len(big) > 60:  # a deck with a pool, hedges and loungers
        c = big[len(big) // 2]; x, y = c[0], c[1]; block(q, x, y, 20, 9, .3, h, h + .5, 'white', topmat='poolw')
        for c in r.sample(big, len(big) // 9): block(q, c[0] + 2, c[1] + 2, 3.4, 1.2, r.choice((0, 1.57)), h, h + 1.1, 'green')

def pavilion(q, rng, m, r):
    h = m['h']; ring = outer(m)
    for e in ringwall(m): facade(q, e[:2], e[2:4], e[4], h, rng, fh=min(h, 4.6), bay=2.6, glass='glassD', frame='white', pier=.25, pd=.2, sp=.3, sd=.15)
    c = A(ring).mean(0); o = [tuple(c + (A(p) - c) * 1.12) for p in ring]; fan(q, o, h + .5, 'white')
    for i in range(len(o)): W = Wall(q, o[i], o[(i + 1) % len(o)]); W.box(0, W.L, h, h + .5, 0, 0, 'f', 'white')

def opera(q, rng, flat, m, lights):
    """Dubai Opera: a glass dhow. The hull leans out as it rises, ribbed in timber and steel, under a flat garden roof."""
    b = loops(m, 72, 2); f = lambda z: squeeze(b, .86 + .16 * (z / 30) ** .8)
    flat.add(cellf(m['roof'], .14), 'g_base')
    sculpt(q, f, 0, 24, rng, 6, 'glassD', 'metal', lambda z, a, i: .3, fin=('wood', 2, 1.3, .35)); r = f(24); R = squeeze(r, 1.06); loft(q, [[(*p, 24) for p in R], [(*p, 27.5) for p in R]], 'white'); fan(q, R, 27.5, 'mallroof'); parapet(q, R, 27.5, 1.2, 'white')
    n = len(r); q.add([[(*R[(i + 1) % n], 24), (*R[i], 24), (*r[i], 24), (*r[(i + 1) % n], 24)] for i in range(n)], 'wood'); r2 = squeeze(R, .5); loft(q, [[(*p, 27.5) for p in r2], [(*p, 41) for p in r2]], 'conc'); fan(q, r2, 41, 'roof')
    for i in range(0, n, 8): p = squeeze(r, .95)[i]; lights.append((*p, 6, 500, 'crown'))

def mall(q, rng, flat, m, r, lights, main):
    """Dubai Mall: arcaded front to the lake, and a pale roof of drums, ribbed galleries, a star rooflight and plant."""
    h = m['h']
    for e in ringwall(m):
        zb = e[4]; near = e[1] < 60 and e[0] < 620
        W = Wall(q, e[:2], e[2:4])
        if near:
            facade(q, e[:2], e[2:4], zb, zb + 6.5, rng, fh=6.5, bay=5.5, glass='glassD', frame='sand2', pier=1.2, pd=.9, sp=0, sd=.6); facade(q, e[:2], e[2:4], zb + 6.5, h, rng, fh=(h - zb - 6.5) / 2, bay=5.5, glass='glassD', frame='sand2', pier=1.0, pd=.6, sp=2.0, sd=.5)
            if W.L > 3: s, t = cuts(0, W.L, 6); W.box(s, t, zb + 6.3, zb + 6.7, .5, 5.5, 'ftb', 'white'); W.box(s, t, zb + 6.7, zb + 7.7, .5, 5.5, 'fk', 'rail'); W.box(s + .2, s + .55, zb, zb + 6.3, 5, 5.35, 'flrk', 'white'); W.box(s, t, h - .6, h + 1.3, 0, 1.4, 'ftbk', 'white')
            for u in np.arange(6, W.L, 14): lights.append((*W.pt(u, zb + 5.4, 3), 130, 'warm'))
        else: facade(q, e[:2], e[2:4], zb, h, rng, fh=7, bay=9, glass='glassD', frame='mallroof', pier=5, pd=.3, sp=3.4, sd=.3)
    parapet(q, outer(m), h, 1.4, 'mallroof'); P = lambda c: (int(c[0] // 50) * 7 + int(c[1] // 65) * 13) % 11 < 2; flat.add(cellf([c for c in m['roof'] if not P(c)], h), 'mallroof'); flat.add(cellf([c for c in m['roof'] if P(c)], h), 'roof')
    if not main: vault(q, [(m['c'][0] - 18, m['c'][1] - 8), (m['c'][0] + 6, m['c'][1] + 16)], 12, h, 5); return
    ring = outer(m); used = []
    def ok(x, y, rad): return inside(ring, x, y) and all(inside(ring, x + rad * c, y + rad * s) for c, s in ((1, 0), (-1, 0), (0, 1), (0, -1))) and all((x - a) ** 2 + (y - b) ** 2 > (rad + c) ** 2 for a, b, c in used)
    def drum(x, y, rad, hh, glass=True):
        used.append((x, y, rad + 2)); c = circle(x, y, rad, 40); loft(q, [[(*p, z) for p in c] for z in (h, h + hh)], 'mallroof'); fan(q, c, h + hh, 'mallroof'); parapet(q, c, h + hh, 1, 'white')
        n = 20
        for i in range(n): a = 2 * math.pi * i / n; block(q, x + (rad + .3) * math.cos(a), y + (rad + .3) * math.sin(a), .7, 1, a, h, h + hh + .6, 'white')
        if glass: dome(q, x, y, rad * .66, h + hh, rad * .22)
        lights.append((x, y, h + hh + 1.5, 350, 'crown'))
    drum(134, -30, 19, 6); drum(337, -122, 18, 6); drum(236, -28, 24, 8); drum(455, -98, 21, 6); drum(420, 40, 26, 7); drum(96, 118, 15, 5); drum(560, -30, 20, 6, False); drum(300, 120, 22, 6)
    # the star rooflight
    sx, sy, R = 330, -28, 27; used.append((sx, sy, R + 3)); pts = [(sx + (R if i % 2 == 0 else R * .5) * math.cos(i * math.pi / 8), sy + (R if i % 2 == 0 else R * .5) * math.sin(i * math.pi / 8)) for i in range(16)]
    for i in range(16):
        p, n = pts[i], pts[(i + 1) % 16]; Wall(q, p, n).box(0, math.dist(p, n), h, h + 2.2, 0, 0, 'f', 'white'); q.add([[(*p, h + 2.2), (*n, h + 2.2), (sx, sy, h + 9), (sx, sy, h + 9)]], 'skylight', 210)
        a = math.atan2(p[1] - sy, p[0] - sx); ca, sa = math.cos(a), math.sin(a); q.add([[(p[0] + .3 * sa, p[1] - .3 * ca, h + 2.4), (p[0] - .3 * sa, p[1] + .3 * ca, h + 2.4), (sx - .1 * sa, sy + .1 * ca, h + 9.3), (sx + .1 * sa, sy - .1 * ca, h + 9.3)]], 'white')
    def gallery(line, w, hh):
        for a, b in zip(line, line[1:]):
            n = int(math.dist(a, b) / 6) + 1
            for k in range(n + 1): used.append((a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, w / 2 + 2))
        vault(q, line, w, h, hh)
    arc = lambda cx, cy, R, a0, a1, n=14: [(cx + R * math.cos(math.radians(a0 + (a1 - a0) * k / n)), cy + R * math.sin(math.radians(a0 + (a1 - a0) * k / n))) for k in range(n + 1)]
    gallery([(168, -30), (206, -29)], 11, 4.5); gallery([(266, -28), (298, -28)], 11, 4.5); gallery([(362, -32), (400, -50), (436, -84)], 12, 5); gallery(arc(330, -28, 62, 100, 175), 9, 4); gallery([(337, -98), (333, -60)], 9, 4); gallery(arc(420, 40, 52, 150, 260), 10, 4.5); gallery([(446, 42), (520, 70), (600, 74)], 12, 5); gallery([(120, 100), (170, 78), (262, 60), (300, 92)], 10, 4.5); gallery([(110, 0), (102, 50), (98, 98)], 9, 4)
    # white service blocks, plant rows and parapet lines on the free roof
    for _ in range(620):
        x, y = r.uniform(80, 640), r.uniform(-200, 260); k = r.random()
        if k < .10 and ok(x, y, 17):
            w, l, hh, a = r.uniform(16, 28), r.uniform(10, 18), r.uniform(2.5, 5), r.choice((0, .35, .78)); used.append((x, y, 17)); block(q, x, y, w, l, a, h, h + hh, 'mallroof'); c, s = math.cos(a), math.sin(a)
            for i in range(3): block(q, x + c * (i - 1) * w * .28, y + s * (i - 1) * w * .28, w * .18, l * .6, a, h + hh, h + hh + 1.3, 'conc')
        elif k < .75 and ok(x, y, 7):
            used.append((x, y, 6.5)); a = .35 if x > 300 else 0; c, s = math.cos(a), math.sin(a)
            for i in range(4):
                X, Y = x + c * (i - 1.5) * 3.2, y + s * (i - 1.5) * 3.2; block(q, X, Y, 2.5, 4.4, a, h, h + 2.1, 'conc'); disc(q, X - s * 1, Y + c * 1, .8, h + 2.15, 'metal', 8); disc(q, X + s * 1, Y - c * 1, .8, h + 2.15, 'metal', 8)
        elif ok(x, y, 3): used.append((x, y, 3)); L = r.uniform(14, 30); a = .35 if x > 300 else 0; block(q, x, y, 1, L, a, h, h + 1.1, 'steel') if ok(x, y + L / 2, .1) and ok(x, y - L / 2, .1) else None

def ground(q, flat, plan, lights):
    Z = dict(base=.15, road=0, kerb=.17, grass=.22, walk=.16, prom=.16, coping=.28, marks=.012, water=-.9, pool=.05)
    for k, a in plan['areas'].items():
        v = A(a['v']); i = A(a['i'], int).reshape(-1, 3)
        if len(i): p = np.column_stack([v, np.full(len(v), Z[k])]); flat.add(np.stack([p[i[:, 0]], p[i[:, 1]], p[i[:, 2]], p[i[:, 2]]], 1), 'g_' + k)
    W = Walls(q, plan['kerbs'], 12, .3); W.box(0, W.L, -.02, .17, 0, 0, 'fk', 'g_kerb')
    W = Walls(q, plan['waterEdge']); W.box(0, W.L, -1.4, .28, 0, 0, 'fk', 'g_coping')
    W = Walls(q, plan['hedge'], 6, 1.2); W.box(0, W.L, .2, .95, -.4, .4, 'ftk', 'green')
    W = Walls(q, plan['rail'], 2.6)  # railing round the lake: posts, a cap and two wires
    W.box(-.04, .04, .28, 1.3, -.04, .04, 'flrk', 'steel'); W.box(0, W.L, 1.28, 1.36, -.06, .06, 'ftk', 'steel')
    for z in (.55, .8, 1.05): W.box(0, W.L, z, z + .04, 0, 0, 'fk', 'steel')
    for l in plan['steps']:  # outdoor stairs as low ramps of treads
        for a, b in zip(l, l[1:]):
            W = Wall(q, a, b); n = min(12, int(W.L / .6))
            for i in range(n): W.box(i * W.L / n, (i + 1) * W.L / n, .15, .15 + .1 * min(i, n - i), -1.6, 1.6, 'tflrk', 'conc')

RINGS = [(28, -206, 10), (66, -190, 14), (108, -177, 20), (152, -172, 14), (190, -166, 10)]
def fountain(q, lights):
    """The fountain's pipework: five rings joined by two long arcs, just clear of the water, with nozzles and lamps."""
    jets = []
    def pipe(pts, w, closed, step):
        p = A(pts, float); s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        for a, b in zip(p, p[1:]): W = Wall(q, a, b); W.box(-.1, W.L + .1, -1.0, -.62, -w / 2, w / 2, 'ftk', 'metal')
        for t in np.arange(0, s[-1] - .1, step): x, y = np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1]); block(q, x, y, .45, .45, 0, -.62, -.25, 'steel'); jets.append((float(x), float(y)))
    for x, y, r in RINGS: c = circle(x, y, r, 40); pipe(c + c[:1], .9, True, 3.6); c = circle(x, y, r * .55, 28); pipe(c + c[:1], .6, True, 3.6); jets.append((x, y))
    c = A([(x, y) for x, y, _ in RINGS])
    for s in (1, -1): t = np.linspace(-.12, 1.12, 60); X = np.interp(t, np.linspace(0, 1, 5), c[:, 0]) + np.where(t < 0, t * 160, np.where(t > 1, (t - 1) * 160, 0)); Y = np.polyval(np.polyfit(c[:, 0], c[:, 1], 2), X) + s * 17 * np.sin(np.pi * np.clip((t + .12) / 1.24, 0, 1)); pipe(np.column_stack([X, Y]), .8, False, 4.5)
    for x, y, r in RINGS: lights.append((x, y, 3, 1500, 'jet'))
    return jets

# Every footbridge the map draws over the lake: from, to, width, rise, arches. The first is the Souk Al Bahar bridge.
BRIDGES = [((315.5, -173), (270.5, -227.5), 13, 2.0, 5), ((-6, -426), (42, -495), 5, 2.2, 5), ((189, -351), (183, -334), 3.5, .9, 1), ((206, -472), (214, -466), 3.2, .5, 1), ((237, -488), (220, -466), 3.5, 1.1, 3), ((214, -460), (197, -439), 3.5, 1.1, 3), ((220, -460), (228, -454), 3.2, .5, 1)]

def build(plan, paint=False):
    """paint=True builds the distant copy: the same town with its walls as large painted quads."""
    PAINT[0] = paint; REGION[:] = plan['region']
    rng, r = np.random.default_rng(4), random.Random(11); q, flat, lights = Quads(), Quads(), []; M = plan['masses']; count = {}; k = 0
    tag = {}; region = lambda k: tag.setdefault(k, len(tag)); q.group = region('burj')
    burj(q, rng, [m for m in M if m['style'] == 'burj'], lights); count['burj'] = q.count
    for m in M:  # a group is drawn near or far as a whole: each tower is one, low blocks share one per 150 m square
        s = m['style']; n0 = q.count; q.group = region(('t', m['id']) if m['h'] >= 60 or s in ('mall', 'opera') else ('b', int(m['c'][0] // 150), int(m['c'][1] // 150))); rng = np.random.default_rng([m['id'] % 99991, int(m['h'] * 10), int(m['area'])])
        rb = random.Random(m['id'])  # its own dice, so that the two copies of a building come out the same
        if s in ('old', 'stone', 'podium', 'mall', 'pavilion'):  # where a neighbour hides a wall it is still closed, so that no slit shows the inside
            for e in ringwall(m):
                W = Wall(q, e[:2], e[2:4])
                if min(e[4], m['h']) > 1 and W.L > .1: W.box(0, W.L, 0, min(e[4], m['h']) - .05, 0, 0, 'f', 'sand' if s == 'old' else 'stone')
        if s == 'old': old(q, rng, m, lights, rb)
        elif s == 'stone': stone_tower(q, rng, m, lights, k); k += 1
        elif s == 'address': address(q, rng, m, lights)
        elif s == 'primo': primo(q, rng, flat, m, lights)
        elif s == 'wave': wave(q, rng, flat, m, lights, m['c'][1] * .02)
        elif s == 'curve':
            curve(q, rng, flat, m, lights); k += m['id'] == 723558047
            if m['id'] == 723558048:  # the sky bridge of Address Sky View
                a, b = [np.array(next(n['c'] for n in M if n['id'] == i)) for i in (723558047, 723558048)]; t = (b - a) / math.dist(a, b); w = np.array([-t[1], t[0]]) * 9; n = int(math.dist(a, b) / 4); c = [tuple(a + (b - a) * j / n + w * d) for d in (-1, 1) for j in (range(n + 1) if d < 0 else range(n, -1, -1))]
                for z0, z1, mat in ((206, 207.2, 'white'), (207.2, 211, 'glassB'), (211, 212, 'white'), (212, 216, 'glassB'), (216, 217.6, 'white')): loft(q, [[(*v, z) for v in c] for z in (z0, z1)], mat)
                fan(q, c, 217.6, 'roof'); fan(q, c[::-1], 206, 'white')
        elif s == 'glassy': glassy(q, rng, flat, m, lights, 'glassG' if m['h'] < 200 else 'glassB')
        elif s == 'dark': glassy(q, rng, flat, m, lights, 'glassD')
        elif s == 'veil': veil(q, rng, flat, m, lights)
        elif s == 'opera': opera(q, rng, flat, m, lights)
        elif s == 'mall': mall(q, rng, flat, m, rb, lights, m['area'] > 9000)
        elif s == 'podium': podium(q, rng, flat, m, rb, lights)
        elif s == 'pavilion': pavilion(q, rng, m, rb)
        if s != 'burj': count[s] = count.get(s, 0) + q.count - n0
    n0 = q.count; q.group = 999; ground(q, flat, plan, lights); jets = fountain(q, lights); [footbridge(q, *b[:4], lights, b[4]) for b in BRIDGES]; count['ground'] = q.count - n0
    MESH = dict(palmA=palm(1), palmB=palm(5, 6.6, 24), palmAFar=palm(1, segs=2), palmBFar=palm(5, 6.6, 24, 2), treeA=tree(2), treeB=tree(9), treeAFar=tree(2, True), treeBFar=tree(9, True), car0=car(0), car1=car(1), car2=car(2), car0Far=car(0, True), car1Far=car(1, True), car2Far=car(2, True), man=person(0), robe=person(1), abaya=person(2), child=person(3), streetlamp=streetlamp(), lantern=lantern(), bench=benchm(), bollard=bollardm(), cafe=cafe())
    I = {n: [] for n in MESH}; J = lambda: r.uniform(.85, 1.2)
    for p in plan['palms']: I['palmA' if r.random() < .6 else 'palmB'].append((p[0], p[1], .15, r.random() * 6.28, J(), r.random()))
    for p in plan['trees']: I['treeA' if r.random() < .5 else 'treeB'].append((p[0], p[1], .2, p[2], r.uniform(.9, 1.5), r.random()))
    for p in plan['cars']: I[f'car{int(p[3])}'].append((p[0], p[1], .02, p[2], 1, r.random()))
    for p in plan['people']: I[('man', 'robe', 'abaya', 'child')[int(p[3])]].append((p[0], p[1], .16, p[2], r.uniform(.92, 1.06) if p[3] < 3 else .68, r.random()))
    for p in plan['lamps']: I['streetlamp'].append((p[0], p[1], .15, p[2] - math.pi / 2, 1, 0)); lights.append((p[0], p[1], 9.2, 230, 'street'))
    for p in plan['lampsP']: I['lantern'].append((p[0], p[1], .16, p[2], 1, 0)); lights.append((p[0], p[1], 3.9, 60, 'warm'))
    for p in plan['bench']: I['bench'].append((p[0], p[1], .16, p[2] + math.pi / 2, 1, r.random()))
    for p in plan['bollard']: I['bollard'].append((p[0], p[1], .15, 0, 1, 0))
    for m in M:  # cafe terraces along the lake front of the mall and the Souk
        if m['style'] == 'mall' or m['id'] == 1715611:
            for e in ringwall(m):
                W = Wall(q, e[:2], e[2:4])
                if e[4] < 1 and e[1] < -30 and e[0] < 480 and W.L > 5:
                    for u in np.arange(3, W.L - 1, 4.6):
                        if r.random() < .6: p = W.pt(u, 0, 8.4); I['cafe'].append((float(p[0]), float(p[1]), .16, r.random() * 6, 1, r.random()))
    for i, p in enumerate(plan['palms']):
        if i % 4 == 0: lights.append((p[0] + .7, p[1], .5, 26, 'warm'))
    G = np.concatenate(q.G); PAINT[0] = False
    return q.done(), flat.done(), MESH, I, lights, jets, count, G
