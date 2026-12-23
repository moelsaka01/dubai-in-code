# Launch notes

## Headline

> Dubai in 3D, in the browser. Downtown is modelled in Blender; the rest of the city, about 65,000 buildings, is generated from OpenStreetMap. Drag the slider from noon to night. Built with Claude.

Numbers to quote (from BUILD_LOG.md): 64,908 buildings, 2.8 MB of city data. v0.1 took 34 prompts and about $116 at API prices; v0.2 is not costed, so say "v0.1" next to that figure. Honest caveats to include: only about 11% of building heights are in OSM and the rest are estimated; Downtown's storeys, balconies and planting are set by hand after photographs, not surveyed.

Do not say: "no 3D software", "only map data and code" (true of v0.1, not of v0.2), or anything that promises a photograph.

## Draft post (short)

v0.1 of this was map data and code only. In v0.2, Downtown Dubai is a real model: Burj Khalifa to its full 828 m, the towers around it, the mall, the Souk and the fountain lake, built in Blender from OpenStreetMap outlines, with light baked for day and night. The rest of the city, from the Marina to Business Bay, is still generated from OpenStreetMap in your browser.

Try it: https://moelsaka01.github.io/dubai-in-code/. Code and the full build log, dead ends included: https://github.com/moelsaka01/dubai-in-code. Map data © OpenStreetMap contributors (ODbL).

## Clip plan (20 s, 1080p, no UI)

The first 20 seconds of the built-in tour are the clip: the opening view of Downtown in the afternoon, over the lake at dusk, then the lit Burj Khalifa from outside. Record with `?q=high`, press `H` to hide the overlay (the OSM credit stays), and finish on a title card with the URL.

Tools: OBS or the Windows Game Bar at 60 fps, then trim and make a GIF (under 8 MB) with ffmpeg. Check `?perf` first so the clip is not recorded at a lowered render scale.

## Before posting

- [x] Push, enable Pages, confirm the live URL loads and shows the credit (done for v0.1 on 2026-11-14: workflow green, page and data files return 200).
- [ ] Open v0.2 on a phone. Low has the new Downtown too, but it has only been tested at phone size on a desktop.
- [ ] Confirm Fable 5.2 cache prices, or say the cost is an estimate.
- [ ] Push v0.2: until then the live page is still v0.1 and the draft post above is not true of it.
- [ ] After the push, paste the live URL into a chat or a post draft and check that the preview picture and title show.
- [ ] Mention the OSM credit and licence in the post.
