"""Facade modules, modelled in real 3D and rendered straight-on into tileable maps for the web app.

    blender -b --factory-startup -P blender/facades.py -- <outDir> [layer,layer] [--samples 48] [--px 512]

Every layer is a wall 4 bays wide and 4 floors high, built from boxes in metres: slabs, mullions, railings, AC
units, and behind each window a room with a floor, ceiling, furniture, curtains and lamps. Neighbouring copies of
the wall stand around it, so occlusion and light wrap and the maps tile.

Two Cycles renders per layer, both orthographic:
  day    glass in place: occlusion, glass mask, depth
  night  glass removed: surface colour (curtains and rooms included) and the light of the rooms, lamps on
Output is one .npz per layer; blender/pack.py turns them into the atlases the app loads.
"""
import bpy, sys, os, random, math
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
OUT = argv[0]
opt = lambda n, d: type(d)(argv[argv.index('--' + n) + 1]) if '--' + n in argv else d
SAMPLES, PX = opt('samples', 48), opt('px', 512)
BAY = 3.1
FRONT, DEEP = 1.7, 2.3          # metres in front of / behind the wall plane that the depth map spans
os.makedirs(OUT, exist_ok=True)

# ---------- materials: name -> (colour, roughness, metal) ----------
MATS = {
    'wall': ((.72, .71, .69), .85, 0), 'slab': ((.80, .79, .77), .8, 0), 'dark': ((.09, .095, .10), .5, 0),
    'metal': ((.50, .51, .52), .35, 1), 'white': ((.82, .82, .80), .6, 0), 'frame': ((.16, .165, .17), .4, 1),
    'glass': ((.03, .035, .04), .04, 0), 'spandrel': ((.10, .115, .13), .10, 0), 'rail': ((.10, .12, .13), .06, 0),
    'ac': ((.70, .70, .68), .55, 0), 'grille': ((.13, .13, .13), .6, 0), 'louvre': ((.58, .57, .55), .6, 0),
    'roomwall': ((.66, .62, .55), .9, 0), 'floor': ((.34, .25, .17), .7, 0), 'ceil': ((.80, .79, .76), .9, 0),
    'sofa': ((.28, .25, .23), .9, 0), 'wood': ((.30, .19, .11), .6, 0), 'desk': ((.50, .48, .45), .6, 0),
    'curtA': ((.72, .67, .58), .95, 0), 'curtB': ((.52, .50, .48), .95, 0), 'curtC': ((.36, .30, .27), .95, 0),
    'blind': ((.74, .74, .72), .8, 0), 'sign': ((.45, .12, .08), .5, 0), 'sign2': ((.08, .22, .30), .5, 0), 'goods': ((.45, .38, .30), .8, 0),
}
LAMPS = {'warm': (1., .62, .30), 'soft': (1., .76, .50), 'neutral': (1., .90, .76), 'cool': (.84, .93, 1.), 'tv': (.40, .58, 1.)}


