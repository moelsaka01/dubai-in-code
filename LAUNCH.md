# Launch notes

## Headline

> Dubai in 3D, in the browser. Downtown is built with Python and Blender; the rest of the city, about 65,000 buildings, is generated from OpenStreetMap. Drag the slider from noon to night. Built with Claude.

Numbers to quote (from BUILD_LOG.md): 64,908 buildings, 2.8 MB of city data. v0.1 took 34 prompts and about $116 at API prices; v0.2 is not costed, so say "v0.1" next to that figure. Honest caveats to include: only about 11% of building heights are in OSM and the rest are estimated; Downtown's storeys, balconies and planting are values in the code chosen by looking at photographs, not surveyed.

Do not say: "modelled in Blender" (it sounds like hand modelling: Python scripts build Downtown and Blender calculates its light), "no 3D software", "only map data and code" (true of v0.1, not of v0.2), or anything that promises a photograph.

## Draft post (short)

v0.1 of this was map data and code only. In v0.2, Downtown Dubai is real 3D geometry: Burj Khalifa to its full 828 m, the towers around it, the mall, the Souk and the fountain lake, built with Python and Blender from OpenStreetMap outlines, with light calculated for day and night. No building was modelled by hand. The rest of the city, from the Marina to Business Bay, is still generated from OpenStreetMap in your browser.

Try it: https://moelsaka01.github.io/dubai-in-code/. Code and the full build log, dead ends included: https://github.com/moelsaka01/dubai-in-code. Map data © OpenStreetMap contributors (ODbL).

## The video

**The full one, to post:** `dubai-in-code-full-1080p.mp4`, 48.5 seconds with music: v0.2 on its own, then v0.1 against v0.2 by day and at night.

**The short ones:** 24 seconds, no interface, the OSM credit on every frame: v0.1 wiped to v0.2 from the same camera, Downtown by day, sunset, Burj Khalifa lit at night, a title card with the link. No music. Three files, not in the repository because of their size:

- `dubai-in-code-4k.mp4`: the master, 3840 x 2160, 60 fps.
- `dubai-in-code-1080p.mp4`: for LinkedIn and X.
- `dubai-in-code-vertical.mp4`: 1080 x 1920, its own camera, not a crop.

**Say this wherever the video is used:**

> Rendered frame by frame from the site itself at full quality, not a live screen recording. The live site adapts its resolution to your device.

Short form, for where space is tight: "Rendered frame by frame from the site; the live version adapts its resolution to your device."

The README's moving picture is cut from the same render and says so underneath.

It matters because the video shows more than a visitor sees in motion: 4K, 60 fps, every frame averaged from eight, and the detailed models at every distance (on the site a building shows its detailed model within about 260 m). One difference you can see: the dark bands on Burj Khalifa are open louvres in the detailed model, so from afar they look lighter in the video than on the site. On a laptop with built-in graphics the site moves at about 60% of full resolution, and sharpens to full about half a second after the view stops.

To make it again (Chrome, ffmpeg, Python with Pillow; about 70 minutes on a laptop with Intel Iris Xe graphics; do not let it go to sleep):

```bash
npm run build && npx vite preview                                      # the site, on port 4173
node scripts/film.mjs http://localhost:4173/ wide.mkv                    # 3840 x 2160
node scripts/film.mjs http://localhost:4173/ tall.mkv --cut tall --size 1440x2560
node scripts/film.mjs <v0.1 build> wide-old.mkv --to 2                 # the same for the tall cut
python scripts/film-finish.py wide wide.mkv wide-old.mkv <folder>
python scripts/film-finish.py tall tall.mkv tall-old.mkv <folder>
python scripts/film-loop.py wide.mkv docs/loop.webp
```

The camera path is in `scripts/film-cut.mjs`.

**The full video** (48.5 s, with music): v0.2 on its own for 30 s, then v0.1 against v0.2 by day and at night. It uses `wide.mkv` from above and five short clips, about 35 minutes more:

```bash
node scripts/film.mjs http://localhost:4173/ <clips>/close.mkv --cut close --to 6
node scripts/film.mjs http://localhost:4173/ <clips>/sail.mkv --cut sail --to 5.5
node scripts/film.mjs http://localhost:4173/ <clips>/lake.mkv --cut lake --to 6.5
node scripts/film.mjs <v0.1 build> <clips>/old-day.mkv --to 3.4
node scripts/film.mjs <v0.1 build> <clips>/old-night.mkv --cut lake --to 3.4
python scripts/film-music.py music.wav                                 # needs numpy and scipy
python scripts/film-full.py <clips> music.wav dubai-in-code-full.mp4   # add 2160 for 4K
```

The music is an original piece that `scripts/film-music.py` writes and plays itself: no samples, no recordings, nothing to license or credit.

## Before posting

- [x] Push, enable Pages, confirm the live URL loads and shows the credit (done for v0.1 on 2026-11-14: workflow green, page and data files return 200).
- [ ] Open v0.2 on a phone. Low has the new Downtown too, but it has only been tested at phone size on a desktop.
- [ ] Confirm Fable 5.2 cache prices, or say the cost is an estimate.
- [x] Push v0.2 (2026-12-23, commit 3b2bf13; the Pages deploy passed).
- [ ] Push the `demo-sharp` branch's changes: until then the live page does not sharpen when the view stops, and the sentence about it above is not true of it.
- [ ] Put the honesty line in the post, next to the video.
- [ ] After the push, paste the live URL into a chat or a post draft and check that the preview picture and title show.
- [ ] Mention the OSM credit and licence in the post.
