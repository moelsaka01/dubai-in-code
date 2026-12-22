// Downtown around Burj Khalifa, about 990 x 800 m, modelled and lit in Blender (blender/downtown). Inside this
// rectangle the generic city is cut away and this geometry stands in its place.
//
// The light is baked: every quad carries soft shadows and bounced light at its corners, once for the afternoon and
// once for the night, and the ground reads the same from two top-down maps. At other hours the two are blended, so
// shadows here keep the direction they have at t = 0.3. Live work per frame is reflections: a small cube map for
// glass, redrawn when the hour changes, and a mirrored view for the lake.
import * as THREE from 'three';
import { COMMON, OUTPUT } from '../shaders/common.glsl.js';
import { createFountain } from './fountain.js';

const EAST = 7754, NORTH = 5782.5, GROUND = 1.5, WATER = GROUND - 0.9;
const REGION = [-430, -600, 560, 200]; // west, south, east, north of (EAST, NORTH), metres
const DETAIL_FAR = [200, 480];         // beyond these a block leaves out faces under 0.32 m, then under 0.52 m, wide
const SMALL_FAR = { man: 420, robe: 420, abaya: 420, child: 420, bollard: 350, bench: 600, cafe: 900, lantern: 900 };
const PALM_FAR = 230;                  // beyond it palms are the lighter copy
const CAR_FAR = 0;                     // the same for cars, measured from the edge of their 200 m square
const REFLECT = [0.5, 0.33];           // lake mirror, relative to the frame: near the water, and from above

/** The rectangle in scene coordinates: x0, z0, x1, z1. */
export const HOLE = [EAST + REGION[0], -(NORTH + REGION[3]), EAST + REGION[2], -(NORTH + REGION[1])];
export const inHole = (x, z) => x > HOLE[0] && x < HOLE[2] && z > HOLE[1] && z < HOLE[3];
export const nearHole = (x, z, by) => x > HOLE[0] - by && x < HOLE[2] + by && z > HOLE[1] - by && z < HOLE[3] + by;

async function read(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const size = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size)));
  const at = (k) => {
    const [o, type, shape] = head.arrays[k];
    const n = shape.reduce((a, b) => a * b, 1), start = 4 + size + o;
    return type === 'f4' ? new Float32Array(buf.slice(start, start + n * 4)) : new Uint8Array(buf, start, n);
  };
  return { head, at };
}

/** Quads (corner, two edges, remainder; delta coded byte planes) -> per-vertex positions with material and seed, and normals. */
function unpack(at, tag, light, tall = 1) {
  const M = at(`${tag}M`), S = at(`${tag}S`), n = M.length;
  const part = ['P', 'A', 'B', 'R'].map((k) => at(tag + k));
  const pos = new Uint16Array(n * 16), nor = new Int8Array(n * 16), acc = new Int32Array(12);
  const D = light && at('mD'), DC = light && at('mDC'), N = light && at('mN'), NC = light && at('mNC');
  const day = light && new Uint8Array(n * 16), night = light && new Uint8Array(n * 16);
  for (let i = 0; i < n; i++) {
    for (let p = 0; p < 4; p++) for (let a = 0; a < 3; a++) {
      const src = part[p], k = p * 3 + a;
      acc[k] = (acc[k] + src[a * n + i] + (src[(a + 3) * n + i] << 8)) & 0xffff;
    }
    const s16 = (v) => (v << 16) >> 16;
    const x = acc[0], y = acc[1], z = acc[2], ax = s16(acc[3]), ay = s16(acc[4]), az = s16(acc[5]), bx = s16(acc[6]), by = s16(acc[7]), bz = s16(acc[8]);
    const cx = ax + bx + s16(acc[9]), cy = ay + by + s16(acc[10]), cz = az + bz + s16(acc[11]), ms = M[i] + S[i] * 256;
    pos.set([x, y, z, ms, x + ax, y + ay, z + az, ms, x + cx, y + cy, z + cz, ms, x + bx, y + by, z + bz, ms], i * 16);
    // Normal from the diagonals, in metres (the height axis has a finer step) and in scene axes.
    const kz = tall, ex = bx - ax, ey = by - ay, ez = (bz - az) * kz, dz = cz * kz;
    let nx = cy * ez - dz * ey, ny = dz * ex - cx * ez, nz = cx * ey - cy * ex;
    const l = 127 / (Math.hypot(nx, ny, nz) || 1);
    nx *= l; ny *= l; nz *= l;
    for (let c = 0; c < 4; c++) {
      const o = i * 16 + c * 4;
      nor[o] = nx; nor[o + 1] = nz; nor[o + 2] = -ny;
      if (!light) continue;
      for (let k = 0; k < 3; k++) {
        day[o + k] = D[c * n + i] * Math.sqrt(DC[k * n + i] / 31);
        night[o + k] = N[c * n + i] * Math.sqrt(NC[k * n + i] / 31);
      }
    }
  }
  return { n, pos, nor, day, night };
}

function quadIndex(n) {
  const index = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  return new THREE.BufferAttribute(index, 1);
}