class Wall:
    """Collects boxes per material. x along the wall, z up, d outward (metres in front of the wall plane)."""
    def __init__(self, floor_h, seed):
        self.w, self.fh, self.h = 4 * BAY, floor_h, 4 * floor_h
        self.boxes, self.rnd = {}, random.Random(seed)

    def box(self, m, x0, x1, z0, z1, d0, d1):
        self.boxes.setdefault(m, []).append((min(x0, x1), max(x0, x1), min(z0, z1), max(z0, z1), min(d0, d1), max(d0, d1)))

    def holes(self, m, rects, d0=-.25, d1=0.):
        """A wall with rectangular openings, as the boxes left over on a grid."""
        xs = sorted({0, self.w, *[r[0] for r in rects], *[r[1] for r in rects]})
        zs = sorted({0, self.h, *[r[2] for r in rects], *[r[3] for r in rects]})
        for i in range(len(xs) - 1):
            for j in range(len(zs) - 1):
                cx, cz = (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2
                if xs[i + 1] - xs[i] > 1e-4 and zs[j + 1] - zs[j] > 1e-4 and not any(r[0] < cx < r[1] and r[2] < cz < r[3] for r in rects):
                    self.box(m, xs[i], xs[i + 1], zs[j], zs[j + 1], d0, d1)

    def window(self, x0, x1, z0, z1, d=-.18, frame='frame', t=.06, split=(), bars=()):
        """Glass with a frame and optional mullions (split: x fractions) and transoms (bars: z fractions)."""
        self.box('glass', x0, x1, z0, z1, d - .02, d)
        for a, b in ((x0, x0 + t), (x1 - t, x1)): self.box(frame, a, b, z0, z1, d - .04, d + .05)
        for a, b in ((z0, z0 + t), (z1 - t, z1)): self.box(frame, x0, x1, a, b, d - .04, d + .05)
        for s in split: self.box(frame, x0 + (x1 - x0) * s - t / 2, x0 + (x1 - x0) * s + t / 2, z0, z1, d - .04, d + .05)
        for s in bars: self.box(frame, x0, x1, z0 + (z1 - z0) * s - t / 2, z0 + (z1 - z0) * s + t / 2, d - .04, d + .05)

    def room(self, x0, x1, z0, z1, kind, d=-.30, depth=4.6):
        """One lit room between two party walls. kind: flat, office, shop."""
        r, b = self.rnd, d - depth
        self.box('floor' if kind != 'office' else 'curtB', x0, x1, z0, z0 + .06, b, d)
        self.box('ceil', x0, x1, z1 - .06, z1, b, d)
        self.box('roomwall' if kind != 'office' else 'ceil', x0, x1, z0, z1, b - .05, b)
        for x in (x0, x1): self.box('roomwall', x - .05, x + .05, z0, z1, b, d)
        w, h = x1 - x0, z1 - z0
        if kind == 'flat':
            tone = r.choice(['warm', 'warm', 'soft', 'soft', 'neutral'])
            cx = x0 + w * r.uniform(.3, .7)
            self.box('L:%s:%.2f' % (tone, r.uniform(9, 20)), cx - .22, cx + .22, z1 - .34, z1 - .22, d - 2.4, d - 1.9)
            if r.random() < .5: self.box('L:warm:14', x0 + .35, x0 + .55, z0 + 1.1, z0 + 1.4, b + .3, b + .5)
            if r.random() < .25: self.box('L:tv:3', x0 + w * .3, x0 + w * .7, z0 + .8, z0 + 1.45, b + .05, b + .08)
            self.box('sofa', x0 + w * r.uniform(.1, .3), x0 + w * r.uniform(.6, .9), z0, z0 + r.uniform(.6, .9), d - 3.2, d - 2.3)
            self.box('wood', x0 + w * r.uniform(.55, .7), x1 - .15, z0, z0 + r.uniform(1.2, 2.2), b, b + .45)
            style = r.random()
            c = r.choice(['curtA', 'curtA', 'curtB', 'curtC'])
            if style < .22: self.pleats(c, x0 + .05, x1 - .05, z0, z1 - .1, d + .02)
            elif style < .72:
                self.pleats(c, x0 + .05, x0 + w * r.uniform(.12, .38), z0, z1 - .1, d + .02)
                self.pleats(c, x1 - w * r.uniform(.08, .32), x1 - .05, z0, z1 - .1, d + .02)
            elif style < .85: self.box('blind', x0 + .05, x1 - .05, z1 - h * r.uniform(.3, .8), z1, d, d + .03)
        elif kind == 'office':
            tone, power = r.choice(['neutral', 'cool', 'neutral', 'soft']), r.uniform(5, 8)
            for k in range(3): self.box('L:%s:%.2f' % (tone, power), x0 + w * .22, x0 + w * .78, z1 - .09, z1 - .065, d - 1. - k * 1.35, d - .7 - k * 1.35)
            for k in range(2):
                self.box('desk', x0 + .2, x1 - .3, z0 + .70, z0 + .76, d - 1.6 - k * 1.7, d - .9 - k * 1.7)
                for q in (.3, .68): self.box('dark', x0 + w * q, x0 + w * q + .5, z0 + .85, z0 + 1.2, d - 1.3 - k * 1.7, d - 1.26 - k * 1.7)
            if r.random() < .45: self.box('blind', x0 + .04, x1 - .04, z1 - h * r.uniform(.12, .7), z1, d, d + .03)
        else:
            tone = r.choice(['neutral', 'soft', 'cool'])
            for k in range(3): self.box('L:%s:%.2f' % (tone, r.uniform(9, 15)), x0 + .3, x1 - .3, z1 - .12, z1 - .08, d - .8 - k * 1.3, d - .55 - k * 1.3)
            for k in range(r.randint(3, 5)):
                x = r.uniform(x0 + .1, x1 - .8)
                self.box(r.choice(['goods', 'wood', 'sofa', 'curtA', 'sign']), x, x + r.uniform(.3, .9), z0, z0 + r.uniform(.8, 2.1), d - r.uniform(.6, 3.2), d - r.uniform(.3, .5))

    def pleats(self, m, x0, x1, z0, z1, d):
        n = max(2, int((x1 - x0) / .16))
        for i in range(n):
            a = x0 + (x1 - x0) * i / n
            self.box(m, a, a + (x1 - x0) / n, z0, z1, d - .05, d + (.03 if i % 2 else 0))

    def ac(self, x, z, d):
        self.box('ac', x, x + .85, z, z + .62, d, d + .32)
        self.box('grille', x + .12, x + .60, z + .08, z + .54, d + .32, d + .33)

    def cells(self):
        for f in range(4):
            for b in range(4): yield b, f, b * BAY, (b + 1) * BAY, f * self.fh, (f + 1) * self.fh


# ---------- the layers ----------
def curtain_wall(w, r):         # 0 unitised glass, thin caps, dark shadow box at the slab
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0, x1, z0 + .55, z1 - .35, 'office')
        for k in range(2):
            a, c = x0 + k * BAY / 2, x0 + (k + 1) * BAY / 2
            w.box('glass', a, c, z0 + .55, z1 - .35, -.07, -.05)
            w.box('metal', a - .03, a + .03, z0, z1, -.08, .09)
        w.box('spandrel', x0, x1, z0, z0 + .55, -.08, -.05); w.box('spandrel', x0, x1, z1 - .35, z1, -.08, -.05)
        for z in (z0 + .55, z1 - .35): w.box('metal', x0, x1, z - .025, z + .025, -.08, .02)

