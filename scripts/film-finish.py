"""Puts the demo together from what scripts/film.mjs drew: the v0.1 to v0.2 wipe, the credit, the title card, the exports.

  python scripts/film-finish.py <wide|tall> <v0.2 clip> <v0.1 clip, first seconds of the same shot> <out folder>

Needs ffmpeg and Pillow. The map credit is on every frame.
"""
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FPS, SECONDS, WIPE_AT, WIPE, CARD = 60, 24.0, 0.7, 1.15, 20.7
CREDIT, LINK = "Map data © OpenStreetMap contributors", "moelsaka01.github.io/dubai-in-code"
FONT = "C:/Windows/Fonts/{}.ttf"
cut, new, old, out = sys.argv[1], sys.argv[2], sys.argv[3], Path(sys.argv[4])
W, H = map(int, subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", new], capture_output=True, text=True, check=True).stdout.split("x"))
u = min(W, H) / 1080  # one pixel of a 1080 frame


def layer(name, texts, shade=None):
    """A see-through picture of the frame's size: text with a soft shadow, over an optional darkening."""
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    shadow = Image.new("L", (W, H), 0)
    d, s = ImageDraw.Draw(im), ImageDraw.Draw(shadow)
    for x, y, anchor, text, font, size in texts:
        s.text((x * u, y * u), text, font=ImageFont.truetype(FONT.format(font), round(size * u)), fill=200, anchor=anchor)
    im.paste((6, 6, 14), (0, 0), shadow.filter(ImageFilter.GaussianBlur(5 * u)))
    im.putalpha(shadow.filter(ImageFilter.GaussianBlur(5 * u)))
    if shade:
        im = Image.alpha_composite(Image.merge("RGBA", (*Image.new("RGB", (W, H), (5, 6, 14)).split(), shade)), im)
    d = ImageDraw.Draw(im)
    for x, y, anchor, text, font, size in texts:
        d.text((x * u, y * u), text, font=ImageFont.truetype(FONT.format(font), round(size * u)), fill=(255, 251, 244, 255), anchor=anchor)
    # Only the part with something in it, on even pixels: blending a whole 4K frame for one line of text takes far longer.
    x0, y0, x1, y1 = im.getbbox()
    box = (x0 // 2 * 2, y0 // 2 * 2, min(W, (x1 + 1) // 2 * 2), min(H, (y1 + 1) // 2 * 2))
    path = out / f"{cut}-{name}.png"
    im.crop(box).save(path)
    return path, f"x={box[0]}:y={box[1]}"


w, h = W / u, H / u
if cut == "wide":
    # dark on the left, where the words are; the tower stands on the right
    shade = Image.linear_gradient("L").rotate(90).resize((W, H)).point(lambda v: round(max(0, 215 - v * 1.25)))
    words = [(110, 400, "ls", "Dubai in Code", "seguisb", 92), (114, 462, "ls", "Downtown built with Python and Blender,", "segoeui", 34), (114, 508, "ls", "the rest generated from OpenStreetMap.", "segoeui", 34),
             (114, 604, "ls", "Live in your browser", "segoeui", 34), (114, 656, "ls", LINK, "seguisb", 42)]
    labels, credit = ((60, 100, "ls", "v0.1", "seguisb", 54), (w - 60, 100, "rs", "v0.2", "seguisb", 54)), (w - 28, h - 24, "rs", CREDIT, "segoeui", 20)
else:
    # dark at the foot, clear of the buttons the apps put over the last 300 pixels
    shade = Image.linear_gradient("L").resize((W, H)).point(lambda v: round(min(225, max(0, (v - 95) * 3))))
    m = w / 2
    words = [(m, 1250, "ms", "Dubai in Code", "seguisb", 104), (m, 1322, "ms", "Downtown built with Python and Blender,", "segoeui", 38), (m, 1372, "ms", "the rest generated from OpenStreetMap.", "segoeui", 38),
             (m, 1462, "ms", "Live in your browser", "segoeui", 38), (m, 1518, "ms", LINK, "seguisb", 46)]
    labels, credit = ((60, 210, "ls", "v0.1", "seguisb", 64), (w - 60, 210, "rs", "v0.2", "seguisb", 64)), (m, 1590, "ms", CREDIT, "segoeui", 24)

stills, at = zip(*[layer("old", [labels[0]]), layer("new", [labels[1]]), layer("card", words, shade), layer("credit", [credit])])
bar = max(2, round(3 * u))
over = "overlay=format=yuv420p10:eof_action=repeat"  # to the very last frame: that is where a player stops
hold = f"loop=loop=-1:size=1,setpts=N/{FPS}/TB,trim=end={SECONDS}"  # one decoded picture, held
graph = ";".join([
    f"[0:v]format=yuv420p10,trim=start={WIPE_AT},setpts=PTS-STARTPTS[n0]",
    f"[1:v]format=yuv420p10,trim=end={WIPE_AT + WIPE + 0.1},setpts=PTS-STARTPTS[o0]",
    f"[2:v]format=yuva420p10,{hold}[lo]", f"[5:v]format=yuva420p10,{hold}[cr]",
    f"[3:v]format=yuva420p10,{hold},fade=out:st=3:d=0.5:alpha=1[ln]", f"[n0][ln]{over}:{at[1]}:enable='lt(t,3.6)'[n1]", f"[o0][lo]{over}:{at[0]}[o1]",
    f"[o1][n1]xfade=transition=wipeleft:duration={WIPE}:offset={WIPE_AT}[x]",
    f"color=c=white:s={bar}x{H}:r={FPS}:d={WIPE_AT + WIPE}[bar]",
    f"[x][bar]overlay=format=yuv420p10:eof_action=pass:x='if(lt(t,{WIPE_AT}),-w-1,W*(1-(t-{WIPE_AT})/{WIPE})-w/2)'[y]",
    f"[4:v]format=yuva420p10,{hold},fade=in:st={CARD}:d=0.9:alpha=1[card]", f"[y][card]{over}:{at[2]}:enable='gte(t,{CARD})'[z]",
    f"[z][cr]{over}:{at[3]},noise=c0s=2:c0f=t+u[f]",  # a little noise, so that the darkened sky does not band in 8 bits
])
common = ["-t", str(SECONDS), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-movflags", "+faststart", "-an"]
small = "scale={}:{}:flags=lanczos+accurate_rnd,unsharp=3:3:0.25"
if cut == "wide":
    graph += f";[f]split[a][b];[b]{small.format(1920, 1080)}[c]"
    outputs = ["-map", "[a]", *common, "-preset", "fast", "-crf", "16", str(out / "dubai-in-code-4k.mp4"),
               "-map", "[c]", *common, "-preset", "medium", "-crf", "16", "-maxrate", "28M", "-bufsize", "40M", str(out / "dubai-in-code-1080p.mp4")]
else:
    graph += f";[f]{small.format(1080, 1920)}[c]"
    outputs = ["-map", "[c]", *common, "-preset", "medium", "-crf", "16", "-maxrate", "28M", "-bufsize", "40M", str(out / "dubai-in-code-vertical.mp4")]
pictures = [a for p in stills for a in ("-i", str(p))]
subprocess.run(["ffmpeg", "-y", "-v", "error", "-stats", "-filter_complex_threads", "8", "-i", new, "-i", old, *pictures, "-filter_complex", graph, *outputs], check=True)