const VERTEX = /* glsl */ `
  attribute vec4 aPos;    // quantised position, material + 256 * seed
  attribute vec3 aNormal;
  #ifdef INSTANCED
    attribute vec4 iPlace; // east, north, up, heading
    attribute vec2 iMore;  // size, seed
    attribute vec3 iDay;
    attribute vec3 iNight;
  #elif !defined(FLAT)
    attribute vec3 aDay;
    attribute vec3 aNight;
  #endif
  uniform vec3 uScale;
  uniform vec3 uOrigin;
  uniform vec2 uRange; // full scale of the day and night light
  varying vec3 vWorldPos;
  varying vec3 vN;
  varying vec2 vUv;
  varying vec3 vDay;
  varying vec3 vNightL;
  flat varying vec3 vInfo; // material, seed 0..255, instance seed
  void main() {
    int c = gl_VertexID & 3;
    vUv = vec2(c == 1 || c == 2 ? 1.0 : 0.0, c > 1 ? 1.0 : 0.0);
    float seed = floor(aPos.w / 256.0);
    vInfo = vec3(aPos.w - seed * 256.0, seed, 0.0);
    vec3 p = aPos.xyz * uScale + uOrigin;
    vN = aNormal;
    vDay = vNightL = vec3(0.0);
    #ifdef INSTANCED
      float s = sin(iPlace.w), k = cos(iPlace.w);
      p = vec3(p.x * k - p.y * s, p.x * s + p.y * k, p.z) * iMore.x + iPlace.xyz;
      vN = vec3(aNormal.x * k + aNormal.z * s, aNormal.y, -aNormal.x * s + aNormal.z * k);
      vInfo.z = iMore.y;
      vDay = iDay; vNightL = iNight;
    #elif !defined(FLAT)
      vDay = aDay; vNightL = aNight;
    #endif
    vDay *= vDay * uRange.x; vNightL *= vNightL * uRange.y;
    vWorldPos = vec3(p.x + ${EAST.toFixed(1)}, p.z + ${GROUND.toFixed(1)}, -(p.y + ${NORTH.toFixed(1)}));
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
  }
`;

const LIGHT = /* glsl */ `
  uniform vec3 uDayRatio; // the light of this hour over the light the day was baked with
  const float NIGHT_GAIN = 2.8; // the bake is in lamp units; this sets it against the lit windows
  uniform vec4 uRect;     // the top-down maps: west, south, 1 / width, 1 / height
  uniform vec2 uRange;
  uniform sampler2D uDayMap;
  uniform sampler2D uNightMap;
  vec3 mapLight(vec3 wp) {
    vec2 uv = (vec2(wp.x - ${EAST.toFixed(1)}, -wp.z - ${NORTH.toFixed(1)}) - uRect.xy) * uRect.zw;
    vec3 d = texture2D(uDayMap, uv).rgb, n = texture2D(uNightMap, uv).rgb;
    return d * d * uRange.x * uDayRatio + n * n * uRange.y * uNight * NIGHT_GAIN;
  }
`;

/** Shader names for the palette, so the code below reads as materials and not as numbers. */
const defines = (palette) => palette.map(([name], i) => `#define M_${name} ${i}`).join('\n');

