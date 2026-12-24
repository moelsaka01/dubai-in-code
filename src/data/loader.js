// Loads public/data: the JSON files on the main thread, land and tiles through the tile worker.
// The main thread only receives typed arrays and wraps them in BufferGeometry.
import { TILE_SIZE, GRID_MIN } from '../shared/config.js';

const IN_FLIGHT = 4;
const NEAREST = 6; // tiles that make up the foreground
export const CITY_FILES = ['data/manifest.json', 'data/landmarks.json', 'data/traffic.json', 'data/bridges.json', 'data/land.bin'];
const tilePath = (t) => `data/tiles/${t.id}.bin`;

/**
 * Fetch manifest, landmarks, traffic and the land. Returns them with `land()` and a `stream()` that loads all tiles.
 * @param {ReturnType<import('./downloads.js').createDownloads>} downloads
 */
export async function openCity(downloads) {
  const json = async (path) => JSON.parse(await (await downloads.get(path)).text());
  const landFile = downloads.get('data/land.bin').then((b) => b.arrayBuffer());
  landFile.catch(() => {}); // reported by land()
  const [manifest, landmarks, traffic, bridges] = await Promise.all([
    json('data/manifest.json'), json('data/landmarks.json'), json('data/traffic.json'),
    // Bridge heights are an extra: without the file bridges still rise, they just do not join across tiles.
    json('data/bridges.json').catch(() => ({ step: 8, nodes: [], traffic: [] })),
  ]);
  const newWorker = () => new Worker(new URL('./tileWorker.js', import.meta.url), { type: 'module' });

  /** The land, unpacked. Rejects if it cannot be loaded. */
  async function land() {
    const data = await landFile, worker = newWorker();
    try {
      return await new Promise((resolve, reject) => {
        worker.onmessage = ({ data: m }) => (m.type === 'land' ? resolve(m) : reject(new Error(m.message)));
        worker.onerror = (e) => reject(new Error(`tile worker failed: ${e.message}`));
        worker.postMessage({ type: 'land', id: 'land', data }, [data]);
      });
    } finally {
      worker.terminate();
    }
  }

  /**
   * @param {{ focus: [number, number], onTile: Function, onNear: Function }} h
   *   focus = (east, north) the camera starts near; tiles load nearest first, and onNear is called when the nearest are in.
   */
  function stream({ focus, onTile, onNear }) {
    return new Promise((resolve, reject) => {
      const worker = newWorker();
      worker.postMessage({ type: 'bridges', nodes: bridges.nodes });
      const centre = (t) => [GRID_MIN + (t.tx + 0.5) * TILE_SIZE, GRID_MIN + (t.ty + 0.5) * TILE_SIZE];
      const dist = (t) => { const c = centre(t); return Math.hypot(c[0] - focus[0], c[1] - focus[1]); };
      const queue = manifest.tiles.slice().sort((a, b) => dist(a) - dist(b))
        .map((t) => ({ type: 'tile', id: t.id, url: new URL(tilePath(t), document.baseURI).href }));
      const total = queue.length;
      let done = 0, flying = 0, failed = 0;

      const pump = () => {
        while (flying < IN_FLIGHT && queue.length) {
          worker.postMessage(queue.shift());
          flying++;
        }
        if (!flying && !queue.length) {
          worker.terminate();
          resolve({ total, failed });
        }
      };
      worker.onmessage = (e) => {
        const m = e.data;
        flying--;
        done++;
        if (m.type === 'tile') onTile(m);
        else { failed++; console.error(`[loader] ${m.id}: ${m.message}`); }
        downloads.report(tilePath(m));
        if (done === Math.min(NEAREST, total)) onNear();
        pump();
      };
      worker.onerror = (e) => reject(new Error(`tile worker failed: ${e.message}`));
      pump();
    });
  }

  return { manifest, landmarks: landmarks.landmarks, traffic, bridges, land, stream, tileFiles: manifest.tiles.map(tilePath) };
}
