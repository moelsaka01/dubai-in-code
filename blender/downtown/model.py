"""Build the Downtown model once and keep it for the previews and bakes:  python blender/downtown/model.py <plan.json> <out dir>"""
import sys, os, json, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

def save(plan, out):
    import downtown as D
    main, flat, MESH, I, lights, jets, count = D.build(json.load(open(plan)))
    np.savez(os.path.join(out, 'model.npz'), mP=main[0], mM=main[1], mS=main[2], fP=flat[0], fM=flat[1], fS=flat[2])
    json.dump(dict(mesh={k: [v.tolist() for v in m] for k, m in MESH.items()}, inst=I, lights=[[float(c) for c in l[:4]] + [l[4]] for l in lights], jets=jets), open(os.path.join(out, 'model.json'), 'w'))
    return count, len(main[0]), len(flat[0])

def load(out):
    z = np.load(os.path.join(out, 'model.npz')); j = json.load(open(os.path.join(out, 'model.json')))
    mesh = {k: (np.array(p, np.float32), np.array(m, np.uint8), np.array(s, np.uint8)) for k, (p, m, s) in j['mesh'].items()}
    return (z['mP'], z['mM'], z['mS']), (z['fP'], z['fM'], z['fS']), mesh, j['inst'], j['lights'], j['jets']

def split(main, flat, region):
    """Roofs that reach past the top-down map are lit like walls instead."""
    x0, y0, x1, y1 = region; P = flat[0]; i = ((P[..., 0] > x0 - .01) & (P[..., 0] < x1 + .01) & (P[..., 1] > y0 - .01) & (P[..., 1] < y1 + .01)).all(1)
    return tuple(np.concatenate([a, b[~i]]) for a, b in zip(main, flat)), tuple(b[i] for b in flat)

if __name__ == '__main__': t = time.time(); print(save(*sys.argv[1:3]), round(time.time() - t), 's')