const fragment = (palette) => /* glsl */ `
  ${COMMON}
  ${defines(palette)}
  ${LIGHT}
  uniform vec3 uPalette[${palette.length}];
  uniform samplerCube uMirror;
  uniform float uClip;
  varying vec3 vWorldPos;
  varying vec3 vN;
  varying vec2 vUv;
  varying vec3 vDay;
  varying vec3 vNightL;
  flat varying vec3 vInfo;

  uniform vec3 uHaze; // the shared fog, simplified: one colour for the view and one exponential. This area is close.
  vec3 haze(vec3 col, float dist) { return mix(uHaze, col, exp(-uFogDensity * 0.8 * dist)); }

  float line(float x, float w) { float f = fwidth(x); return 1.0 - smoothstep(w, w + f * 1.2, x); } // 1 where x < w

  void main() {
    #ifdef CUTOUT
      if (vWorldPos.y < uClip) discard; // only here: a discard costs the early depth test
    #endif
    int m = int(vInfo.x + 0.5);
    float seed = vInfo.y, r1 = fract(seed * 0.618034 + 0.13), r2 = fract(seed * 0.754877 + 0.71);
    vec3 n = normalize(vN), toCam = cameraPosition - vWorldPos, V = normalize(toCam);
    #if defined(INSTANCED) || defined(FLAT)
      if (!gl_FrontFacing) n = -n;
    #endif
    vec3 albedo = uPalette[m], emit = vec3(0.0);
    float gloss = 0.0, base = 0.04; // mirror share, reflectance face-on
    vec2 wp = vWorldPos.xz;
    float dist = length(toCam);

    #ifdef FLAT
      vec3 E = mapLight(vWorldPos);
      float tone = vnoise(wp * 0.06) * 0.6 + vnoise(wp * 0.7) * 0.4;
      if (m == M_g_road) albedo *= groundTex(wp, 2.0, 6.0) * (0.85 + 0.35 * tone);
      else if (m == M_g_grass) { albedo = mix(albedo, albedo * vec3(1.5, 1.25, 1.0), tone) * groundTex(wp, 3.0, 5.0); }
      else if (m == M_g_base || m == M_g_walk || m == M_g_prom) {
        // Paving: slabs with joints, laid in bands, each slab a little different. Fades to its mean with distance.
        vec2 q = m == M_g_walk ? wp / vec2(0.9, 0.9) : (m == M_g_prom ? wp / vec2(1.2, 1.2) : mat2(0.924, 0.383, -0.383, 0.924) * wp / 1.6);
        vec2 f = fwidth(q); float keep = 1.0 - smoothstep(0.25, 0.8, max(f.x, f.y));
        vec2 g = abs(fract(q) - 0.5); float joint = smoothstep(0.47 - f.x, 0.49, g.x) + smoothstep(0.47 - f.y, 0.49, g.y);
        float slab = hash21(floor(q)) - 0.5;
        albedo *= 1.0 + keep * (slab * 0.22 - min(joint, 1.0) * 0.28);
        vec2 big = abs(fract(q / 8.0) - 0.5); float f8 = max(f.x, f.y) / 8.0;
        float band = max(smoothstep(0.45 - f8, 0.45 + f8, big.x), smoothstep(0.45 - f8, 0.45 + f8, big.y));
        albedo = mix(albedo, albedo * vec3(0.66, 0.60, 0.54), band * 0.5 * (1.0 - smoothstep(0.03, 0.12, f8)));
        albedo *= (0.86 + 0.28 * tone) * mix(vec3(1.0), groundTex(wp, 4.0, 3.0), 0.35);
      } else if (m == M_mallroof || m == M_roof) {
        vec2 q = mat2(0.94, 0.34, -0.34, 0.94) * wp / 5.0, f = fwidth(q), g = abs(fract(q) - 0.5);
        float joint = max(smoothstep(0.485 - f.x, 0.495, g.x), smoothstep(0.485 - f.y, 0.495, g.y)) * (1.0 - smoothstep(0.2, 0.7, max(f.x, f.y)));
        albedo *= (1.0 - 0.12 * joint) * (0.96 + 0.06 * hash21(floor(q))) * (0.80 + 0.32 * vnoise(wp * 0.05 + 9.0)) * mix(vec3(1.0), groundTex(wp, 4.0, 5.0), 0.4);
      } else if (m == M_g_marks) albedo *= 0.75 + 0.35 * tone;
    #elif defined(INSTANCED)
      vec3 D = vDay * uDayRatio, N = vNightL * (uNight * NIGHT_GAIN);
      float sunny = smoothstep(0.35, 0.9, vDay.g);
      float facing = max(dot(n, uLightDir), 0.0);
      if (m == M_frond || m == M_leaf) facing = 0.35 + 0.65 * abs(dot(n, uLightDir)); // leaves let light through
      vec3 E = D * mix(0.75 + 0.25 * n.y, 0.36 + 1.05 * facing, sunny) + N * (0.72 + 0.28 * n.y);
      #ifdef CUTOUT
      if (m == M_frond) {
        float along = (seed + vUv.y) * 0.25, across = vUv.x;
        float f = (along * 26.0 - across * 1.3), w = fwidth(f);
        float gap = abs(fract(f) - 0.5) * 2.0;
        if (across > 0.12 && gap > mix(0.72, 1.01, smoothstep(0.35, 0.8, w)) - 0.25 * across * (1.0 - smoothstep(0.35, 0.8, w))) discard;
        albedo = mix(albedo, vec3(0.20, 0.21, 0.07), vInfo.z * 0.4 + 0.25 * along) * (0.55 + 0.6 * along);
      } else if (m == M_leaf) {
        // Each card is a spray of about a dozen leaves; far away it stays a ragged tuft.
        vec2 g = vUv * 4.0 + vec2(seed * 0.37, seed * 0.11), id = floor(g), q = fract(g) - 0.5;
        float turn = 6.283 * hash21(id + seed), rag = smoothstep(0.35, 0.9, fwidth(g.x));
        q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * q;
        vec2 c = vUv - 0.5; float edge = dot(c, c) * 4.0 + 0.35 * vnoise(vUv * 5.0 + seed);
        if (edge > 1.05 || (length(q * vec2(1.0, 2.1)) > 0.52 && rag < 0.5)) discard;
        albedo *= (0.55 + 0.65 * hash21(id + seed * 3.0)) * mix(vec3(1.0), vec3(1.25, 1.1, 0.7), r1 * 0.5) * mix(0.55, 1.15, smoothstep(2.0, 5.2, vWorldPos.y));
      } else
      #endif
      if (m == M_leaf) albedo *= 0.45 + 0.5 * vnoise(vWorldPos.xz * 9.0 + vWorldPos.y * 7.0) + 0.5 * vnoise(vWorldPos.xz * 23.0 - vWorldPos.y * 19.0);
      else if (m == M_paint) {
        float k = vInfo.z;
        albedo = k < 0.42 ? vec3(0.70) : k < 0.60 ? vec3(0.32, 0.33, 0.35) : k < 0.80 ? vec3(0.03) : k < 0.90 ? vec3(0.12, 0.13, 0.14) : k < 0.95 ? vec3(0.32, 0.03, 0.02) : vec3(0.05, 0.09, 0.22);
        gloss = 0.7;
      } else if (m == M_carglass) { gloss = 1.0; base = 0.12; }
      else if (m == M_cloth) albedo = vInfo.z < 0.55 ? vec3(0.72) : mix(vec3(0.10, 0.16, 0.30), vec3(0.45, 0.14, 0.09), fract(vInfo.z * 7.0));
      else if (m == M_canvas) albedo = vInfo.z < 0.7 ? albedo : vec3(0.34, 0.09, 0.05);
      if (m == M_head) emit = vec3(1.0, 0.9, 0.72) * 5.0 * uNight;
      if (m == M_tail) emit = vec3(1.0, 0.04, 0.02) * 2.2 * uNight;
    #else
      vec3 E = vDay * uDayRatio + vNightL * (uNight * NIGHT_GAIN);
    #endif

    if (m == M_lamp) emit = vec3(1.0, 0.70, 0.40) * 9.0 * uNight;
    #ifndef FLAT
      bool pane = m == M_glassB || m == M_glassG || m == M_glassD || m == M_glassS || m == M_winO;
      if (pane) {
        // A room behind each pane: blinds by day, lamps after dark, both by the seed the baked light was made with.
        float on = step(256.0 - 52.0 * clamp(uLitFraction / 0.55, 0.0, 1.0), seed) * smoothstep(0.0, 0.3, uNight);
        vec2 f = fwidth(vUv);
        bool arch = m == M_winO;
        float cols = arch ? 2.0 : 3.0, x = vUv.x * cols, fx = abs(fract(x) - 0.5);
        float fade = 1.0 - smoothstep(0.15, 0.6, f.x * cols);
        float frame = max(smoothstep(0.465 - f.x * cols, 0.475, fx), line(min(vUv.y, 1.0 - vUv.y), 0.03)) * fade;
        float close_ = 1.0 - smoothstep(0.12, 0.5, max(f.x, f.y)); // panes a few pixels wide melt into one tone
        float blind = mix(0.14, 0.7 * step(0.62, r1) * step(1.0 - r2 * 0.8, vUv.y), close_);
        vec3 room = mix(vec3(0.035), vec3(0.34, 0.33, 0.31), blind) * E * 0.5 + albedo * E;
        vec3 lampC = mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.82, 0.60), r2);
        float level = 0.16 + 0.95 * r1 * r1 * r1;
        emit = lampC * level * on * (0.35 + 0.85 * smoothstep(0.1, 0.95, vUv.y)) * mix(1.0, 0.55, blind) * (0.8 + 0.4 * r2);
        gloss = 1.0; base = m == M_glassS ? 0.38 : m == M_glassB ? 0.24 : m == M_glassG ? 0.22 : arch ? 0.05 : 0.14;
        vec3 metal = m == M_glassS ? vec3(0.45) : arch ? vec3(0.17, 0.09, 0.05) : vec3(0.20);
        albedo = mix(vec3(0.0), metal, frame);
        emit = mix(emit + room, vec3(0.0), frame); gloss *= 1.0 - frame;
        if (arch) { // a pointed head to every opening
          float dx = abs(vUv.x - 0.5) * 2.0, top = 1.0 - 0.32 * pow(dx, 1.6);
          float wall = smoothstep(top - f.y, top + f.y, vUv.y);
          albedo = mix(albedo, uPalette[M_sand] * 0.8, wall); emit *= 1.0 - wall; gloss *= 1.0 - wall;
        }
      } else if (m == M_skylight) {
        vec2 g = abs(fract(vUv * 3.0) - 0.5), f = fwidth(vUv * 3.0); float bar = max(smoothstep(0.44 - f.x, 0.46, g.x), smoothstep(0.44 - f.y, 0.46, g.y));
        emit = vec3(1.0, 0.78, 0.50) * 0.75 * uNight * (1.0 - bar); albedo = mix(albedo, vec3(0.6), bar); gloss = 0.8 * (1.0 - bar); base = 0.12;
      } else if (m == M_steel) { gloss = 0.55; base = 0.30; albedo *= 0.75; }
      else if (m == M_metal) { gloss = 0.3; }
      else if (m == M_rail) { gloss = 0.7; base = 0.10; albedo *= 0.8; }
      else if (m == M_poolw) { gloss = 1.0; base = 0.03; albedo *= 0.8 + 0.4 * vnoise(wp * 1.5 + uTime * 0.3); emit = vec3(0.01, 0.11, 0.13) * uNight; }
      else if (m == M_green) {
        vec2 s = abs(n.y) > 0.5 ? wp : vec2(wp.x * 0.8 + wp.y * 1.1, vWorldPos.y);
        albedo *= 0.35 + 0.45 * vnoise(s * 6.0) + 0.45 * vnoise(s * 17.0 + 3.0) + 0.35 * vnoise(s * 41.0) * (1.0 - smoothstep(20.0, 90.0, dist));
      }
      else if (m < M_glassB || m == M_mallroof || m == M_roof || m == M_g_coping) {
        // Render and stone: weather stains, and coursing up close.
        float v = vWorldPos.y; vec2 s = vec2(wp.x + wp.y, v);
        if (dist < 500.0) {
        albedo *= 0.88 + 0.16 * vnoise(s * vec2(0.35, 0.12)) + 0.08 * vnoise(s * 1.7);
        float fy = fwidth(v / 0.6); albedo *= 1.0 - 0.10 * step(m == M_sand || m == M_sand2 ? 2.0 : 0.0, 1.0) * (1.0 - smoothstep(0.1, 0.4, fy)) * smoothstep(0.44, 0.49, abs(fract(v / 0.6) - 0.5)) * (1.0 - abs(n.y));
        } else albedo *= 0.98;
      }
    #else
      if (m == M_g_pool) { albedo *= 0.85 + 0.3 * vnoise(wp * 1.3 + uTime * 0.3); gloss = 1.0; base = 0.03; emit = vec3(0.01, 0.11, 0.13) * uNight; }
    #endif

    vec3 col = albedo * E + emit;
    if (gloss > 0.0) {
      vec3 R = reflect(-V, n);
      #if !defined(INSTANCED) && !defined(FLAT)
        R = normalize(R + (vec3(r1, r2, fract(r1 + r2)) - 0.5) * 0.014 * (1.0 - smoothstep(0.1, 0.5, fwidth(vUv.x)))); // no two panes hang quite true
      #endif
      float fres = base + (1.0 - base) * pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 5.0);
      vec3 seen = textureLod(uMirror, R, m == M_steel || m == M_metal || m == M_paint ? 3.5 : mix(0.0, 2.6, smoothstep(30.0, 450.0, dist))).rgb;
      float sunOn = smoothstep(0.7, 1.2, dot(E, vec3(0.333)));
      seen += uLightColor * (pow(max(dot(R, uLightDir), 0.0), 400.0) * 14.0) * sunOn;
      col = col * (1.0 - fres * gloss) + seen * fres * gloss;
    }
    gl_FragColor = vec4(haze(col, dist), 1.0);
    ${OUTPUT}
  }
`;

