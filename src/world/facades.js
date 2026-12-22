// The facade maps: 17 wall modules modelled in Blender (blender/facades.py), four bays by four floors each, stored
// as atlases and turned here into texture arrays, one slice per module. Arrays, not atlases, on the GPU: every
// slice wraps and has its own clean mips, which is what lets a facade settle into its true average with distance.
import * as THREE from 'three';

// file, uniform, columns in the atlas, layers, sRGB. ground.webp holds photographs, packed by blender/ground.py.
const MAPS = [
  ['facade-color', 'uFacadeColor', 5, 17, true],
  ['facade-data', 'uFacadeData', 5, 17, false],
  ['facade-night', 'uFacadeNight', 5, 17, false],
  ['ground', 'uGround', 6, 6, false],
];
export const FACADE_NIGHT_MAX = 6;

async function slices(url, cols, layers) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const image = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const px = image.width / cols;
  const canvas = new OffscreenCanvas(px, px);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(px * px * 4 * layers);
  for (let i = 0; i < layers; i++) {
    ctx.drawImage(image, (i % cols) * px, Math.floor(i / cols) * px, px, px, 0, 0, px, px);
    data.set(ctx.getImageData(0, 0, px, px).data, i * px * px * 4);
  }
  image.close();
  return { data, px };
}

/** One dark flat slice, so the shader can compile and run before the maps arrive. */
export function emptyArrayTexture(rgba = [0, 0, 0, 255]) {
  const t = new THREE.DataArrayTexture(new Uint8Array(rgba), 1, 1, 1);
  t.needsUpdate = true;
  return t;
}

/** Load the atlases into env.uniforms. Resolves when they are on their way to the GPU. */
export async function loadFacades(renderer, env) {
  const base = new URL('textures/', document.baseURI);
  await Promise.all(MAPS.map(async ([file, uniform, cols, layers, srgb]) => {
    const { data, px } = await slices(new URL(`${file}.webp`, base), cols, layers);
    const t = new THREE.DataArrayTexture(data, px, px, layers);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    t.onUpdate = () => { t.image.data = null; }; // the GPU has it; 18 MB each is worth giving back
    env.uniforms[uniform].value = t;
  }));
}