def fins(w, r):                 # 1 deep vertical fins
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0, x1, z0 + .4, z1 - .3, 'office')
        w.box('glass', x0, x1, z0 + .4, z1 - .3, -.12, -.10)
        w.box('spandrel', x0, x1, z0 - .3, z0 + .4, -.12, -.08)
        for k in range(3): w.box('white' if k == 0 else 'metal', x0 + k * BAY / 3 - .06, x0 + k * BAY / 3 + .06, z0, z1, -.12, .55 if k == 0 else .22)

def glass_ribbon(w, r):         # 2 bands of glass and panel, a sunshade over each
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0, x1, z0 + .95, z1 - .4, 'office')
        w.box('slab', x0, x1, z0 - .4, z0 + .95, -.25, 0)
        w.box('glass', x0, x1, z0 + .95, z1 - .4, -.16, -.14)
        for k in range(2): w.box('frame', x0 + k * BAY / 2 - .03, x0 + k * BAY / 2 + .03, z0 + .95, z1 - .4, -.17, -.08)
        w.box('metal', x0, x1, z1 - .44, z1 - .38, -.1, .75)
        w.box('metal', x0 - .03, x0 + .03, z1 - .52, z1 - .38, -.1, .7)

def big_panes(w, r):            # 3 structural glass, wide panes, a few vents ajar
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0, x1, z0 + .3, z1 - .25, 'office' if r.random() < .5 else 'flat')
        w.box('dark', x0, x1, z0 - .25, z0 + .3, -.10, -.06)
        w.box('glass', x0 + .015, x1 - .015, z0 + .3, z1 - .25, -.05, -.03)
        w.box('dark', x0 - .015, x0 + .015, z0, z1, -.10, -.05)
        if r.random() < .3:
            for a, c in ((x0 + .1, x0 + .16), (x0 + 1.2, x0 + 1.26)): w.box('frame', a, c, z0 + 1.6, z1 - .4, -.03, .12)
            w.box('glass', x0 + .16, x0 + 1.2, z0 + 1.6, z1 - .4, .09, .11)