const WATER_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${LIGHT}
  uniform sampler2D uReflection;
  uniform mat4 uReflectMatrix;
  uniform float uClip;
  varying vec3 vWorldPos;
  vec3 wave(vec2 p, float px) { // slope of three drifting octaves
    vec2 s = vec2(0.0);
    float a = 0.030, l = 9.0;
    for (int i = 0; i < 4; i++) {
      vec2 q = p / l + vec2(0.13, -0.09) * uTime * (1.0 + float(i) * 0.6); float e = 0.08;
      float h = vnoise(q); float keep = 1.0 - smoothstep(0.2, 0.7, px / l);
      s += vec2(vnoise(q + vec2(e, 0.0)) - h, vnoise(q + vec2(0.0, e)) - h) / e * a * keep;
      p = mat2(0.8, 0.6, -0.6, 0.8) * p; l *= 0.42; a *= 0.85;
    }
    return vec3(s, 0.0);
  }
  void main() {
    if (vWorldPos.y < uClip) discard;
    vec3 toCam = cameraPosition - vWorldPos, V = normalize(toCam);
    vec2 p = vWorldPos.xz, px = fwidth(p);
    vec2 s = wave(p, max(px.x, px.y)).xy;
    vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
    vec3 E = mapLight(vWorldPos);
    // A shallow, tiled basin over a pale bed: bright turquoise, with slow darker patches and light playing on it.
    float patch_ = vnoise(p * 0.012) * 0.6 + vnoise(p * 0.05 + 7.0) * 0.4;
    vec3 body = mix(vec3(0.045, 0.285, 0.300), vec3(0.075, 0.375, 0.370), patch_);
    float c1 = vnoise(p * 1.10 + uTime * 0.5), c2 = vnoise(p * 1.25 - uTime * 0.4 + 5.0);
    body *= 0.96 + 0.13 * pow(1.0 - abs(c1 - c2), 6.0) * (1.0 - smoothstep(0.3, 1.2, max(px.x, px.y)));
    vec4 q = uReflectMatrix * vec4(vWorldPos, 1.0);
    vec2 uv = q.xy / q.w + s * vec2(0.45, 0.9) * min(1.0, 60.0 / length(toCam) + 0.25);
    vec3 seen = texture2D(uReflection, clamp(uv, 0.002, 0.998)).rgb;
    vec3 R = reflect(-V, n);
    vec3 col = mix(body * E * mix(1.0, 0.55, uNight), seen, fres);
    col += uLightColor * pow(max(dot(R, uLightDir), 0.0), 500.0) * 5.0 * smoothstep(0.6, 1.0, E.g);
    gl_FragColor = vec4(applyFog(col, vWorldPos), 1.0);
    ${OUTPUT}
  }
