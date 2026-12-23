"""Build the Downtown model once and keep it for the previews and bakes:  python blender/downtown/model.py <plan.json> <out dir>"""
import sys, os, json, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

def size(P):
    a, b = np.linalg.norm(P[:, 1] - P[:, 0], axis=1), np.linalg.norm(P[:, 3] - P[:, 0], axis=1); return np.minimum(a, b), np.sqrt(a * b)

def save(plan, out):
    import downtown as D, shapes
    p = json.load(open(plan)); main, flat, MESH, I, lights, jets, count, G = D.build(p); far, *_, FG = D.build(p, True)
    t, s = size(far[0]); keep = (far[1] >= 64) | (t >= .55) & (s >= .9) | (far[1] == shapes.ID['bsteel']) & (t >= .28); far, FG = [a[keep] for a in far], FG[keep]
    t, s = size(flat[0]); P = flat[0]; x0, y0, x1, y1 = p['region']; o = ~((P[..., 0] > x0 - .01) & (P[..., 0] < x1 + .01) & (P[..., 1] > y0 - .01) & (P[..., 1] < y1 + .01)).all(1)  # roofs past the top-down map
    far, FG = [np.concatenate([a, b[o]]) for a, b in zip(far, flat)], np.r_[FG, np.full(o.sum(), 998, FG.dtype)]
    np.savez(os.path.join(out, 'model.npz'), mP=main[0], mM=main[1], mS=main[2], mG=G, fP=flat[0], fM=flat[1], fS=flat[2], cP=far[0], cM=far[1], cS=far[2], cG=FG)
    json.dump(dict(mesh={k: [v.tolist() for v in m] for k, m in MESH.items()}, inst=I, lights=[[float(c) for c in l[:4]] + [l[4]] for l in lights], jets=jets, styles=shapes.STYLES), open(os.path.join(out, 'model.json'), 'w'))
    return count, len(main[0]), len(flat[0]), 'far copy', len(far[0]), 'painted', int((far[1] >= 64).sum()), 'styles', len(shapes.STYLES)

def load(out):
    z = np.load(os.path.join(out, 'model.npz')); j = json.load(open(os.path.join(out, 'model.json')))
    mesh = {k: (np.array(p, np.float32), np.array(m, np.uint8), np.array(s, np.uint8)) for k, (p, m, s) in j['mesh'].items()}
    return (z['mP'], z['mM'], z['mS'], z['mG']), (z['fP'], z['fM'], z['fS']), mesh, j['inst'], j['lights'], j['jets'], (z['cP'], z['cM'], z['cS'], z['cG']), j['styles']

def split(main, flat, region):
    """Roofs that reach past the top-down map are lit like walls instead."""
    x0, y0, x1, y1 = region; P = flat[0]; i = ((P[..., 0] > x0 - .01) & (P[..., 0] < x1 + .01) & (P[..., 1] > y0 - .01) & (P[..., 1] < y1 + .01)).all(1); o = [b[~i] for b in flat] + [np.full((~i).sum(), 998, np.int16)]
    return tuple(np.concatenate([a, b]) for a, b in zip(main, o)), tuple(b[i] for b in flat)

if __name__ == '__main__': t = time.time(); print(save(*sys.argv[1:3]), round(time.time() - t), 's')