def frame_grid(w, r):           # 4 stone grid two floors high, glass set deep
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0 + .2, x1 - .2, z0 + .35, z1 - .3, 'office')
        w.window(x0 + .22, x1 - .22, z0 + .35, z1 - .3, d=-.42, split=(.5,))
        w.box('spandrel', x0, x1, z0 - .3, z0 + .35, -.5, -.38)
        w.box('wall', x0 - .26, x0 + .26, z0, z1, -.5, .12)
        if f % 2 == 0: w.box('wall', x0, x1, z0 - .34, z0 + .34, -.5, .12)

def balcony(w, r, glassrail, full, z_door=2.45):
    for b, f, x0, x1, z0, z1 in w.cells():
        has = full or (b + f) % 2 == 0
        w.room(x0 + .1, x1 - .1, z0 + .12, z1 - .25, 'flat')
        if has:
            w.window(x0 + .22, x1 - .22, z0 + .14, z0 + z_door, d=-.20, split=(.5,), frame='frame')
            w.box('slab', x0, x1, z0 - .12, z0 + .12, -.3, 1.5)
            if glassrail:
                w.box('rail', x0, x1, z0 + .18, z0 + 1.08, 1.42, 1.44); w.box('metal', x0, x1, z0 + 1.08, z0 + 1.13, 1.39, 1.47)
            else: w.box('wall', x0, x1, z0 + .12, z0 + 1.0, 1.36, 1.5)
            if full and b % 2 == 0 or not full:
                w.box('wall', x0 - .09, x0 + .09, z0, z1, -.25, 1.3)
            if not full: w.box('wall', x1 - .09, x1 + .09, z0, z1, -.25, 1.3)
            if r.random() < .55: w.ac(x0 + .25, z0 + .14, .2)
            if r.random() < .5:   # a chair or two and drying laundry
                x = x0 + r.uniform(1.2, 2.); w.box(r.choice(['wood', 'white', 'sofa']), x, x + .5, z0 + .12, z0 + .85, .5, 1.)
        else: w.window(x0 + .7, x1 - .7, z0 + .95, z0 + z_door, d=-.18, split=(.5,))
    rects = []
    for b, f, x0, x1, z0, z1 in w.cells():
        rects.append((x0 + .22, x1 - .22, z0 + .14, z0 + z_door) if full or (b + f) % 2 == 0 else (x0 + .7, x1 - .7, z0 + .95, z0 + z_door))
    w.holes('wall', rects)

def loggia(w, r):               # 7 balconies cut into the wall
    rects = []
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0 + .2, x1 - .2, z0 + .1, z1 - .3, 'flat', d=-1.55, depth=3.6)
        rects.append((x0 + .3, x1 - .3, z0 + .1, z1 - .42))
        w.window(x0 + .3, x1 - .3, z0 + .1, z1 - .42, d=-1.4, split=(.34, .67))
        for a in (x0 + .3, x1 - .3): w.box('wall', a - .05, a + .05, z0, z1, -1.45, -.2)
        w.box('slab', x0, x1, z0 - .05, z0 + .1, -1.45, 0); w.box('slab', x0, x1, z1 - .42, z1 - .3, -1.45, -.2)
        for k in range(14): w.box('metal', x0 + .36 + k * .18, x0 + .385 + k * .18, z0 + .1, z0 + 1.08, -.10, -.075)
        w.box('metal', x0 + .3, x1 - .3, z0 + 1.08, z0 + 1.13, -.12, -.06)
    w.holes('wall', rects)

