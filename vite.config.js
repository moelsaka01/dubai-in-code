import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { defineConfig } from 'vite';

// The size of every file the page fetches, for the loading bar (src/data/downloads.js).
const bytes = {};
for (const dir of ['downtown', 'textures', 'data', 'data/tiles']) {
  for (const f of readdirSync(join(import.meta.dirname, 'public', dir), { withFileTypes: true })) {
    if (f.isFile()) bytes[`${dir}/${f.name}`] = statSync(join(import.meta.dirname, 'public', dir, f.name)).size;
  }
}

// The names of the Downtown palette, so that its shaders can be built before the model is here (src/world/downtown.js).
const town = gunzipSync(readFileSync(join(import.meta.dirname, 'public/downtown/town.bin')));
const palette = JSON.parse(town.subarray(4, 4 + town.readUInt32LE(0)).toString()).palette.map(([name]) => name);

// Relative base so the build works under a GitHub Pages sub-path and on Vercel.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  worker: { format: 'es' },
  define: { __BYTES__: JSON.stringify(bytes), __PALETTE__: JSON.stringify(palette) },
});
