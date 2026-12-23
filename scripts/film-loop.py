"""The moving picture at the top of the README: noon to night over Downtown in a few seconds, from the drawn 4K clip.

  python scripts/film-loop.py <v0.2 wide clip> docs/loop.webp
"""
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

clip, out = sys.argv[1], sys.argv[2]
W, H, FPS, START, END, LENGTH, FADE, QUALITY = 1280, 720, 15, 4.0, 19.6, 6.0, 0.8, 78
credit = Image.new("RGBA", (W, H))
draw, font = ImageDraw.Draw(credit), ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 15)
for dx, fill in ((1, (0, 0, 0, 190)), (0, (255, 251, 244, 255))):
    draw.text((W - 14 + dx, H - 12 + dx), "Map data © OpenStreetMap contributors", font=font, fill=fill, anchor="rs")
label = Path(out).with_suffix(".credit.png")
credit.save(label)
# Every n-th frame, sped up; the last moments dissolve into the first, so that it starts again without a cut.
graph = (f"[0:v]setpts=(PTS-STARTPTS)*{LENGTH / (END - START)},fps={FPS},scale={W}:{H}:flags=lanczos,format=rgb24,split[a][b];"
         f"[b]trim=end={FADE},setpts=PTS-STARTPTS[head];[a]trim=start={FADE},setpts=PTS-STARTPTS[tail];"
         f"[tail][head]xfade=transition=fade:duration={FADE}:offset={LENGTH - 2 * FADE}[l];[l][1:v]overlay[o]")
subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(START), "-t", str(END - START), "-i", clip, "-i", str(label), "-filter_complex", graph, "-map", "[o]",
                "-c:v", "libwebp_anim", "-pix_fmt", "yuv420p", "-quality", str(QUALITY), "-compression_level", "4", "-loop", "0", out], check=True)
label.unlink()