def punched(w, r, w0, w1, z0f, z1f, surround, ac, split=(.5,)):
    rects = []
    for b, f, x0, x1, z0, z1 in w.cells():
        a, c, lo, hi = x0 + w0, x1 - w1, z0 + z0f, z0 + z1f
        w.room(x0 + .1, x1 - .1, z0 + .1, z1 - .25, 'flat')
        rects.append((a, c, lo, hi))
        w.window(a, c, lo, hi, d=-.20, split=split, frame='white' if surround else 'frame')
        w.box('slab', a - .12, c + .12, lo - .10, lo, -.2, .14)
        if surround:
            w.box('slab', a - .14, a, lo, hi, -.05, .07); w.box('slab', c, c + .14, lo, hi, -.05, .07)
            w.box('slab', a - .14, c + .14, hi, hi + .16, -.05, .16)
        if r.random() < ac: w.ac(a + r.uniform(0, max(.1, c - a - .9)), lo - .85, .02)
    w.holes('wall', rects)

def bands(w, r):                # 9 window bands between piers
    rects = []
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0 + .1, x1 - .1, z0 + .1, z1 - .25, 'office' if r.random() < .4 else 'flat')
        rects.append((x0 + .14, x1 - .14, z0 + .95, z0 + 2.65))
        w.window(x0 + .14, x1 - .14, z0 + .95, z0 + 2.65, d=-.2, split=(.33, .67))
        if b % 2 == 0: w.box('wall', x0 - .3, x0 + .3, z0, z1, -.2, .35)
        w.box('slab', x0, x1, z0 + 2.65, z0 + 2.85, -.1, .22)
    w.holes('wall', rects)

def screen(w, r):               # 13 pierced screen (mashrabiya) in front of tall glass
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0, x1, z0, z1, 'flat', d=-.9)
        w.box('glass', x0, x1, z0, z1, -.62, -.60)
        w.box('wall', x0 - .22, x0 + .22, z0, z1, -.6, .18)
        if f % 4 == 0: w.box('wall', x0, x1, z0 - .4, z0 + .4, -.6, .18)
    n = 32; s = w.w / n
    for i in range(n):
        w.box('slab', i * s - .035, i * s + .035, 0, w.h, -.12, -.04)
    m = 36; q = w.h / m
    for j in range(m): w.box('slab', 0, w.w, j * q - .035, j * q + .035, -.14, -.05)
    for i in range(n):
        for j in range(m):
            if (i + j) % 2: w.box('slab', i * s + .1, (i + 1) * s - .1, j * q + .1, (j + 1) * q - .1, -.12, -.03)

def shed(w, r):                 # 14 corrugated cladding
    n = 48; s = w.w / n
    w.box('louvre', 0, w.w, 0, w.h, -.1, 0)
    for i in range(n): w.box('louvre', i * s, i * s + s * .5, 0, w.h, 0, .05)
    for f in range(4): w.box('metal', 0, w.w, f * w.fh - .04, f * w.fh + .04, 0, .07)
    for b in range(4): w.box('metal', b * BAY - .03, b * BAY + .03, 0, w.h, 0, .065)

def louvres(w, r):              # 15 car park and plant floors
    for b, f, x0, x1, z0, z1 in w.cells():
        w.box('dark', x0, x1, z0, z1, -1.6, -1.5)
        w.box('L:neutral:5', x0 + 1., x0 + 2.1, z1 - .5, z1 - .44, -1.2, -1.)
        for k in range(11): w.box('louvre', x0, x1, z0 + .35 + k * .26, z0 + .42 + k * .26, -.28, .06)
        w.box('slab', x0, x1, z0 - .2, z0 + .25, -.4, .12); w.box('slab', x0 - .1, x0 + .1, z0, z1, -.4, .1)

