"""Downtown site plan: OpenStreetMap -> clean ground areas, lanes, kerbs, planting and footprints, in metres.

    python blender/downtown/plan.py <overpass.json> <plan.json> [preview.png]      (needs shapely, mapbox_earcut)

Local frame: x east, y north, origin at ORIGIN east/north of the app's projection. Ground areas never overlap, and
building footprints are cut out of them, so ground and low roofs can share one top-down light map.
"""
import json, sys, math, random
import numpy as np
import shapely, shapely.affinity, shapely.prepared
from shapely.geometry import Polygon, LineString, Point, box, MultiPolygon
from shapely.ops import unary_union, linemerge, polygonize
from shapely.strtree import STRtree
import mapbox_earcut as earcut

src, out = sys.argv[1:3]
E0, N0 = 7754.0, 5782.5
proj = lambda p: ((p['lon'] - 55.1975) * 100831 - E0, (p['lat'] - 25.145) * 110775 - N0)
REGION = box(-430, -600, 560, 200)
els = json.load(open(src, encoding='utf-8'))['elements']
rnd = random.Random(7)

def rings(e):
    if 'geometry' in e: return [[proj(p) for p in e['geometry']]], []
    o = [LineString([proj(p) for p in m['geometry']]) for m in e.get('members', []) if m.get('geometry') and m.get('role') != 'inner']
    i = [LineString([proj(p) for p in m['geometry']]) for m in e.get('members', []) if m.get('geometry') and m.get('role') == 'inner']
    poly = lambda ls: [list(p.exterior.coords) for p in polygonize(unary_union(ls))] if ls else []
    return poly(o), poly(i)

def poly(e):
    o, i = rings(e)
    o = [Polygon(r).buffer(0) for r in o if len(r) > 3]
    if not o: return Polygon()
    p = unary_union(o)
    return p.difference(unary_union([Polygon(r).buffer(0) for r in i if len(r) > 3])) if i else p

tag = lambda e, k: e.get('tags', {}).get(k)
polys = lambda f: [p for p in (poly(e) for e in els if e['type'] != 'node' and f(e.get('tags', {}))) if not p.is_empty]
parts = lambda g: [p for p in getattr(g, 'geoms', [g]) if p.geom_type == 'Polygon' and p.area > .3]

# ---- water, gardens, pools ----
water = unary_union(polys(lambda t: t.get('natural') == 'water')).intersection(REGION)
pools = unary_union(polys(lambda t: t.get('leisure') == 'swimming_pool')).intersection(REGION)
grass = unary_union(polys(lambda t: t.get('landuse') == 'grass' or t.get('leisure') == 'garden' or t.get('name:en') == 'Burj Park')).intersection(REGION)
lake = max(parts(water), key=lambda p: p.area)

# ---- buildings ----
blds = []
for e in els:
    t = e.get('tags', {})
    if e['type'] == 'node' or not ('building' in t or t.get('building:part') and e['id'] in (532836513, 1047612082, 532836516, 934736560)): continue
    if t.get('building') in ('construction',) and 'height' not in t: continue
    p = poly(e)
    if p.is_empty or not p.intersects(REGION.buffer(260)): continue
    h = str(t.get('height') or '').replace('m', '').strip()
    lv = str(t.get('building:levels') or '').strip()
    height = float(h) if h else (float(lv) * 3.6 + 1 if lv else 0)
    p = max(parts(p), key=lambda q: q.area, default=None)
    if p is None: continue
    p = shapely.geometry.polygon.orient(p.simplify(.35), 1)
    blds.append({'id': e['id'], 'h': height, 'name': t.get('name:en') or t.get('name') or '', 'poly': p})
burj_parts = []
for e in els:
    t = e.get('tags', {})
    if t.get('building:part') and str(t.get('height') or '').replace('m', '').strip():
        p = poly(e); c = p.centroid
        if math.hypot(c.x + 25, c.y) < 85: burj_parts.append({'h': float(str(t['height']).replace('m', '').strip()), 'poly': shapely.geometry.polygon.orient(max(parts(p), key=lambda q: q.area).simplify(.08), 1)})
foot = unary_union([b['poly'] for b in blds if b['id'] != 446646206] + [p['poly'] for p in burj_parts])

