"""Contact sheet of before/after stills: python scripts/sheet.py out.jpg <beforeDir> <afterDir> view1,view2 [--crop x,y,w,h]"""
import sys
from PIL import Image
out, a, b, views = sys.argv[1:5]
crop = [int(v) for v in sys.argv[6].split(',')] if len(sys.argv) > 6 else None
rows = []
for v in views.split(','):
    pair = [Image.open(f'{d}/{v}.png').convert('RGB') for d in (a, b)]
    if crop: pair = [p.crop((crop[0], crop[1], crop[0] + crop[2], crop[1] + crop[3])) for p in pair]
    rows.append(pair)
w, h = rows[0][0].size
s = Image.new('RGB', (w * 2 + 8, (h + 8) * len(rows) - 8), 'white')
for i, (p, q) in enumerate(rows):
    s.paste(p, (0, i * (h + 8))); s.paste(q, (w + 8, i * (h + 8)))
s.save(out, quality=88)