def shops(w, r):                # 16 four different shopfront floors, one per row
    for b, f, x0, x1, z0, z1 in w.cells():
        w.room(x0, x1, z0 + .05, z1 - .9, 'shop', depth=5)
        w.window(x0 + .1, x1 - .1, z0 + .12, z1 - 1.0, d=-.12, split=((.5,), (), (.33, .67), (.7,))[f], bars=((), (.75,), (), (.8,))[f])
        w.box('wall' if f % 2 else 'dark', x0 - .1, x0 + .1, z0, z1, -.2, .06)
        w.box(('dark', 'slab', 'metal', 'wall')[f], x0, x1, z1 - 1.0, z1, -.2, .05)
        if r.random() < .7:
            m, tone = r.choice([('sign', 'warm'), ('sign2', 'cool'), ('dark', 'neutral'), ('white', 'soft')])
            a = x0 + r.uniform(.3, .7); c = x1 - r.uniform(.3, .8)
            w.box(m, a, c, z1 - .82, z1 - .22, .05, .12)
            n = r.randint(4, 7)     # letters as lit blocks: no real text, nobody's brand
            for k in range(n):
                q = a + .15 + (c - a - .3) * k / n
                w.box('L:%s:7' % tone, q, q + (c - a - .3) / n * r.uniform(.45, .75), z1 - .68, z1 - r.choice([.36, .42, .36]), .12, .15)
        if f in (1, 3): w.box(r.choice(['curtA', 'sign', 'sign2', 'curtB']), x0 + .1, x1 - .1, z1 - 1.12, z1 - 1.04, 0, 1.2)
        w.box('L:soft:10', x0 + 1.4, x0 + 1.7, z1 - 1.05, z1 - 1.02, .2, .4)

LAYERS = [
    ('curtainWall', 3.9, curtain_wall), ('fins', 3.9, fins), ('glassRibbon', 3.9, glass_ribbon), ('bigPanes', 3.9, big_panes), ('frameGrid', 3.9, frame_grid),
    ('balconyGlass', 3.3, lambda w, r: balcony(w, r, True, True)), ('balconyStagger', 3.3, lambda w, r: balcony(w, r, False, False)),
    ('loggia', 3.3, loggia), ('punchedAC', 3.3, lambda w, r: punched(w, r, .65, .65, 1., 2.6, False, .45)), ('bands', 3.3, bands),
    ('smallPunched', 3.3, lambda w, r: punched(w, r, .9, .9, 1.05, 2.45, True, .7)), ('tallPunched', 3.3, lambda w, r: punched(w, r, .5, .5, .3, 2.7, False, 0, (.33,))),
    ('villa', 3.3, lambda w, r: punched(w, r, .85, .85, .9, 2.5, True, .15)), ('screen', 3.3, screen), ('shed', 3.3, shed), ('louvres', 3.3, louvres), ('shops', 4.4, shops),
]

