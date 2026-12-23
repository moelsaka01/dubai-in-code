"""Leaves and palm fronds for the browser:  python blender/downtown/foliage.py <leaves_diff> <leaves_alpha> <trunk_diff> public/downtown

The leaves are the scans of Poly Haven's Jacaranda Tree (CC0, https://polyhaven.com/a/jacaranda_tree), gathered here into
sprays the size of a card; the frond is drawn, leaflet by leaflet. One 1024 px picture: top half the frond, bottom half two sprays,
with a strip of bark between them."""
import sys, math, random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

diff, alpha, bark, out = sys.argv[1:5]; r = random.Random(3)
c = Image.open(diff).convert('RGB').resize((1024, 1024)); a = Image.open(alpha).convert('L').resize((1024, 1024)); src = c.copy(); src.putalpha(a)
LEAVES = [src.crop(b) for b in ((160, 20, 1024, 490), (0, 330, 445, 720), (245, 600, 1024, 1024))]
LEAVES = [l if k < 2 else l.transpose(Image.FLIP_LEFT_RIGHT) for k, l in enumerate(LEAVES)]  # stalk on the left

def tone(im, k, warm=0.):
    v = np.asarray(im).astype(np.float32); v[..., :3] *= np.array([k * (1 + warm), k, k * (1 - warm)]); return Image.fromarray(np.clip(v, 0, 255).astype(np.uint8), 'RGBA')

def spray(n, size=512):
    """Leaves fanned round a twig, the lower ones darker, as a bough looks from outside the crown."""
    im = Image.new('RGBA', (size * 2, size * 2)); m = size
    for i in range(n):
        d = i / n; l = r.choice(LEAVES); w = int(size * r.uniform(.62, .86)); l = l.resize((w, int(l.height * w / l.width * r.uniform(.8, 1.05))), Image.LANCZOS)
        pad = Image.new('RGBA', (w * 2, w * 2)); pad.paste(l, (w, w - l.height // 2)); t = r.uniform(0, 360); pad = tone(pad.rotate(t, Image.BICUBIC), .38 + .72 * d + r.uniform(-.06, .06), r.uniform(-.05, .10))
        q = r.uniform(0, .20) * size; b = r.uniform(0, 6.28); im.alpha_composite(pad, (int(m + q * math.cos(b) - w), int(m + q * math.sin(b) - w)) if m + q * math.cos(b) - w >= 0 and m + q * math.sin(b) - w >= 0 else (max(0, int(m - w)), max(0, int(m - w))))
    return im.resize((size, size), Image.LANCZOS)

def frond(w=1024, h=512, k=3):
    """A date palm's leaf laid flat: a tapering rib with stiff leaflets raked forward."""
    im = Image.new('RGBA', (w * k, h * k)); d = ImageDraw.Draw(im); W, H = w * k, h * k; mid = H / 2
    for layer in range(2):
        n = 86
        for i in range(n):
            t = (i + .5 * layer + r.uniform(-.3, .3)) / n; x = W * (.10 + .86 * t); L = H * .50 * (math.sin(math.pi * min(1, .16 + t * .92)) ** .55) * r.uniform(.86, 1.02)
            for s in (1, -1):
                rake = math.radians(56 - 26 * t + r.uniform(-7, 7)); dx, dy = math.cos(rake) * L * .92, math.sin(rake) * L * s; wd = H * .011 * r.uniform(.8, 1.2); g = (.62 if layer == 0 else 1.) * r.uniform(.78, 1.12); y = r.random()
                col = tuple(int(min(255, v * g)) for v in ((112, 124, 78) if y < .8 else (146, 138, 84))); p = (-math.sin(rake) * s * wd, math.cos(rake) * wd)
                d.polygon([(x - p[0] * .5, mid - p[1] * .5), (x + dx * .45 - p[0], mid + dy * .45 - p[1]), (x + dx, mid + dy * .985), (x + dx * .45 + p[0], mid + dy * .45 + p[1]), (x + p[0] * .5, mid + p[1] * .5)], fill=col + (255,))
    d.polygon([(0, mid - H * .022), (W * .97, mid - H * .003), (W * .97, mid + H * .003), (0, mid + H * .022)], fill=(150, 140, 92, 255)); return im.resize((w, h), Image.LANCZOS)

im = Image.new('RGBA', (1024, 1024)); im.paste(frond(), (0, 0)); s1, s2 = spray(26, 448), spray(26, 448); im.paste(s1, (0, 576)); im.paste(s2, (512, 576))
b = Image.open(bark).convert('RGBA').resize((1024, 64), Image.LANCZOS); im.paste(b, (0, 512))
v = np.asarray(im).astype(np.float32); al = v[..., 3:] / 255  # spread colour into the clear parts so that mips do not darken the rims
col = v[..., :3] * al; w = al.copy()
for k in (2, 6, 18, 50):
    f = lambda z: np.asarray(Image.fromarray(np.clip(z, 0, 255).astype(np.uint8)).filter(ImageFilter.BoxBlur(k))).astype(np.float32)
    cb, wb = f(col), f(np.repeat(w * 255, 3, 2)) / 255; fill = cb / np.maximum(wb, 1e-3); m = (w < .02) & (wb[..., :1] > .02); col = np.where(m, fill, col); w = np.where(m, 1., w)
col = np.where(al > .02, v[..., :3], col); Image.fromarray(np.concatenate([col, v[..., 3:]], 2).astype(np.uint8), 'RGBA').save(out + '/foliage.webp', quality=82, alpha_quality=80, method=6, exact=True)
import os; print(os.path.getsize(out + '/foliage.webp'))
bg = Image.new('RGBA', im.size, (90, 110, 150, 255)); bg.alpha_composite(im); bg.convert('RGB').save(sys.argv[5]) if len(sys.argv) > 5 else None