`;

export async function loadDowntown(renderer, env) {
  const base = new URL('downtown/', document.baseURI);
  const picture = async (name) => {
    const res = await fetch(new URL(name, base));
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${name}`);
    const t = new THREE.Texture(await createImageBitmap(await res.blob(), { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' }));
    t.flipY = false;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  const [{ head, at }, dayMap, nightMap] = await Promise.all([read(new URL('downtown.bin', base)), picture('light-day.webp'), picture('light-night.webp')]);
  const [w, s, e, n] = head.region;
  const cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const dummy = new THREE.WebGLCubeRenderTarget(1);
  const mirror = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType });
  const own = {
    uScale: { value: new THREE.Vector3(...head.scale) }, uOrigin: { value: new THREE.Vector3(...head.origin) },
    uRange: { value: new THREE.Vector2(head.day, head.night) }, uRect: { value: new THREE.Vector4(w, s, 1 / (e - w), 1 / (n - s)) },
    uDayMap: { value: dayMap }, uNightMap: { value: nightMap }, uDayRatio: { value: new THREE.Vector3(1, 1, 1) },
    uPalette: { value: head.palette.map(([, r, g, b]) => new THREE.Vector3(r, g, b)) }, uMirror: { value: cube.texture }, uClip: { value: -1e4 },
    uHaze: { value: new THREE.Color() }, uReflection: { value: mirror.texture }, uReflectMatrix: { value: new THREE.Matrix4() },
  };
  const uniforms = { ...env.uniforms, ...own };
  const frag = fragment(head.palette);
  const make = (defs, extra = {}) => new THREE.ShaderMaterial({ uniforms: { ...uniforms, ...extra }, defines: defs, vertexShader: VERTEX, fragmentShader: frag, side: defs.INSTANCED || defs.FLAT ? THREE.DoubleSide : THREE.FrontSide });

  const group = new THREE.Group(), town = new THREE.Group(), ground = new THREE.Group(), small = new THREE.Group();
  group.add(town, ground, small);
  const still = (mesh) => { mesh.matrixAutoUpdate = false; return mesh; };

  // ---- buildings and fixed detail, a draw per 170 m block ----
  const m = unpack(at, 'm', true, head.scale[2] / head.scale[0]);
  const attrs = { aPos: new THREE.BufferAttribute(m.pos, 4), aNormal: new THREE.BufferAttribute(m.nor, 4, true), aDay: new THREE.BufferAttribute(m.day, 4, true), aNight: new THREE.BufferAttribute(m.night, 4, true) };
  const index = quadIndex(m.n), wall = make({});
  const cells = head.cells.map(([start, count, big, most, fine, x, y, z, r]) => {
    const g = new THREE.BufferGeometry();
    for (const k in attrs) g.setAttribute(k, attrs[k]);
    g.setIndex(index);
    g.setDrawRange(start * 6, count * 6);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x + EAST, z + GROUND, -(y + NORTH)), r);
    const mesh = still(new THREE.Mesh(g, wall));
    town.add(mesh);
    return { mesh, g, start, count, big, most, fine, centre: g.boundingSphere.center, r };
  });

  // ---- ground, roofs and water, lit by the top-down maps ----
  const f = unpack(at, 'f', false, head.scale[2] / head.scale[0]), water = head.palette.findIndex(([k]) => k === 'g_water');
  const fPos = new THREE.BufferAttribute(f.pos, 4), fNor = new THREE.BufferAttribute(f.nor, 4, true), pick = [[], []];
  for (let i = 0; i < f.n; i++) {
    const list = pick[(f.pos[i * 16 + 3] & 255) === water ? 1 : 0], o = i * 4;
    list.push(o, o + 1, o + 2);
    if (f.pos[o * 4 + 8] !== f.pos[o * 4 + 12] || f.pos[o * 4 + 9] !== f.pos[o * 4 + 13]) list.push(o, o + 2, o + 3);
  }
  const lakeMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, defines: { FLAT: 1 }, fragmentShader: WATER_FRAGMENT, side: THREE.DoubleSide });
  const [floor, lake] = [make({ FLAT: 1 }), lakeMaterial].map((material, i) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('aPos', fPos); g.setAttribute('aNormal', fNor);
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(pick[i]), 1));
    const mesh = still(new THREE.Mesh(g, material));
    mesh.frustumCulled = false;
    ground.add(mesh);
    return mesh;
  });
  floor.renderOrder = -100; lake.renderOrder = -99;

  // ---- palms, trees, cars, people, furniture ----
  const q = unpack(at, 'i', false), T = at('T'), count = T.length / 6;
  const light = (tag) => { // four samples of the same point: one light per thing
    const L = at(tag), C = at(`${tag}C`), out = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = ((L[i] + L[count + i] + L[2 * count + i] + L[3 * count + i]) / 4) * Math.sqrt(C[k * count + i] / 31);
    return out;
  };
  const tD = light('tD'), tN = light('tN');
  const [thing, palm] = [{ INSTANCED: 1 }, { INSTANCED: 1, CUTOUT: 1 }].map((defs) => make(defs, { uScale: { value: new THREE.Vector3(0.001, 0.001, 0.001) }, uOrigin: { value: new THREE.Vector3(-20, -20, -20) } }));
  const things = [];
  let first = 0;
  const shape = (name) => {
    const part = head.parts.find((p) => p[0] === name);
    if (!part) return null;
    const [, start, quads] = part, g = new THREE.BufferGeometry();
    g.setAttribute('aPos', new THREE.BufferAttribute(q.pos.slice(start * 16, (start + quads) * 16), 4));
    g.setAttribute('aNormal', new THREE.BufferAttribute(q.nor.slice(start * 16, (start + quads) * 16), 4, true));
    g.setIndex(quadIndex(quads));
    return g;
  };
  for (const [name, , , copies] of head.parts) {
    if (!copies) continue;
    const shapes = [shape(name), shape(`${name}Far`)].filter(Boolean); // palms have a lighter copy for the distance
    // Copies are grouped by 200 m squares so that those out of sight or too far away are not drawn.
    const squares = new Map();
    for (let i = first; i < first + copies; i++) {
      const key = `${Math.floor(T[i * 6] / 200)}_${Math.floor(T[i * 6 + 1] / 200)}`;
      if (!squares.has(key)) squares.set(key, []);
      squares.get(key).push(i);
    }
    for (const list of squares.values()) {
      const k = list.length, a = new Float32Array(k * 4), b = new Float32Array(k * 2), d = new Uint8Array(k * 4), nn = new Uint8Array(k * 4);
      const centre = new THREE.Vector3();
      list.forEach((i, j) => {
        a.set(T.subarray(i * 6, i * 6 + 4), j * 4); b.set(T.subarray(i * 6 + 4, i * 6 + 6), j * 2);
        d.set(tD.subarray(i * 4, i * 4 + 4), j * 4); nn.set(tN.subarray(i * 4, i * 4 + 4), j * 4);
        centre.add(new THREE.Vector3(T[i * 6] + EAST, 5, -(T[i * 6 + 1] + NORTH)));
      });
      const own4 = { iPlace: new THREE.InstancedBufferAttribute(a, 4), iMore: new THREE.InstancedBufferAttribute(b, 2), iDay: new THREE.InstancedBufferAttribute(d, 4, true), iNight: new THREE.InstancedBufferAttribute(nn, 4, true) };
      const sphere = new THREE.Sphere(centre.divideScalar(k), 155);
      const meshes = shapes.map((g) => {
        const h = new THREE.InstancedBufferGeometry();
        for (const key in g.attributes) h.setAttribute(key, g.attributes[key]);
        for (const key in own4) h.setAttribute(key, own4[key]);
        h.setIndex(g.index);
        h.instanceCount = k;
        h.boundingSphere = sphere;
        const mesh = still(new THREE.Mesh(h, /^(palm|tree)/.test(name) ? palm : thing));
        small.add(mesh);
        return mesh;
      });
      things.push({ car: name.startsWith('car'), meshes, centre: sphere.center, far: SMALL_FAR[name] || Infinity });
    }
    first += copies;
  }

  const fountain = createFountain(env, head.jets.map(([x, y]) => [x + EAST, y + NORTH]), WATER);
  group.add(fountain.object);

  // ---- what the old city leaves behind: only a shadow ----
  const casters = new THREE.Group();
  casters.visible = false;
  const rings = head.drop.map((r) => {
    const p = [];
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < r.length; i += 2) { const x = r[i] + EAST, y = r[i + 1] + NORTH; p.push([x, y]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { p, x0: x0 - 3, x1: x1 + 3, y0: y0 - 3, y1: y1 + 3 };
  });
  const replaced = (x, z) => inHole(x, z) || rings.some((r) => {
    const y = -z;
    if (x < r.x0 || x > r.x1 || y < r.y0 || y > r.y1) return false;
    let c = false;
    for (let i = 0, j = r.p.length - 1; i < r.p.length; j = i++) {
      const [ax, ay] = r.p[i], [bx, by] = r.p[j];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) c = !c;
      const l = (bx - ax) ** 2 + (by - ay) ** 2, t = l ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0;
      if ((x - ax - t * (bx - ax)) ** 2 + (y - ay - t * (by - ay)) ** 2 < 6) return true; // on the wall line
    }
    return c;
  });

  const sunRef = new THREE.Vector3(1.55, 1.40, 1.13).multiplyScalar(0.545).add(new THREE.Vector3(0.15, 0.19, 0.28));
  const cubeCamera = new THREE.CubeCamera(20, 20000, cube);
  cubeCamera.position.set(EAST + 60, 70, -(NORTH - 200));
  const lens = new THREE.PerspectiveCamera(), look = new THREE.Vector3(), at3 = new THREE.Vector3();
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  let drawnFor = -9, face = 6, frameNo = 0;
  // How much of each block to draw (big quads only, without slivers, or all), nearest block first so that what it
  // hides costs nothing.
  const lod = (from, bigOnly, near) => {
    for (const c of cells) {
      const d = c.centre.distanceTo(from);
      c.g.setDrawRange(c.start * 6, (bigOnly ? c.big : d - c.r > DETAIL_FAR[1] ? c.most : d - c.r > DETAIL_FAR[0] ? c.fine : c.count) * 6);
      c.mesh.renderOrder = -200 + d * 0.02;
    }
    if (near) for (const t of things) {
      const d = t.centre.distanceTo(from) - 155, far = t.meshes.length > 1 && d > (t.car ? CAR_FAR : PALM_FAR) ? 1 : 0;
      t.meshes.forEach((mesh, i) => { mesh.visible = i === far && d < t.far; });
    }
  };

  return {
    object: group, casters, head,
    /** Take the old buildings out of the tiles where this model stands, keeping them for the live shadow pass. */
    carve(tiles, burj) {
      const kept = [];
      const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], box = new THREE.Box3(new THREE.Vector3(HOLE[0] - 700, -1e4, HOLE[1] - 700), new THREE.Vector3(HOLE[2] + 700, 1e4, HOLE[3] + 700));
      for (const mesh of tiles) {
        const g = mesh.geometry;
        if (!g || !g.index || !g.attributes.position || !g.boundingSphere || !box.intersectsSphere(g.boundingSphere.clone().applyMatrix4(mesh.matrix))) continue;
        const ix = g.index.array, p = g.attributes.position;
        for (let i = 0; i < ix.length; i += 3) {
          for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, ix[i + k]).applyMatrix4(mesh.matrix);
          if (!replaced((v[0].x + v[1].x + v[2].x) / 3, (v[0].z + v[1].z + v[2].z) / 3)) continue;
          for (const c of v) kept.push(c.x, c.y, c.z);
          ix[i + 1] = ix[i + 2] = ix[i];
        }
        g.index.needsUpdate = true;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
      casters.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial()));
      if (burj) casters.add(burj);
      return kept.length / 9;
    },
    /** Before the frame is drawn: the light of the hour, blocks by distance, and the two reflections. */
    update(scene, camera, buildings, hide) {
      const u = env.uniforms, dayShare = 1 - env.night, up = Math.max(u.uLightDir.value.y, 0.12);
      own.uDayRatio.value.set(u.uLightColor.value.r * up + u.uAmbSky.value.r, u.uLightColor.value.g * up + u.uAmbSky.value.g, u.uLightColor.value.b * up + u.uAmbSky.value.b).divide(sunRef).multiplyScalar(dayShare);
      // The sky just above the horizon in the direction of view, as fogColor() in the shared shader code has it.
      const h = own.uHaze.value.copy(u.uSkyZenith.value).lerp(u.uSkyHorizon.value, 0.9), glow = camera.getWorldDirection(look).dot(u.uSunDir.value);
      h.r += u.uSkyGlow.value.r * 0.5 * Math.max(glow, 0) ** 5; h.g += u.uSkyGlow.value.g * 0.5 * Math.max(glow, 0) ** 5; h.b += u.uSkyGlow.value.b * 0.5 * Math.max(glow, 0) ** 5;
      fountain.update(camera);
      const target = renderer.getRenderTarget(), auto = renderer.autoClear;
      renderer.autoClear = true;
      if (Math.abs(env.t - drawnFor) > 0.012) { face = 0; if (drawnFor < 0) face = -1; drawnFor = env.t; }
      if (face < 6) {
        const seen = [...hide, lake, small, fountain.object].map((o) => { const s0 = o.visible; o.visible = false; return [o, s0]; });
        own.uMirror.value = dummy.texture;
        lod(cubeCamera.position, true, false);
        buildings.update(cubeCamera, 600, 0);
        if (cubeCamera.coordinateSystem !== renderer.coordinateSystem) { cubeCamera.coordinateSystem = renderer.coordinateSystem; cubeCamera.updateCoordinateSystem(); }
        cubeCamera.updateMatrixWorld();
        const from = face < 0 ? 0 : face, to = face < 0 ? 6 : face + 1; // all six at the start, then one a frame
        for (let i = from; i < to; i++) {
          cube.texture.generateMipmaps = i === 5;
          renderer.setRenderTarget(cube, i);
          renderer.render(scene, cubeCamera.children[i]);
        }
        face = to;
        own.uMirror.value = cube.texture;
        seen.forEach(([o, s0]) => { o.visible = s0; });
      }
      // The lake's mirror: the view from below the water line.
      const near = camera.position.distanceTo(at3.set(EAST + 60, 0, -(NORTH - 200))) < 3000;
      lake.visible = true;
      if (near && camera.position.y > WATER + 0.3 && frameNo++ % (camera.position.y > 120 ? 4 : 2) === 0) { // not every frame: waves hide the lag, more so from above
        const share = REFLECT[camera.position.y > 120 ? 1 : 0], size = renderer.getDrawingBufferSize(new THREE.Vector2()), mw = Math.round(size.x * share), mh = Math.round(size.y * share);
        if (mirror.width !== mw || mirror.height !== mh) mirror.setSize(mw, mh);
        lens.copy(camera, false);
        camera.getWorldDirection(look);
        lens.position.set(camera.position.x, 2 * WATER - camera.position.y, camera.position.z);
        lens.up.set(0, 1, 0);
        lens.lookAt(at3.copy(lens.position).add(look.set(look.x, -look.y, look.z)));
        lens.updateMatrixWorld();
        own.uReflectMatrix.value.multiplyMatrices(bias, lens.projectionMatrix).multiply(lens.matrixWorldInverse);
        const seen = [...hide, ground, small].map((o) => { const s0 = o.visible; o.visible = false; return [o, s0]; });
        own.uClip.value = WATER;
        lod(camera.position, true, false);
        buildings.update(camera, 0, 0);
        renderer.setRenderTarget(mirror);
        renderer.render(scene, lens);
        own.uClip.value = -1e4;
        seen.forEach(([o, s0]) => { o.visible = s0; });
      }
      renderer.setRenderTarget(target);
      renderer.autoClear = auto;
      lod(camera.position, false, true);
    },
  };
}