# ---- roads ----
WIDTH = {'motorway': 3.6, 'trunk': 3.6, 'primary': 3.5, 'secondary': 3.4, 'tertiary': 3.4}
DEF = {'primary': 3, 'primary_link': 1, 'secondary': 2, 'secondary_link': 1, 'tertiary': 2, 'tertiary_link': 1, 'residential': 2, 'unclassified': 2, 'service': 1, 'motorway_link': 1, 'motorway': 4, 'trunk': 3, 'trunk_link': 2}
roads, walks, steps, cross = [], [], [], []
for e in els:
    t = e.get('tags', {}); k = t.get('highway')
    if e['type'] == 'node':
        if k == 'crossing': cross.append(Point(proj(e)))
        continue
    if not k or 'geometry' not in e or t.get('tunnel') or t.get('indoor') == 'yes' or k in ('corridor', 'elevator'): continue
    l = LineString([proj(p) for p in e['geometry']])
    if not l.intersects(REGION): continue
    if t.get('layer') and t.get('layer') != '0': continue
    if k in ('footway', 'pedestrian', 'cycleway'): walks.append(l)
    elif k == 'steps': steps.append(l)
    elif k in DEF:
        n = int(t['lanes']) if str(t.get('lanes', '')).isdigit() else DEF[k]
        w = n * WIDTH.get(k.split('_')[0], 3.3) + (1.0 if n > 1 else 2.2)
        roads.append({'line': l, 'lanes': n, 'w': w, 'kind': k, 'oneway': t.get('oneway') == 'yes' or t.get('junction') == 'roundabout' or k.endswith('_link')})
road = unary_union([r['line'].buffer(r['w'] / 2, quad_segs=6) for r in roads]).buffer(1.2).buffer(-1.2)
road = road.intersection(REGION).difference(water.buffer(1)).difference(foot).simplify(.12)
kerb = road.buffer(.32, join_style=2, mitre_limit=2).difference(road).intersection(REGION).difference(foot)
grass = grass.difference(road.buffer(.32)).difference(water).difference(foot).simplify(.12)
hedge = grass.difference(grass.buffer(-.9)).buffer(-.05)
walk = unary_union([l.buffer(1.7) for l in walks]).intersection(REGION).difference(unary_union([road.buffer(.32), water, foot, grass.buffer(-.01)]))
walk = walk.difference(lake.buffer(9))
prom = lake.buffer(9).difference(lake.buffer(.6)).intersection(REGION).difference(unary_union([road.buffer(.32), foot, grass, water]))
coping = water.buffer(.6, join_style=2, mitre_limit=2).difference(water).intersection(REGION).difference(foot)
base = REGION.difference(unary_union([road.buffer(.32), water.buffer(.6, join_style=2, mitre_limit=2), grass, foot, prom, walk, pools]))

# ---- markings ----
ends = {}
for r in roads:
    for c in (r['line'].coords[0], r['line'].coords[-1]): ends[(round(c[0]), round(c[1]))] = ends.get((round(c[0]), round(c[1])), 0) + 1
junction = unary_union([Point(k).buffer(9) for k, n in ends.items() if n > 2]) if ends else Polygon()
marks = []
def dash(line, on, off, w):
    s = 0
    while s < line.length:
        if on >= 0:
            seg = shapely.ops.substring(line, s, min(s + on, line.length)); s += on + off
        if seg.length > .4: marks.append(seg.buffer(w / 2, cap_style=2))
for r in roads:
    if r['lanes'] < 2: continue
    lw = (r['w'] - 1) / r['lanes']
    for i in range(r['lanes'] + 1):
        o = -r['w'] / 2 + .5 + i * lw
        try: l = r['line'].offset_curve(o) if abs(o) > .05 else r['line']
        except Exception: continue
        for g in getattr(l, 'geoms', [l]):
            if g.is_empty or g.length < 3: continue
            if i in (0, r['lanes']): marks.append(g.buffer(.07, cap_style=2))
            else: dash(g, 3, 5, .16)
marks = unary_union(marks).difference(junction).intersection(road.buffer(-.25))
zebra, zone = [], []
rt = STRtree([r['line'] for r in roads])
for c in cross:
    if not REGION.contains(c): continue
    r = roads[rt.nearest(c)]
    if r['line'].distance(c) > 6: continue
    s = r['line'].project(c); a, b = r['line'].interpolate(max(0, s - 1)), r['line'].interpolate(min(r['line'].length, s + 1))
    d = np.array([b.x - a.x, b.y - a.y]); d /= max(np.linalg.norm(d), 1e-6); n = np.array([-d[1], d[0]]); o = np.array([r['line'].interpolate(s).x, r['line'].interpolate(s).y])
    zone.append(Point(o).buffer(r['w'] / 2 + 2))
    k = -r['w'] / 2 + .35
    while k < r['w'] / 2 - .3:
        q = [o + n * k - d * 1.8, o + n * (k + .5) - d * 1.8, o + n * (k + .5) + d * 1.8, o + n * k + d * 1.8]
        zebra.append(Polygon(q)); k += 1.0
