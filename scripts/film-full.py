"""The full video, 48.5 s: part one is v0.2 on its own, part two is v0.1 against v0.2 from the same cameras, over music.

  python scripts/film-full.py <folder with the clips> <music.wav> <out.mp4> [height, 1080 by default]

The clips come from scripts/film.mjs, the music from scripts/film-music.py; LAUNCH.md has the commands. Every cut falls
on a beat of the music, and the two halves meet at 30 s, where its second part starts. Needs ffmpeg and Pillow.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FPS, BEAT, FADE, LENGTH = 60, 60 / 64, 0.7, 48.5
WIPE_AT, WIPE = 2.35, 1.0  # inside each comparison
CREDIT, LINK = "Map data © OpenStreetMap contributors", "moelsaka01.github.io/dubai-in-code"
clips, music, out, H = Path(sys.argv[1]), sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 1080
W, u = H * 16 // 9, H / 1080
folder = Path(tempfile.mkdtemp(prefix="dubai-full-"))

# beat it starts on, v0.2 clip, second it starts at, v0.1 clip
SHOTS = [
    (0, "wide", 0, None), (7, "close", 0, None), (12, "sail", 0, None), (17, "wide", 11.5, None), (26, "lake", 0, None),
    (32, None, 0, None),  # the title of part two
    (34, "wide", 0, "old-day"), (40, "lake", 0, "old-night"), (46, "wide", 18.2, None),
]
starts = [s[0] * BEAT for s in SHOTS] + [LENGTH]
big, mid, place = ("seguisb", 92), ("segoeui", 34), ("seguisb", 44)
# from, to, the lines as (x, y, anchor, text, font), how dark the picture goes on the left
TEXTS = [
    (0.8, 5.2, [(110, 880, "ls", "Dubai in Code", big), (114, 942, "ls", "Version 0.2", ("segoeui", 40))], 0),
    (starts[1] + 0.6, starts[2] - 0.5, [(110, 960, "ls", "Downtown, built with Python and Blender", place)], 0),
    (starts[2] + 0.6, starts[3] - 0.5, [(110, 960, "ls", "Burj Al Arab", place)], 0),
    (starts[4] + 0.8, starts[5] - 0.8, [(110, 960, "ls", "Burj Khalifa at night", place)], 0),
    (starts[5] + 0.2, starts[6] - 0.3, [(960, 530, "ms", "Before and after", big), (960, 600, "ms", "The same camera, the same hour", mid)], 0),
    (starts[8] + 0.4, None, [(110, 400, "ls", "Dubai in Code", big), (114, 462, "ls", "Downtown built with Python and Blender,", mid), (114, 508, "ls", "the rest generated from OpenStreetMap.", mid),
                             (114, 604, "ls", "Live in your browser", mid), (114, 656, "ls", LINK, ("seguisb", 42))], 215),
    (0, None, [(1892, 1056, "rs", CREDIT, ("segoeui", 20))], 0),
]
for i in (6, 7):
    a = starts[i] - FADE / 2
    TEXTS.append((a + 0.45, a + WIPE_AT + 0.45, [(60, 100, "ls", "v0.1", ("seguisb", 54))], 0))
    TEXTS.append((a + WIPE_AT + 0.35, starts[i + 1] - 0.35, [(1860, 100, "rs", "v0.2", ("seguisb", 54))], 0))


def layer(n, texts, dark):
    """The text with a soft shadow, cropped to where there is something; returns the file and where it goes."""
    font = lambda f: ImageFont.truetype(f"C:/Windows/Fonts/{f[0]}.ttf", round(f[1] * u))
    shadow = Image.new("L", (W, H), 0)
    for x, y, anchor, text, f in texts:
        ImageDraw.Draw(shadow).text((x * u, y * u), text, font=font(f), fill=215, anchor=anchor)
    im = Image.new("RGBA", (W, H), (6, 6, 14, 0))
    im.putalpha(shadow.filter(ImageFilter.GaussianBlur(5 * u)))
    if dark:
        shade = Image.linear_gradient("L").rotate(90).resize((W, H)).point(lambda v: round(max(0, dark - v * 1.25)))
        im = Image.alpha_composite(Image.merge("RGBA", (*Image.new("RGB", (W, H), (5, 6, 14)).split(), shade)), im)
    for x, y, anchor, text, f in texts:
        ImageDraw.Draw(im).text((x * u, y * u), text, font=font(f), fill=(255, 251, 244, 255), anchor=anchor)
    x0, y0, x1, y1 = im.getbbox()
    box = (x0 // 2 * 2, y0 // 2 * 2, min(W, (x1 + 1) // 2 * 2), min(H, (y1 + 1) // 2 * 2))
    im.crop(box).save(folder / f"{n}.png")
    return folder / f"{n}.png", f"{box[0]}:{box[1]}"


inputs, graph = [], []


def take(name, at, length):
    """One clip from a second on, at the size of the video; returns its label."""
    n = len(inputs)
    inputs.append(["-ss", f"{at:.4f}", "-t", f"{length + 0.1:.4f}", "-i", str(clips / f"{name}.mkv")])
    graph.append(f"[{n}:v]scale={W}:{H}:flags=lanczos+accurate_rnd,format=yuv420p10,settb=1/{FPS},setpts=N,fps={FPS},trim=end={length:.4f}[c{n}]")
    return f"c{n}"


bar = max(2, round(3 * u))
for i, (_, new, at, old) in enumerate(SHOTS):
    lead, tail = (FADE / 2 if i else 0), (FADE / 2 if i < len(SHOTS) - 1 else 0)
    length = starts[i + 1] - starts[i] + lead + tail
    if not new:
        graph.append(f"color=c=0x05060c:s={W}x{H}:r={FPS}:d={length:.4f},format=yuv420p10[s{i}]")
    elif not old:
        graph.append(f"[{take(new, at, length)}]null[s{i}]")
    else:
        a, b = take(old, 0, WIPE_AT + WIPE), take(new, at + WIPE_AT, length - WIPE_AT)
        graph.append(f"[{a}][{b}]xfade=transition=wipeleft:duration={WIPE}:offset={WIPE_AT}[w{i}]")
        graph.append(f"color=c=white:s={bar}x{H}:r={FPS}:d={WIPE_AT + WIPE}[b{i}]")
        graph.append(f"[w{i}][b{i}]overlay=format=yuv420p10:eof_action=pass:x='if(lt(t,{WIPE_AT}),-w-1,W*(1-(t-{WIPE_AT})/{WIPE})-w/2)'[s{i}]")
last = "s0"
for i in range(1, len(SHOTS)):
    graph.append(f"[{last}][s{i}]xfade=transition=fade:duration={FADE}:offset={starts[i] - FADE / 2:.4f}[x{i}]")
    last = f"x{i}"
graph.append(f"[{last}]fade=in:st=0:d=0.6[t0]")
for n, (a, b, lines, dark) in enumerate(TEXTS):
    path, where = layer(n, lines, dark)
    k = len(inputs)
    inputs.append(["-i", str(path)])
    end = b or LENGTH + 1
    fades = (f",fade=in:st={a:.3f}:d=0.6:alpha=1" if a else "") + (f",fade=out:st={b - 0.4:.3f}:d=0.4:alpha=1" if b else "")
    graph.append(f"[{k}:v]format=yuva420p10,loop=loop=-1:size=1,setpts=N/{FPS}/TB,trim=end={end:.3f}{fades}[p{n}]")
    graph.append(f"[t{n}][p{n}]overlay=format=yuv420p10:eof_action={'pass' if b else 'repeat'}:x={where.replace(':', ':y=')}:enable='between(t,{a:.3f},{end:.3f})'[t{n + 1}]")
graph.append(f"[t{len(TEXTS)}]{'unsharp=3:3:0.25,' if H < 2160 else ''}noise=c0s=2:c0f=t+u[v]")  # the noise keeps a dark sky from banding in 8 bits
graph.append(f"[{len(inputs)}:a]volume=2.6dB,alimiter=limit=0.84:level=0[a]")
inputs.append(["-i", music])
rate = ["-preset", "medium", "-crf", "17", "-maxrate", "28M", "-bufsize", "40M"] if H < 2160 else ["-preset", "fast", "-crf", "17"]
subprocess.run(["ffmpeg", "-y", "-v", "error", "-stats", "-filter_complex_threads", "8", *[a for i in inputs for a in i], "-filter_complex", ";".join(graph),
                "-map", "[v]", "-map", "[a]", "-t", str(LENGTH), "-r", str(FPS), "-c:v", "libx264", "-pix_fmt", "yuv420p", *rate,
                "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", out], check=True)
for f in folder.iterdir():
    f.unlink()
folder.rmdir()
