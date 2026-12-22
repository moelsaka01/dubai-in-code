"""Pack the .npz layers from blender/facades.py into the three atlases the app loads.

    python blender/pack.py <npzDir> public/textures [--preview sheet.jpg]

Atlas: 5 columns of 512 px layers, layer i at (i % 5, i // 5), each stored bottom row first (texture order).
  facade-color   surface colour, sRGB
  facade-data    glass, occlusion, depth (0 = 1.7 m in front of the wall, 1 = 2.3 m behind it)
  facade-night   light of the rooms, sqrt(linear / NIGHT_MAX); each layer is scaled so its brighter rooms are 1
"""
import sys, glob, os
import numpy as np
from PIL import Image

src, out = sys.argv[1:3]
NIGHT_MAX, COLS = 6.0, 5
files = sorted(glob.glob(os.path.join(src, '*.npz')))
layers = [np.load(f) for f in files]
px = layers[0]['glass'].shape[0]
rows = -(-len(layers) // COLS)
srgb = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 1e-6, None) ** (1 / 2.4) - .055)

def atlas(fn):
    a = np.zeros((rows * px, COLS * px, 3), np.float32)
    for i, l in enumerate(layers):
        r, c = divmod(i, COLS)
        a[r * px:(r + 1) * px, c * px:(c + 1) * px] = np.flipud(fn(l))
    return Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))

def soft(a):
    """3x3 blur that wraps: takes the grain off the occlusion pass."""
    for ax in (0, 1): a = (np.roll(a, 1, ax) + 2 * a + np.roll(a, -1, ax)) / 4
    return a

def night(l):
    lum = l['night'] @ np.array([.2126, .7152, .0722])
    lit = lum[lum > .02]
    return l['night'] / max(np.percentile(lit, 80) if lit.size else 1, .05)

maps = {
    'color': (atlas(lambda l: srgb(np.clip(l['albedo'], 0, 1))), 86),
    'data': (atlas(lambda l: np.dstack([l['glass'], soft(l['ao']), l['depth']])), 90),
    'night': (atlas(lambda l: np.sqrt(np.clip(night(l), 0, NIGHT_MAX) / NIGHT_MAX)), 84),
}
os.makedirs(out, exist_ok=True)
for k, (im, q) in maps.items():
    p = os.path.join(out, f'facade-{k}.webp'); im.save(p, quality=q, method=6)
    print(f'{p}  {im.size[0]}x{im.size[1]}  {os.path.getsize(p) / 1024:.0f} KB')
for f, l in zip(files, layers):
    lum = night(l) @ np.array([.2126, .7152, .0722])
    print(f"{os.path.basename(f)[:-4]:18} night mean {lum.mean():.2f} p95 {np.percentile(lum, 95):.2f}  glass {l['glass'].mean():.2f}  albedo {l['albedo'].mean():.2f}  ao {l['ao'].mean():.2f}")
if '--preview' in sys.argv:
    w = px * COLS
    s = Image.new('RGB', (w, rows * px * 2))
    for j, k in enumerate(('color', 'night')):
        for i in range(len(layers)):
            r, c = divmod(i, COLS)
            t = maps[k][0].crop((c * px, r * px, (c + 1) * px, (r + 1) * px)).transpose(Image.FLIP_TOP_BOTTOM)
            s.paste(t, (c * px, (r + j * rows) * px))
    s.resize((w * 3 // 5, rows * px * 6 // 5)).save(sys.argv[sys.argv.index('--preview') + 1], quality=88)
