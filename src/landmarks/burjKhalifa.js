// Burj Khalifa (828 m). The tower is a bundle of tubes: three wings at 120 degrees around a hexagonal core, each
// wing seven bays deep, each bay a rounded nose with a slimmer tube on either side. The bays stop one after the
// other, outermost first and in a spiral round the three wings, so every setback is a real terrace on top of a
// real tube, and light and shade run down the shaft in vertical folds.
// Local frame: base at y = 0, wing 0 points along +x.
import * as THREE from 'three';
import { GeoBuilder, landmarkMaterial } from './common.js';

const BAYS = 7;
const STEP = 8.4; // bay depth along the wing
const FIRST = 11, LAST = 592; // setback heights run from the lowest side tubes to the innermost noses
const LOW = 72;

const tube = (cx, cy, r, n) => Array.from({ length: n }, (_, i) => {
  const a = ((i + 0.5) / n) * 2 * Math.PI;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});

export function create(env) {
  const gb = new GeoBuilder();
  const foot = []; // per vertex: height where this tube comes clear of its outer neighbour, for the night lighting
  const add = (outline, y0, y1, from) => {
    gb.prism(outline, y0, y1, { smoothCos: 0.5 });
    while (foot.length < gb.count) foot.push(from);
  };

  const steps = BAYS * 2 * 3;
  const height = (k) => LOW + (LAST - LOW) * Math.pow((k + 1) / steps, 0.88);
  for (let wing = 0; wing < 3; wing++) {
    const a = (wing * 2 * Math.PI) / 3, ca = Math.cos(a), sa = Math.sin(a);
    const at = (r, side) => [r * ca - side * sa, r * sa + side * ca];
    let outerNose = 0, outerSide = 0;
    for (let i = 0; i < BAYS; i++) {
      const r = FIRST + (BAYS - i) * STEP - 2; // outermost bay first
      const hSide = height(i * 6 + wing), hNose = height(i * 6 + 3 + wing);
      for (const s of [-1, 1]) add(tube(...at(r - 3.4, s * 8.0), 4.9, 14), 0, hSide, outerSide);
      add(tube(...at(r, 0), 6.6, 18), 0, hNose, outerNose);
      outerSide = hSide;
      outerNose = hNose;
    }
  }
  add(tube(0, 0, 13.5, 24), 0, 618, LAST - 40);
  // The steel spire: ever slimmer pipes.
  let y0 = 618;
  for (const [y1, r] of [[652, 9.6], [684, 7.4], [716, 5.5], [748, 3.9], [776, 2.5], [804, 1.5], [828, 0.6]]) {
    add(tube(0, 0, r, 16), y0, y1, y0);
    y0 = y1;
  }

  const material = landmarkMaterial(env, {
    extra: true,
    body: /* glsl */ `
      if (n.y > 0.5) {
        albedo = vec3(0.34, 0.35, 0.36);
        emissive = vec3(1.0, 0.86, 0.66) * 0.25 * uNight; // terrace floors under the floodlights
      } else {
        float y = vUv.y;
        vec2 g = vec2(vUv.x / 1.45, y / 3.7);
        vec2 fw = max(fwidth(g), vec2(1e-4));
        float near = 1.0 - smoothstep(0.3, 0.8, max(fw.x, fw.y));
        float fx = abs(fract(g.x) - 0.5), fy = abs(fract(g.y) - 0.5);
        float fin = smoothstep(0.38 - fw.x, 0.40 + fw.x, fx);
        float band = smoothstep(0.34 - fw.y, 0.36 + fw.y, fy);
        float frame = mix(0.36, max(fin, band * 0.7), near);
        float spire = smoothstep(612.0, 624.0, y);
        // Mechanical floors: two louvred storeys every thirty, the dark belts that give the tower its scale.
        float belt = 0.0;
        for (int i = 0; i < 7; i++) { float c = 74.0 + 86.0 * float(i); belt = max(belt, smoothstep(5.0, 3.6, abs(y - c))); }
        belt *= 1.0 - spire;
        vec3 glass = vec3(0.045, 0.06, 0.075), steel = vec3(0.62, 0.64, 0.66);
        albedo = mix(mix(glass, steel, frame), vec3(0.17, 0.18, 0.19), belt * 0.7);
        albedo = mix(albedo, steel * 0.9, spire);
        gloss = mix(mix(0.80, 0.42, frame), 0.12, belt);
        gloss = mix(gloss, 0.5, spire);
        metal = 0.42;
        skyward = 1.0 - spire;
        // Folds between tubes see little sky: darker where a tube is still buried in its neighbours.
        float clear = smoothstep(-26.0, 6.0, y - vExtra);
        albedo *= mix(0.62, 1.0, clear);
        gloss *= mix(0.7, 1.0, clear);

        // After dark: floodlights on every terrace shine up the tube behind it, bright at the foot and gone after
        // some forty metres; a slim white line climbs each fin; most of the rooms above are homes, few of them lit.
        float above = max(y - vExtra, 0.0);
        float wash = exp(-above / 24.0) * step(0.0, y - vExtra) * mix(0.55, 1.25, smoothstep(60.0, 520.0, y));
        float grazed = mix(0.62, 0.25 + 1.2 * fin, near);
        vec2 cell = floor(vec2(g.x / 2.0, g.y));
        float hr = hash21(cell + 3.0 + floor(vExtra));
        float lit = mix(0.018, step(hr, 0.075) * (0.2 + 1.6 * pow(fract(hr * 97.3), 2.0)), 1.0 - smoothstep(0.5, 1.4, max(fw.x * 0.5, fw.y)));
        float sparkle = step(0.9975, hash21(cell * 0.73 + floor(uTime * 5.0) * 7.0)) * near;
        vec3 e = vec3(1.0, 0.93, 0.82) * (wash * 1.15 * grazed + 0.05 * grazed) * (1.0 - 0.7 * belt)
          + vec3(1.0, 0.78, 0.50) * (lit * 1.6 * (1.0 - frame) * (1.0 - belt) * (1.0 - spire))
          + vec3(5.0) * sparkle;
        float crownLight = 0.75 + 0.9 * exp(-fract((y - 618.0) / 32.0) * 2.2);
        emissive = mix(e, vec3(1.0, 0.96, 0.90) * crownLight, spire) * uNight;
      }
    `,
  });

  const geometry = gb.build();
  geometry.setAttribute('aExtra', new THREE.Float32BufferAttribute(foot, 1));
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, material));
  return { group, beacons: [[0, 831, 0]], update() {} };
}
