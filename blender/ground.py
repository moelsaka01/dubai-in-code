"""Pack CC0 ground photographs from Poly Haven into the one strip the app loads.

    python blender/ground.py <dir with the 1K diffuse JPGs> public/textures

Each layer is stored as its ratio to its own mean colour, halved (0.5 = average). The shaders multiply it into the
colours they already have, so the photographs add grain, joints and stains without changing the palette.
"""
import sys, os
import numpy as np
from PIL import Image

NAMES = ['aerial_sand', 'concrete_pavers_02', 'asphalt_02', 'sparse_grass', 'tarred_gravel', 'aerial_beach_01']
CONTRAST = [1.0, .9, .8, .7, .8, 1.5]
src, out = sys.argv[1:3]
strip = []
for name, k in zip(NAMES, CONTRAST):
    a = np.asarray(Image.open(os.path.join(src, name + '.jpg')).convert('RGB').resize((512, 512), Image.LANCZOS), np.float32) / 255
    a = np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
    r = a / a.mean((0, 1))
    grey = r.mean(2, keepdims=True)
    r = grey + (r - grey) * .5
    strip.append(np.flipud(np.clip((1 + (r - 1) * k) * .5, 0, 1)))
p = os.path.join(out, 'ground.webp')
Image.fromarray((np.hstack(strip) * 255 + .5).astype(np.uint8)).save(p, quality=84, method=6)
print(p, os.path.getsize(p) // 1024, 'KB')
