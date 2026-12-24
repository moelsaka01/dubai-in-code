// Shaders built ahead of time. There are about forty, and a first visit has none of them: built when first drawn, one
// after the other, they hold the page up for ten seconds on a laptop. Asked for together, early, the browser builds them side by
// side while the files download, and the page keeps moving. Each module hands its materials to ahead(); the app builds
// a queue when its turn comes and draws nothing before the first one is done.
import * as THREE from 'three';

const queues = { first: [], later: [], detail: [] };

/**
 * Put a material in a queue. Returns it.
 * @param {'first' | 'later' | 'detail'} queue for the first view, for the finished city, for the detailed Downtown
 * @param {{ instanced?: boolean, lacks?: string[], canvas?: boolean }} use how it will be drawn, which decides the program that
 *   is needed: instanced, on geometry that lacks three's `normal` or `position`, straight to the canvas
 */
export function ahead(material, queue, use = {}) {
  queues[queue].push({ material, ...use });
  return material;
}

/** Build a queue, and everything in `scene`. Resolves when the programs are ready, without holding up the page. */
export async function buildShaders(renderer, camera, queue, scene = null) {
  const target = new THREE.WebGLRenderTarget(1, 1), before = renderer.getRenderTarget();
  const inside = new THREE.Scene(), onCanvas = new THREE.Scene();
  for (const { material, instanced, lacks = [], canvas } of queues[queue].splice(0)) {
    const geometry = new THREE.PlaneGeometry(1, 1);
    for (const name of lacks) geometry.deleteAttribute(name);
    (canvas ? onCanvas : inside).add(instanced ? new THREE.InstancedMesh(geometry, material, 1) : new THREE.Mesh(geometry, material));
  }
  renderer.setRenderTarget(target);
  const jobs = [renderer.compileAsync(inside, camera)];
  if (scene) jobs.push(renderer.compileAsync(scene, camera));
  renderer.setRenderTarget(null);
  jobs.push(renderer.compileAsync(onCanvas, camera));
  renderer.setRenderTarget(before);
  await Promise.all(jobs);
  target.dispose();
}
