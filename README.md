# Dubai in Code

A 3D model of Dubai that runs in the browser, built from OpenStreetMap data, facades modelled in Blender, and code.
No downloaded 3D models, no AI image or 3D asset generators.

**Status:** version 0.2.0, the realism release. The city, five landmarks, a noon-to-night slider and a 54 s camera tour all run.

**New in 0.2:** walls are real 3D facade modules with balconies, frames and furnished rooms, modelled in Blender and shown with depth. At night every street lamp lights the ground and walls around it, and rooms light up one by one. Glass towers and water reflect the buildings around them. Burj Khalifa is rebuilt as its real bundle of tubes, and the ground uses photographed textures.

## What it is

About 65,000 buildings, 15,700 road pieces, the coastline and the Palm, from Dubai Marina to Downtown, drawn live in WebGL. Burj Khalifa, Burj Al Arab, Cayan Tower, the Museum of the Future and Ain Dubai are modelled by code on their real OSM footprints. Everything else is OpenStreetMap geometry that the browser extrudes, roofs, lights and shades itself. Heights are known for only about 11% of buildings; the rest are estimated by district, so the skyline is a likeness, not a survey.

## How it was built

1. **Data** (`scripts/`): Overpass queries are cached in `data/raw/`, then projected to local metres, cleaned, given heights, simplified, tiled on a 2 km grid and packed into compact binary files (2.8 MB in `public/data/`).
2. **Meshing** (`src/data/`): a Web Worker decodes each tile, triangulates roofs with earcut, and builds walls, crowns, podiums, road ribbons, bridges, palms and cars.
3. **Facades** (`blender/`): 17 wall modules, each four bays by four floors, modelled by a Blender script and rendered with Cycles into colour, depth and room-light maps. The building shader marches the depth map, so balconies stand out and windows sit back.
4. **Light** (`src/shaders/`, `src/world/`, `src/post.js`): a light field from 74,535 street lamps, a camera-fitted sun shadow map, a city height map for distant shadows and reflections, an analytic sky and water, and a small bloom, SSAO, AgX tone mapping and grade chain.
5. **Landmarks** (`src/landmarks/`): five modules that generate their geometry from parameters. No model files.

Written with Claude: Fable 5.2 for planning, rendering and visual work; Sonnet 5.5 for the data pipeline and small fixes; Opus 5.6 for version 0.2. [BUILD_LOG.md](BUILD_LOG.md) has the prompts, the dead ends and the cost.

## Run it

```bash
npm install
npm run dev          # http://localhost:5173
```

URL parameters: `?perf` (frame time, draw calls, triangles), `?t=0..1` (time of day), `?cam=x,y,z,tx,ty,tz` (camera and target, scene metres), `?notour`, `?q=low|high`. Press `H` to hide the overlay for recording.

## Check it

```bash
npm run check        # landmark meshes, tile meshing on the real data, tour clearance (no browser)
npm run build        # production build into dist/
```

## Rebuild the data (from Phase 2)

```bash
npm run data:fetch   # OpenStreetMap via Overpass -> data/raw/ (not committed)
npm run data:build   # data/raw/ -> public/data/ (committed)
npm run data:stats   # sizes, height sources, sanity checks
```

## Rebuild the textures

The results are committed in `public/textures/`, so this is only needed after changing a facade. Needs Blender 5.3, and Python with NumPy and Pillow. The full bake takes about half an hour on a laptop CPU; add `--samples 5 --px 192` for a quick draft.

```bash
blender -b --factory-startup -P blender/facades.py -- bake/ --samples 24
python blender/pack.py bake/ public/textures
python blender/ground.py <folder with the Poly Haven JPGs> public/textures
```

`node scripts/shots.mjs <folder>` photographs eight fixed views of the running dev server and prints frame times; `scripts/sheet.py` puts two such folders side by side.

## Deploy

`.github/workflows/deploy.yml` runs `npm run check` and `npm run build`, then publishes `dist/` to GitHub Pages on every push to `main` or `master`. In the repository settings set Pages > Source to "GitHub Actions". The Vite `base` is `./`, so it works under a sub-path. Any static host (Vercel, Netlify) also works with `npm run build` and `dist`.

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License (ODbL).
The processed files in `public/data/` are derived from OpenStreetMap and are shared under the same license ([ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)). If you reuse them, keep the attribution and share derived databases alike. The code is not covered by the ODbL. The OSM credit stays visible in every state of the app.

Ground textures are from [Poly Haven](https://polyhaven.com/), CC0: [Aerial Sand](https://polyhaven.com/a/aerial_sand), [Asphalt 02](https://polyhaven.com/a/asphalt_02) and [Aerial Beach 01](https://polyhaven.com/a/aerial_beach_01) by Rob Tuytel, [Concrete Pavers 02](https://polyhaven.com/a/concrete_pavers_02) and [Sparse Grass](https://polyhaven.com/a/sparse_grass) by Amal Kumar, [Tarred Gravel](https://polyhaven.com/a/tarred_gravel) by Dimitrios Savva.

Facades modelled in [Blender](https://www.blender.org/). Built with [Three.js](https://threejs.org/) and [Vite](https://vite.dev/).
