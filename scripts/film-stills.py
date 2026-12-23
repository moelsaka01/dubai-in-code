"""The README pictures and the link preview, from stills drawn by scripts/film.mjs at 3840 x 2160 and scaled down.

  python scripts/film-stills.py <folder with v0.2 stills> <folder with v0.1 stills>

Expects hero, day, night and card from v0.2, and day and night from v0.1, each named <cut>-0.00.png.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

new, old = Path(sys.argv[1]), Path(sys.argv[2])


def font(name, size):
    return ImageFont.truetype(f"C:/Windows/Fonts/{name}.ttf", size)


def still(folder, cut, size):
    im = Image.open(folder / f"{cut}-0.00.png").convert("RGB")
    w, h = im.size
    keep = min(w, round(h * size[0] / size[1])), min(h, round(w * size[1] / size[0]))
    left, top = (w - keep[0]) // 2, (h - keep[1]) // 2
    im = im.crop((left, top, left + keep[0], top + keep[1])).resize(size, Image.LANCZOS)
    return im.filter(ImageFilter.UnsharpMask(0.6, 35, 0))


def save(im, path, quality=90):
    im.save(path, quality=quality, optimize=True, progressive=True, subsampling=0)


save(still(new, "hero", (1920, 1080)), "docs/hero.jpg")
for cut in ("day", "night"):
    save(still(new, cut, (1600, 900)), f"docs/{cut}.jpg")

w, h, gap, top = 1200, 675, 8, 48
sheet = Image.new("RGB", (2 * w + gap, top + 2 * h + gap), (18, 18, 20))
draw = ImageDraw.Draw(sheet)
for i, (folder, name) in enumerate(((old, "v0.1"), (new, "v0.2"))):
    draw.text((i * (w + gap) + 12, 6), name, font=font("segoeui", 26), fill="white")
    for j, cut in enumerate(("day", "night")):
        sheet.paste(still(folder, cut, (w, h)), (i * (w + gap), top + j * (h + gap)))
save(sheet, "docs/v01-v02.jpg", 86)

# The link preview: 1200 x 630, words on the left, the tower on the right.
card = still(new, "card", (1200, 630))
words = [((56, 64), "Dubai in Code", font("seguisb", 62)), ((60, 150), "Downtown built with Python and Blender,", font("segoeui", 27)),
         ((60, 186), "the rest from OpenStreetMap.", font("segoeui", 27)), ((60, 222), "Live in your browser.", font("segoeui", 27))]
shadow = Image.new("L", card.size, 0)
for at, text, f in words:
    ImageDraw.Draw(shadow).text(at, text, font=f, fill=190)
card = Image.composite(Image.new("RGB", card.size, (12, 10, 24)), card, shadow.filter(ImageFilter.GaussianBlur(9)))
draw = ImageDraw.Draw(card)
for at, text, f in words:
    draw.text(at, text, font=f, fill=(255, 250, 242))
text, f = "Map data © OpenStreetMap contributors", font("segoeui", 17)
x = 1200 - draw.textlength(text, font=f) - 20
draw.text((x + 1, 597), text, font=f, fill=(0, 0, 0))
draw.text((x, 596), text, font=f, fill=(240, 236, 228))
save(card, "public/og.jpg")