# ---------- Blender ----------
def material(name):
    m = bpy.data.materials.new(name)
    if m.node_tree is None: m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    def aov(n, sock=None, value=0.):
        a = nt.nodes.new('ShaderNodeOutputAOV'); a.aov_name = n
        if sock is None: a.inputs['Value'].default_value = value
        else: nt.links.new(sock, a.inputs['Value'])
    sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(geo.outputs['Position'], sep.inputs[0])
    aov('depth', sep.outputs['Y'])
    if name.startswith('L:'):
        _, tone, power = name.split(':')
        e = nt.nodes.new('ShaderNodeEmission'); e.inputs['Color'].default_value = (*LAMPS[tone], 1); e.inputs['Strength'].default_value = float(power)
        nt.links.new(e.outputs[0], out.inputs['Surface']);
        return m
    col, rough, metal = MATS[name]
    p = nt.nodes.new('ShaderNodeBsdfPrincipled')
    # Two sizes of noise in colour and roughness, and rain streaks: nothing on a real wall is one flat value.
    n1 = nt.nodes.new('ShaderNodeTexNoise'); n1.inputs['Scale'].default_value = 1.1; n1.inputs['Detail'].default_value = 8
    st = nt.nodes.new('ShaderNodeVectorMath'); st.operation = 'MULTIPLY'; st.inputs[1].default_value = (3.2, 1., .22)
    n2 = nt.nodes.new('ShaderNodeTexNoise'); n2.inputs['Scale'].default_value = 1.6; n2.inputs['Detail'].default_value = 5
    nt.links.new(geo.outputs['Position'], n1.inputs['Vector']); nt.links.new(geo.outputs['Position'], st.inputs[0]); nt.links.new(st.outputs[0], n2.inputs['Vector'])
    add = nt.nodes.new('ShaderNodeMath'); add.operation = 'ADD'; nt.links.new(n1.outputs[0], add.inputs[0]); nt.links.new(n2.outputs[0], add.inputs[1])
    mr = nt.nodes.new('ShaderNodeMapRange'); nt.links.new(add.outputs[0], mr.inputs[0])
    k = .22 if name in ('wall', 'slab', 'louvre', 'white') else .08
    for i, v in ((1, .7), (2, 1.3), (3, 1 - k), (4, 1 + k * .4)): mr.inputs[i].default_value = v
    mul = nt.nodes.new('ShaderNodeVectorMath'); mul.operation = 'SCALE'; mul.inputs[0].default_value = col; nt.links.new(mr.outputs[0], mul.inputs['Scale'])
    nt.links.new(mul.outputs[0], p.inputs['Base Color'])
    p.inputs['Roughness'].default_value = max(rough, .3)
    p.inputs['Metallic'].default_value = 0
    surface = p.outputs[0]
    if name.startswith('curt') or name == 'blind':   # cloth glows when the lamp is behind it
        tr = nt.nodes.new('ShaderNodeBsdfTranslucent'); nt.links.new(mul.outputs[0], tr.inputs[0])
        mix = nt.nodes.new('ShaderNodeMixShader'); mix.inputs[0].default_value = .55
        nt.links.new(surface, mix.inputs[1]); nt.links.new(tr.outputs[0], mix.inputs[2]); surface = mix.outputs[0]
    nt.links.new(surface, out.inputs['Surface'])
    aov('glass', value=1. if name in ('glass', 'spandrel') else 0.)
    return m

def build(w):
    objs = []
    for m, boxes in w.boxes.items():
        v, f = [], []
        for x0, x1, z0, z1, d0, d1 in boxes:
            b = len(v)
            v += [(x0, -d0, z0), (x1, -d0, z0), (x1, -d1, z0), (x0, -d1, z0), (x0, -d0, z1), (x1, -d0, z1), (x1, -d1, z1), (x0, -d1, z1)]
            f += [tuple(b + i for i in q) for q in ((0, 1, 2, 3), (4, 7, 6, 5), (3, 2, 6, 7), (1, 0, 4, 5), (0, 3, 7, 4), (2, 1, 5, 6))]
        me = bpy.data.meshes.new(m); me.from_pydata(v, [], f); me.materials.append(material(m)); me.update()
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                o = bpy.data.objects.new(f'{m}{i}{j}', me); o.location = (i * w.w, 0, j * w.h)
                bpy.context.scene.collection.objects.link(o); objs.append((m, o))
    return objs