marks = unary_union([marks.difference(unary_union(zone)) if zone else marks] + zebra).intersection(road)
road = road.difference(marks)

# ---- things that stand on the ground ----
free = REGION.buffer(-3).difference(unary_union([water.buffer(1.2), foot.buffer(1.5), road.buffer(1.0)]))
prep = shapely.prepared.prep(free)
def along(geom, step, jitter=0.):
    res = []
    for g in getattr(geom, 'geoms', [geom]):
        for ring in ([g] if g.geom_type == 'LineString' else [g.exterior, *g.interiors] if g.geom_type == 'Polygon' else []):
            n = int(ring.length // step)
            for i in range(n):
                s = (i + .5) * ring.length / n + rnd.uniform(-jitter, jitter)
                p, q = ring.interpolate(s), ring.interpolate(min(s + .5, ring.length))
                res.append((p.x, p.y, math.atan2(q.y - p.y, q.x - p.x)))
    return res
def spread(pts, gap, taken):
    keep = []
    for p in pts:
        if all((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 > gap * gap for q in taken) and prep.contains(Point(p[0], p[1])):
            keep.append(p); taken.append(p)
    return keep
taken = []
palms = spread([(*proj(e), 0.) for e in els if e['type'] == 'node' and tag(e, 'natural') == 'tree'], 2.5, taken)
for e in els:
    if tag(e, 'natural') == 'tree_row' and 'geometry' in e: palms += spread(along(LineString([proj(p) for p in e['geometry']]), 7), 5, taken)
big = unary_union([r['line'].buffer(r['w'] / 2) for r in roads if r['kind'] in ('primary', 'secondary', 'tertiary', 'residential', 'unclassified')])
palms += spread(along(big.buffer(2.6).simplify(.5), 10, .5), 7.5, taken)
palms += spread(along(lake.buffer(7.5), 11, .5), 8, taken)
trees = []
for g in parts(grass.buffer(-2)):
    x0, y0, x1, y1 = g.bounds
    trees += spread([(rnd.uniform(x0, x1), rnd.uniform(y0, y1), rnd.random() * 6.28) for _ in range(int(g.area / 55) + 1)], 5.5, taken) if g.area < 9000 else spread(along(g.buffer(-3), 8, 2) + along(g.buffer(-10), 14, 4), 6, taken)
trees = [t for t in trees if grass.contains(Point(t[0], t[1]))]
# paved squares: groves of palms in a loose grid, clear of the water's edge and the doors
square = base.buffer(-5).difference(foot.buffer(4)).difference(lake.buffer(14)); sq = shapely.prepared.prep(square); grove = shapely.prepared.prep(unary_union([Point(rnd.uniform(-430, 560), rnd.uniform(-600, 200)).buffer(rnd.uniform(16, 34)) for _ in range(150)]))
palms += spread([(x + rnd.uniform(-.8, .8), y + rnd.uniform(-.8, .8), 0.) for x in range(-425, 556, 9) for y in range(-595, 196, 9) if sq.contains(Point(x, y)) and grove.contains(Point(x, y))], 6.5, taken)
lamps = spread(along(big.buffer(1.5).simplify(.5), 26), 14, [])
lampsP = spread(along(lake.buffer(3.2), 15), 9, [])
bench = spread(along(lake.buffer(5.2), 21, 3), 6, [])
bollard = spread(along(road.buffer(.9).simplify(.3), 14), 5, [])
rail = [list(map(list, l.coords)) for l in getattr(lake.buffer(.45).simplify(.1).boundary, 'geoms', [lake.buffer(.45).simplify(.1).boundary])]
cars, onroad = [], shapely.prepared.prep(road.buffer(.5).intersection(REGION.buffer(-4)))
for r in roads:
    if r['line'].length < 14: continue
    lw = (r['w'] - 1) / r['lanes']
    for i in range(r['lanes']):
        o = -r['w'] / 2 + .5 + (i + .5) * lw
        l = r['line'].offset_curve(o) if abs(o) > .05 else r['line']
        for g in getattr(l, 'geoms', [l]):
            if g.is_empty: continue
            s = rnd.uniform(4, 26)
            while s < g.length - 6:
                p, q = g.interpolate(s), g.interpolate(s + 1)
                a = math.atan2(q.y - p.y, q.x - p.x)
                if not r['oneway'] and o > 0: a += math.pi
                if onroad.contains(p): cars.append((p.x, p.y, a, rnd.randrange(3)))
                s += rnd.uniform(8, 20) if rnd.random() < .45 else rnd.uniform(20, 60)
ct = []
cars = [c for c in cars if all((c[0] - q[0]) ** 2 + (c[1] - q[1]) ** 2 > 42 for q in ct) and not ct.append(c)]
people = []
def crowd(g, n):
    x0, y0, x1, y1 = g.bounds; p2 = shapely.prepared.prep(g); k = 0
    while k < n:
        p = Point(rnd.uniform(x0, x1), rnd.uniform(y0, y1))
        if p2.contains(p):
            k += 1; people.append((p.x, p.y, rnd.random() * 6.28, rnd.randrange(4)))
            if rnd.random() < .45: a = rnd.random() * 6.28; people.append((p.x + .75 * math.cos(a), p.y + .75 * math.sin(a), rnd.random() * 6.28, rnd.randrange(4)))
crowd(prom.intersection(lake.buffer(8)), 210); crowd(walk, 130)

def tri(g):
    """Polygons -> flat vertex and index lists."""
    V, I = [], []
    for p in parts(g):
        p = shapely.geometry.polygon.orient(p, 1)
        rs = [list(p.exterior.coords)[:-1]] + [list(r.coords)[:-1] for r in p.interiors]
        v = np.array([c[:2] for r in rs for c in r], np.float64)
        idx = earcut.triangulate_float64(v, np.cumsum([len(r) for r in rs]).astype(np.uint32))
        I += [int(i) + len(V) for i in idx]; V += v.round(3).tolist()
    return {'v': V, 'i': I}

ring = lambda p: [[round(c[0], 3), round(c[1], 3)] for c in list(shapely.geometry.polygon.orient(p, 1).exterior.coords)[:-1]]
edges = lambda g: [[[round(c[0], 3), round(c[1], 3)] for c in r.coords] for p in parts(g) for r in (p.exterior, *p.interiors)]

# ---- building masses ----
# Each mass is a footprint with a height and a style. Old Town blocks are cut into cubes of different heights, the
# way the real ones are massed. Every wall edge then learns how high its neighbour stands, so walls start on roofs.
STYLE = {  # id: (style, height or None to keep the map's, levels of setback at the top in metres)
    532836513: ('address', 256), 1047612085: ('wave', 230), 1047612084: ('wave', 260), 1047612082: ('primo', 330), 532836482: ('stone', 115), 532836483: ('stone', 90),
    838984831: ('curve', 250), 838984833: ('curve', 98), 1047612077: ('dark', 279), 1047612078: ('glassy', 280), 1529564060: ('glassy', 262), 1529564059: ('glassy', 171),
    934736560: ('veil', 168), 532836514: ('veil', 141), 532833875: ('stone', 134), 532833876: ('stone', 155), 532833871: ('stone', 120), 532833868: ('stone', 120), 532833866: ('stone', 160),
    532833864: ('stone', 125), 106309509: ('curve', 192), 1047612079: ('wave', 172), 723560000: ('dark', 193), 475848632: ('opera', 30), 18195959: ('mall', 21), 723559997: ('podium', 14),
    1041684723: ('podium', 18), 723558047: ('curve', 264),  # Address Sky View: the map gives its whole site the towers' height
    47516030: ('mall', 24), 532855111: ('stone', 134), 532855112: ('stone', 134), 532855113: ('stone', 134), 1472040127: ('glassy', 170), 723559993: ('dark', 200), 723559994: ('dark', 150),
}
masses = []
for b in blds:
    p, c = b['poly'], b['poly'].centroid
    if b['id'] == 446646206 or not (p.intersects(REGION) or b['h'] >= 40): continue
    old = (90 < c.x < 560 and c.y < -195 and b['id'] not in STYLE and b['id'] != 47515674) or b['id'] in (1715611, 126601134)
    if b['id'] in STYLE: st, h = STYLE[b['id']]
    elif old: st, h = 'old', b['h'] or 14
    elif p.area > 900 and b['h'] < 40: st, h = 'podium', min(b['h'] or 13, 18)
    elif b['h'] >= 40 and not p.intersects(REGION): st, h = ('curve', 'glassy', 'stone')[b['id'] % 3], b['h']
    else: st, h = ('stone', b['h']) if b['h'] > 40 else ('pavilion', max(b['h'], 5))
    if b['id'] == 47515674: st, h = 'podium', 15
    if st == 'stone' and 532833864 <= b['id'] <= 532833877 and b['h'] < 40: st, h = 'podium', 18
    if st != 'old': masses.append({'id': b['id'], 'style': st, 'h': float(h), 'poly': p}); continue
    # cubes on the block's own axes
    r = p.minimum_rotated_rectangle; q = np.array(r.exterior.coords); e = q[1] - q[0]; a = math.atan2(e[1], e[0])
    rp = shapely.affinity.rotate(p, -a, origin=(0, 0), use_radians=True); x0, y0, x1, y1 = rp.bounds
    xs, ys = [x0], [y0]
    while xs[-1] < x1: xs.append(xs[-1] + rnd.uniform(9, 16))
    while ys[-1] < y1: ys.append(ys[-1] + rnd.uniform(9, 16))
    by = {}
    for i in range(len(xs) - 1):
        for j in range(len(ys) - 1):
            g = rp.intersection(box(xs[i], ys[j], xs[i + 1], ys[j + 1]))
            if g.area < 4: continue
            dh = rnd.choice([-7, -3.5, -3.5, 0, 0, 0, 3.5]) if h > 9 else rnd.choice([0, 0, 3.5])
            by.setdefault(max(4.5, round((h + dh) / 3.5) * 3.5 + .5), []).append(g)
    for hh, gs in by.items():
        for g in parts(shapely.affinity.rotate(unary_union(gs).buffer(.01), a, origin=(0, 0), use_radians=True)):
            if g.area > 12: masses.append({'id': b['id'], 'style': 'old', 'h': hh, 'poly': g.simplify(.1)})
# Address Sky View has two towers and the map only draws one: the other is its twin, turned about the middle of the site
site, one = [next((m['poly'] for m in masses if m['id'] == i), None) for i in (1041684723, 723558047)]
if site is not None and one is not None: masses.append({'id': 723558048, 'style': 'curve', 'h': 237., 'poly': shapely.affinity.rotate(one, 180, origin=site.centroid).buffer(-.5).intersection(site.buffer(-3))})
# the valleys between the Burj's wings are narrower than the map draws them: close them, lower ones first to stop
done = Polygon()
for T in (660, 545, 360, 160):
    u = unary_union([b['poly'] for b in burj_parts if b['h'] >= T]); g = u.buffer(5).buffer(-5).difference(unary_union([b['poly'] for b in burj_parts])).difference(done)
    done = done.union(g); burj_parts += [{'h': float(T - 12), 'poly': shapely.geometry.polygon.orient(q.simplify(.08), 1)} for q in parts(g) if q.area > 2]
for k, b in enumerate(sorted(burj_parts, key=lambda b: b['h'])): masses.append({'id': 446646206, 'style': 'burj', 'h': b['h'], 'poly': b['poly']})
for m in masses: m['poly'] = shapely.geometry.polygon.orient(max(parts(m['poly']), key=lambda q: q.area), 1)
mt = STRtree([m['poly'] for m in masses])
def cells(p, s):
    x0, y0, x1, y1 = p.bounds; pp = shapely.prepared.prep(p); res = []
    for i in range(int(x0 // s), int(x1 // s) + 1):
        for j in range(int(y0 // s), int(y1 // s) + 1):
            c = box(i * s, j * s, (i + 1) * s, (j + 1) * s)
            if pp.contains(c): res.append([i * s, j * s, (i + 1) * s, j * s, (i + 1) * s, (j + 1) * s, i * s, (j + 1) * s])
            elif pp.intersects(c):
                a = tri(p.intersection(c)); v = a['v']
                for k in range(0, len(a['i']), 3): q = [v[n] for n in a['i'][k:k + 3]]; res.append([x for c2 in q for x in c2])
    return [[round(x, 2) for x in c] for c in res]
def finish(m):
    p = m['poly']; rs = []
    near = [masses[i] for i in mt.query(p.buffer(1)) if masses[i] is not m]
    for r in (p.exterior, *p.interiors):
        c = list(r.coords); e = []
        for a, b in zip(c, c[1:]):
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            if L < .02: continue
            n = max(1, int(L // 24)) if near else 1
            for k in range(n):
                s, f = [(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) for t in (k / n, (k + 1) / n)]
                q = Point((s[0] + f[0]) / 2 + (b[1] - a[1]) / L * .25, (s[1] + f[1]) / 2 - (b[0] - a[0]) / L * .25)
                z = max([o['h'] for o in near if o['poly'].contains(q)], default=0.)
                e.append([round(v, 3) for v in (*s, *f, min(z, m['h']))])
        rs.append(e)
    top = p.difference(unary_union([o['poly'] for o in near if o['h'] > m['h'] or (o['h'] == m['h'] and id(o) < id(m))])) if near else p
    big = p.area > 60 and m['style'] not in ('burj', 'old')
    off = {str(k): ring(max(parts(p.buffer(k, join_style=2, mitre_limit=2).simplify(.2)), key=lambda g: g.area)) for k in ((-2.5, -5, -8, 4, 8, 12) if big else ()) if parts(p.buffer(k))}
    return {'id': m['id'], 'style': m['style'], 'h': m['h'], 'edges': rs, 'roof': cells(top, 5 if m['style'] == 'mall' else 4 if m['style'] in ('podium', 'opera') else 3) if not top.is_empty else [], 'off': off, 'c': [round(p.centroid.x, 2), round(p.centroid.y, 2)], 'area': round(p.area)}
massout = [finish(m) for m in masses]
drop = [ring(b['poly']) for b in blds if any(m['id'] == b['id'] for m in masses) or b['id'] == 446646206]

plan = {
    'region': REGION.bounds, 'masses': massout, 'drop': drop,
    'areas': {k: tri(g) for k, g in (('base', base), ('road', road), ('kerb', kerb), ('grass', grass), ('walk', walk), ('prom', prom), ('coping', coping), ('marks', marks), ('water', water), ('pool', pools.difference(foot)))},
    'kerbs': edges(kerb), 'waterEdge': edges(water), 'hedge': edges(grass.buffer(-.45)), 'lake': ring(lake), 'rail': rail,
    'buildings': [{'id': b['id'], 'h': b['h'], 'name': b['name'], 'ring': ring(b['poly'])} for b in blds],
    'burj': [{'h': p['h'], 'ring': ring(p['poly'])} for p in burj_parts],
    'steps': [[list(c) for c in l.coords] for l in steps],
    **{k: [[round(float(x), 3) for x in p] for p in v] for k, v in (('palms', palms), ('trees', trees), ('lamps', lamps), ('lampsP', lampsP), ('bench', bench), ('bollard', bollard), ('cars', cars), ('people', people))},
}
json.dump(plan, open(out, 'w'))
print({k: (round(sum(p.area for p in parts(g)))) for k, g in dict(base=base, road=road, grass=grass, walk=walk, prom=prom, marks=marks, water=water).items()})
print('masses', len(massout), 'roof cells', sum(len(m['roof']) for m in massout), 'edges', sum(len(r) for m in massout for r in m['edges']))
print({k: len(plan[k]) for k in ('buildings', 'burj', 'palms', 'trees', 'lamps', 'lampsP', 'bench', 'bollard', 'cars', 'people', 'steps')})
if len(sys.argv) > 3:
    from PIL import Image, ImageDraw
    K = 2; im = Image.new('RGB', (990 * K, 800 * K), (255, 0, 255)); d = ImageDraw.Draw(im); P = lambda p: ((p[0] + 430) * K, (200 - p[1]) * K)
    for k, c in dict(base=(214, 203, 184), walk=(196, 176, 150), prom=(225, 215, 200), coping=(240, 240, 235), road=(70, 70, 74), kerb=(190, 190, 190), marks=(250, 250, 250), grass=(110, 150, 70), water=(70, 200, 205), pool=(40, 110, 230)).items():
        a = plan['areas'][k]
        for i in range(0, len(a['i']), 3): d.polygon([P(a['v'][j]) for j in a['i'][i:i + 3]], fill=c)
    for b in plan['buildings']: d.polygon([P(p) for p in b['ring']], outline=(60, 40, 20))
    for b in plan['burj']: d.polygon([P(p) for p in b['ring']], outline=(180, 0, 0))
    for k, c, r in (('palms', (0, 90, 0), 4), ('trees', (0, 140, 40), 3), ('lamps', (255, 160, 0), 2), ('lampsP', (255, 200, 0), 2), ('cars', (200, 0, 0), 3), ('people', (0, 0, 200), 1)):
        for p in plan[k]: x, y = P(p); d.ellipse((x - r, y - r, x + r, y + r), fill=c)
    im.save(sys.argv[3])