def render(path):
    import OpenImageIO as oiio
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    # Newer Blender versions write one EXR part per pass, older ones a single part: collect the channels of all.
    inp, chans, k = oiio.ImageInput.open(path), {}, 0
    while inp.seek_subimage(k, 0):
        spec = inp.spec()
        px = np.asarray(inp.read_image(k, 0, 0, spec.nchannels, 'float')).reshape(spec.height, spec.width, spec.nchannels)
        for i, n in enumerate(spec.channelnames): chans[n if '.' in n else f"{spec.getattribute('name') or ''}.{n}"] = px[..., i]
        k += 1
    inp.close(); os.remove(path)
    def get(name, comps):
        found = []
        for c in comps:
            hit = [v for n, v in chans.items() if n.endswith(f'{name}.{c}')]
            if not hit: raise SystemExit(f'no pass {name}.{c} among {sorted(chans)}')
            found.append(hit[0])
        return np.dstack(found)
    return get

def main():
    names = [l[0] for l in LAYERS]
    pick = [int(s) for s in argv[1].split(',')] if len(argv) > 1 and not argv[1].startswith('--') else range(len(LAYERS))
    for li in pick:
        name, fh, fn = LAYERS[li]
        bpy.ops.wm.read_factory_settings(use_empty=True)
        sc = bpy.context.scene
        sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = SAMPLES; sc.cycles.use_denoising = False
        sc.cycles.max_bounces = 5; sc.cycles.use_adaptive_sampling = False; sc.cycles.sample_clamp_indirect = 4
        sc.render.resolution_x = sc.render.resolution_y = PX; sc.render.film_transparent = False
        ims = sc.render.image_settings
        if hasattr(ims, 'media_type'): ims.media_type = 'MULTI_LAYER_IMAGE'
        ims.file_format = 'OPEN_EXR_MULTILAYER'; ims.color_depth = '32'
        w = Wall(fh, 100 + li); fn(w, w.rnd)
        objs = build(w)
        # The ortho view is square, the wall is not: scale by the wider side and stretch pixels with the aspect.
        cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; cam.clip_end = 50
        co = bpy.data.objects.new('c', cam); co.location = (w.w / 2, -20, w.h / 2); co.rotation_euler = (math.pi / 2, 0, 0)
        sc.collection.objects.link(co); sc.camera = co
        sc.render.pixel_aspect_x, sc.render.pixel_aspect_y = (1, w.h / w.w) if w.h >= w.w else (w.w / w.h, 1)
        cam.sensor_fit = 'HORIZONTAL'; cam.ortho_scale = w.w
        wo = bpy.data.worlds.new('w'); sc.world = wo
        if wo.node_tree is None: wo.use_nodes = True
        bg = next(n for n in wo.node_tree.nodes if n.type == 'BACKGROUND'); bg.inputs[0].default_value = (1, 1, 1, 1)
        vl = sc.view_layers[0]
        vl.use_pass_diffuse_color = vl.use_pass_ambient_occlusion = True
        wo.light_settings.distance = 2.2
        for a in ('glass', 'depth'):
            v = vl.aovs.add(); v.name = a; v.type = 'VALUE'
        tmp = os.path.join(OUT, f'_{name}.exr')
        bg.inputs[1].default_value = 0.
        for m, o in objs:
            if m == 'rail': o.hide_render = True    # clear balcony glass: only its handrail shows at this scale
        day = render(tmp)
        ao, glass, depth = day('Ambient Occlusion', 'RGB')[..., 0], day('glass', 'X')[..., 0], day('depth', 'X')[..., 0]
        for m, o in objs:
            if m == 'glass': o.hide_render = True
        sc.cycles.samples = SAMPLES * 2; sc.cycles.use_denoising = True
        night = render(tmp)
        np.savez_compressed(os.path.join(OUT, f'{li:02d}_{name}.npz'), albedo=night('Diffuse Color', 'RGB'), night=night('Combined', 'RGB'),
                            ao=ao, glass=glass, depth=np.clip((depth + FRONT) / (FRONT + DEEP), 0, 1))
        print('LAYER', li, name, 'ok', flush=True)
main()
