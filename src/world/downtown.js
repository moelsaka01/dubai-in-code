// Downtown around Burj Khalifa, about 990 x 800 m, modelled and lit in Blender (blender/downtown). Inside this
// rectangle the generic city is cut away and this geometry stands in its place.
//
// There are two copies of the buildings. The distant one has large walls whose floors, piers and windows are painted
// by the shader and filtered to the pixel, so it is cheap and does not sparkle; every device loads it, and on Low it is
// all there is. The detailed one (High only) has every slab, fin and balcony as geometry and takes over close by.
//
// The light is baked: every quad carries soft shadows and bounced light at its corners, once for the afternoon and
// once for the night, and the ground reads the same from two top-down maps. At other hours the two are blended, so
// shadows here keep the direction they have at t = 0.3. Live work per frame is reflections: a small cube map for
// glass, redrawn when the hour changes, and a mirrored view for the lake.
import * as THREE from 'three';
import { COMMON, OUTPUT } from '../shaders/common.glsl.js';
import { ahead } from '../shaders/ahead.js';
import { createFountain } from './fountain.js';

const EAST = 7754, NORTH = 5782.5, GROUND = 1.5, WATER = GROUND - 0.9;
const REGION = [-430, -600, 560, 200]; // west, south, east, north of (EAST, NORTH), metres
const NEAR = 260;                      // a building shows its detailed copy within this many metres of the camera,
const NEAR_KEEP = 300;                 // and goes back to the distant one beyond this
const DETAIL_FAR = [70, 150];          // beyond these the detailed copy leaves out faces under 0.32 m, then under 0.52 m, wide
const SMALL_FAR = { man: 420, robe: 420, abaya: 420, child: 420, bollard: 260, bench: 420, cafe: 900, lantern: 700, streetlamp: 900, car0: 950, car1: 950, car2: 950 };
const AFAR = 950;                      // metres from the middle of the area: beyond this it is drawn in a few large pieces
const PLANT_FAR = 150, CAR_FAR = 170;  // beyond these palms and trees, and cars, are the lighter copies
const REFLECT = 0.36;                  // lake mirror, relative to the frame
const FEED = 3 << 20;                  // bytes of the detailed copies sent to the graphics card per frame (four times that when nothing moves),
const WARM = 6;                        // then blocks drawn once, all but unseen, per frame
const ARRIVE = 1.1;                    // seconds over which the blocks in view then change to their detailed copy

/** The rectangle in scene coordinates: x0, z0, x1, z1. */
export const HOLE = [EAST + REGION[0], -(NORTH + REGION[3]), EAST + REGION[2], -(NORTH + REGION[1])];
export const inHole = (x, z) => x > HOLE[0] && x < HOLE[2] && z > HOLE[1] && z < HOLE[3];
/** How low the camera may go: Downtown is modelled to be seen from the air, so 40 m there, easing off outside it. */
export const lowest = (x, z) => 40 * Math.max(0, 1 - Math.hypot(Math.max(HOLE[0] - x, 0, x - HOLE[2]), Math.max(HOLE[1] - z, 0, z - HOLE[3])) / 250);
export const nearHole = (x, z, by) => x > HOLE[0] - by && x < HOLE[2] + by && z > HOLE[1] - by && z < HOLE[3] + by;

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
  uniform vec2 uRange;     // full scale of the day and night light
  uniform vec3 uDayRatio;  // the light of this hour over the light the day was baked with: in the sun,
  uniform vec3 uShadeRatio; // and in the shade, where only the sky reaches
  uniform highp sampler2D uTable; // row 0: palette; rows 1 and 2: painted wall styles
  varying vec3 vWorldPos;
  varying vec3 vN;
  varying vec2 vUv;
  varying vec3 vDay;
  varying float vSunny;
  varying vec3 vNightL;
  flat varying vec4 vInfo; // material, seed 0..255, instance seed, a number of its own for each quad
  flat varying vec3 vAlbedo;
  #ifdef PAINTED
    flat varying vec3 vFrame;
    flat varying vec4 vStyle;  // share of a floor and of a bay that is frame, balcony depth, kind
    flat varying vec4 vGrid;   // floors, bays, balconies on, out of
  #endif
  void main() {
    int c = gl_VertexID & 3;
    vUv = vec2(c == 1 || c == 2 ? 1.0 : 0.0, c > 1 ? 1.0 : 0.0);
    float seed = floor(aPos.w / 256.0), mat = aPos.w - seed * 256.0;
    vInfo = vec4(mat, seed, 0.0, fract(float(gl_VertexID >> 2) * 0.61803398875));
    #ifdef PAINTED
      vec4 a = texelFetch(uTable, ivec2(int(mat) - 64, 1), 0), b = texelFetch(uTable, ivec2(int(mat) - 64, 2), 0);
      vInfo.x = a.x;
      vAlbedo = texelFetch(uTable, ivec2(int(a.x), 0), 0).rgb;
      vFrame = texelFetch(uTable, ivec2(int(a.y), 0), 0).rgb;
      vStyle = vec4(a.z, min(a.w, 0.92), b.x, b.w);
      vGrid = vec4(floor(seed / 16.0), mod(seed, 16.0), b.y, b.z);
    #else
      vAlbedo = texelFetch(uTable, ivec2(int(mat), 0), 0).rgb;
    #endif
    vec3 p = aPos.xyz * uScale + uOrigin;
    vN = aNormal;
    vDay = vNightL = vec3(0.0);
    #ifdef INSTANCED
      #ifdef CUTOUT
        if (mat == LEAF) vN = normalize(normalize(p.xzy * vec3(1.0, 1.3, -1.0) - vec3(0.0, 4.0, 0.0)) + aNormal * 0.35); // a crown is lit as one round thing
      #endif
      float s = sin(iPlace.w), k = cos(iPlace.w);
      p = vec3(p.x * k - p.y * s, p.x * s + p.y * k, p.z) * iMore.x + iPlace.xyz;
      vN = vec3(vN.x * k + vN.z * s, vN.y, -vN.x * s + vN.z * k);
      vInfo.z = iMore.y;
      vDay = iDay; vNightL = iNight;
    #elif !defined(FLAT)
      vDay = aDay; vNightL = aNight;
    #endif
    vDay *= vDay * uRange.x; vNightL *= vNightL * uRange.y;
    vSunny = smoothstep(0.30, 0.95, vDay.g); vDay *= mix(uShadeRatio, uDayRatio, vSunny);
    vWorldPos = vec3(p.x + ${EAST.toFixed(1)}, p.z + ${GROUND.toFixed(1)}, -(p.y + ${NORTH.toFixed(1)}));
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
  }
`;

const LIGHT = /* glsl */ `
  uniform vec3 uDayRatio;
  uniform vec3 uShadeRatio;
  const float NIGHT_GAIN = 2.6; // the bake is in lamp units; this sets it against the lit windows
  uniform vec4 uRect;     // the top-down maps: west, south, 1 / width, 1 / height
  uniform vec2 uRange;
  uniform sampler2D uDayMap;
  uniform sampler2D uNightMap;
  vec2 mapUv(vec3 wp) { return (vec2(wp.x - ${EAST.toFixed(1)}, -wp.z - ${NORTH.toFixed(1)}) - uRect.xy) * uRect.zw; }
  vec3 mapLight(vec3 wp) {
    vec2 uv = mapUv(wp);
    vec3 d = texture2D(uDayMap, uv).rgb, n = texture2D(uNightMap, uv).rgb;
    d *= d * uRange.x;
    return d * mix(uShadeRatio, uDayRatio, smoothstep(0.30, 0.95, d.g)) + n * n * uRange.y * uNight * NIGHT_GAIN;
  }
`;

/** Shader names for the palette, so the code below reads as materials and not as numbers. */
const defines = (names) => names.map((name, i) => `#define M_${name} ${i}`).join('\n');

// While the detailed copies of the blocks in view arrive, each pixel shows either the old copy or the new one, and the
// share of new ones grows. The pattern differs from frame to frame, so to the eye it is an even fade.
const FADE = /* glsl */ `
  #ifdef FADE
    uniform vec3 uFade; // share that is new, 1 for the new copy and 0 for the old, a shift for this frame
    float dither(vec2 p) { return fract(52.9829189 * fract(dot(p + uFade.z, vec2(0.06711056, 0.00583715)))); }
  #endif
`;

// What building walls share: haze, reflections, and rooms behind the glass.
const WALLS = /* glsl */ `
  uniform samplerCube uMirror;
  uniform vec3 uHaze; // the shared fog, simplified: one colour for the view and one exponential. This area is close.
  vec3 haze(vec3 col, float dist) { return mix(uHaze, col, exp(-uFogDensity * 0.9 * dist)); }

  // Share of a pixel of width w at x that falls on stripes covering [0, s) of every unit. Exact, so stripes thinner
  // than a pixel melt into their mean instead of sparkling.
  float stripes(float x, float s, float w) {
    w = max(w, 1e-4); float a = x - 0.5 * w, b = x + 0.5 * w;
    return clamp((floor(b) * s + min(fract(b), s) - floor(a) * s - min(fract(a), s)) / w, 0.0, 1.0);
  }

  // What glass mirrors. The cube holds the city as it is lit; the sky and the haze between are added, because a real
  // facade reflects kilometres of bright air and not the brown of the ground next to it.
  vec3 mirrored(vec3 R, float lod) {
    vec3 seen = textureLod(uMirror, R, lod).rgb;
    float grey = dot(seen, vec3(0.30, 0.55, 0.15));
    // Low sun: the sky is only warm on the sun's side (as in skyColor() of the shared code).
    float toward = dot(R.xz, uSunDir.xz) / max(length(R.xz) * length(uSunDir.xz), 1e-3) * 0.5 + 0.5, low = (1.0 - smoothstep(0.15, 0.7, uSunDir.y)) * (1.0 - uNight);
    vec3 rim = mix(uSkyHorizon, mix(uSkyHorizon, uSkyZenith, 0.6) * 0.85, low * (1.0 - toward * toward));
    vec3 air = mix(rim, uSkyZenith, clamp(R.y * 1.3, 0.0, 0.75)) * mix(0.62, 1.0, smoothstep(-0.35, 0.05, R.y)) * 1.12;
    seen = mix(vec3(grey), seen, 0.55);
    return mix(seen, air, (1.0 - uNight) * mix(0.62, 0.35, smoothstep(0.0, 0.2, R.y)));
  }

  // One room at night, seen through its window (uv across the pane): most are dark, the lit ones differ in size,
  // brightness and colour, and curtains, sills and ceilings leave only part of the pane bright.
  vec3 room(vec2 uv, float key, float share) {
    float h1 = fract(key * 91.17 + 0.13), h2 = fract(key * 47.31 + 0.57), h3 = fract(key * 23.77 + 0.29), h4 = fract(key * 131.9 + 0.71);
    if (h1 > share) return vec3(0.0);
    vec3 tint = h2 < 0.55 ? vec3(1.0, 0.56, 0.24) : h2 < 0.86 ? vec3(1.0, 0.72, 0.44) : h2 < 0.96 ? vec3(1.0, 0.86, 0.68) : vec3(0.66, 0.82, 1.0);
    float level = 0.07 + 0.22 * h3 + 1.0 * h3 * h3 * h3 * h3 * h3;
    float wide = 0.22 + 0.55 * h4, left = 0.08 + (0.84 - wide) * h2, low = 0.10 + 0.22 * h3, high = 0.62 + 0.26 * h4;
    vec2 a = smoothstep(vec2(left - 0.05, low - 0.05), vec2(left + 0.05, low + 0.05), uv), b = 1.0 - smoothstep(vec2(left + wide - 0.05, high - 0.05), vec2(left + wide + 0.05, high + 0.05), uv);
    float open_ = a.x * a.y * b.x * b.y;
    return tint * (level * mix(0.05, 1.0, open_) * (0.6 + 0.6 * uv.y));
  }
  vec3 cluster(vec2 at, float level, float seed) {
    float h = hash21(floor(at / exp2(level)) + seed + level * 17.0), k = fract(h * 57.3);
    return mix(vec3(1.0, 0.60, 0.30), vec3(1.0, 0.80, 0.58), k) * (0.02 + 1.15 * pow(h, 14.0));
  }
`;

// The distant copy: a wall is one large quad, and this draws its floors, piers, balconies and windows.
const PAINTED = (palette) => /* glsl */ `
  ${COMMON}
  ${defines(palette)}
  ${LIGHT}
  ${WALLS}
  ${FADE}
  varying vec3 vWorldPos;
  varying vec3 vN;
  varying vec2 vUv;
  varying vec3 vDay;
  varying float vSunny;
  varying vec3 vNightL;
  flat varying vec4 vInfo;
  flat varying vec3 vAlbedo;
  flat varying vec3 vFrame;
  flat varying vec4 vStyle;
  flat varying vec4 vGrid;
  void main() {
    #ifdef FADE
      if ((dither(gl_FragCoord.xy) < uFade.x) != (uFade.y > 0.5)) discard;
    #endif
    int m = int(vInfo.x + 0.5);
    vec3 n = normalize(vN), toCam = cameraPosition - vWorldPos, V = normalize(toCam);
    float dist = length(toCam);
    vec2 g = vUv * vGrid.xy.yx, w = fwidth(g); // bays across, floors up
    float facing = clamp(dot(n, V), 0.0, 1.0);
    // Seen at a slant, piers and slabs that stand out hide part of the glass behind them.
    float slantX = clamp(0.35 * (1.0 / max(facing, 0.25) - 1.0), 0.0, 0.5) * step(0.02, vStyle.y);
    float band = stripes(g.y, vStyle.x, w.y), pier = stripes(g.x + vStyle.y * 0.5, min(vStyle.y * (1.0 + slantX), 0.94), w.x);
    bool old = vStyle.w > 2.5, burj = vStyle.w > 1.5 && !old, curved = vStyle.w > 0.5 && vStyle.w < 1.5;
    if (old) { band = 1.0 - stripes(g.y - 0.30, 1.0 - vStyle.x, w.y); }
    float frame = 1.0 - (1.0 - band) * (1.0 - pier);
    vec3 day = vDay, lamp = vNightL * (uNight * NIGHT_GAIN), E = day + lamp, inE = day + lamp * (burj ? 0.10 : 0.45);
    if (!burj) { float grey = dot(lamp, vec3(0.4, 0.4, 0.2)); lamp = mix(lamp, vec3(grey), 0.45 * smoothstep(15.0, 60.0, vWorldPos.y)) * mix(1.0, 0.55, smoothstep(30.0, 110.0, vWorldPos.y)); E = day + lamp; }
    // Balconies: a rail across the lower part of the opening and a deep shadow under the slab above.
    float balcony = vStyle.z > 0.1 ? (vGrid.w > 1.5 ? stripes(g.x / vGrid.w, vGrid.z / vGrid.w, w.x / vGrid.w) : 1.0) : 0.0;
    float railing = balcony * stripes(g.y - vStyle.x, 0.28, w.y), under = stripes(g.y + 0.30, 0.30, w.y);
    float shadowed = 1.0 - under * mix(0.28, 0.55, balcony) * (1.0 - 0.6 * uNight);
    vec2 id = floor(g);
    float key = hash21(id + vInfo.w * 613.0), near = 1.0 - smoothstep(0.35, 1.0, max(w.x, w.y));
    float blind = mix(0.22, step(0.60, key), near);
    vec3 room_ = mix(vAlbedo * 0.9 + 0.02, vec3(0.42, 0.41, 0.39), blind * 0.32) * inE * 0.62 * shadowed;
    // Night: a pane near enough shows its own room; farther off, the mean of the rooms with the same spread floor by floor.
    float share = 0.26 * clamp(uLitFraction / 0.55, 0.0, 1.0) * smoothstep(0.0, 0.3, uNight);
    vec3 lit = vec3(0.0);
    if (share > 0.0) {
      float cols = old ? 1.0 : burj ? 0.5 : 3.0, x = g.x * cols, sill = old ? 0.30 : vStyle.x, up = clamp((fract(g.y) - sill) / max(0.94 - sill, 0.2), 0.0, 1.0);
      // Rooms smaller than a pixel: a few of them together, still some bright and most dark, never an even glow.
      float px = max(w.x * cols, w.y);
      if (px < 1.1) lit = room(vec2(fract(x), up), hash21(vec2(floor(x), id.y) + vInfo.w * 613.0), share * (0.5 + 1.1 * hash21(vec2(id.y, floor(vInfo.w * 97.0)))));
      if (px > 0.5) {
        float level = max(log2(max(w.x * cols * 0.4, w.y) * 1.3), -1.0), f0 = floor(level);
        vec2 at = vec2(x * 0.4, g.y); // square on the wall: a pane is a third as wide as it is high
        lit = mix(lit, mix(cluster(at, f0, vInfo.w * 613.0), cluster(at, f0 + 1.0, vInfo.w * 613.0), level - f0) * share, smoothstep(0.5, 1.1, px));
      }
      if (burj) lit *= 0.6;
    }
    float fres = (m == M_glassD ? 0.16 : m == M_winO ? 0.05 : m == M_bglass ? 0.40 : 0.26); fres += (1.0 - fres) * pow(1.0 - facing, 5.0);
    vec3 R = reflect(-V, n); R = normalize(R + (vec3(key, fract(key * 7.0), fract(key * 13.0)) - 0.5) * 0.012 * near);
    vec3 glass = mix(room_, mirrored(R, mix(1.0, 3.0, smoothstep(150.0, 900.0, dist))), fres * (1.0 - 0.45 * balcony)) + lit * shadowed;
    float sunOn = vSunny;
    glass += uLightColor * (pow(max(dot(R, uLightDir), 0.0), 220.0) * 3.0) * sunOn;
    if (old) glass = room_ * 0.6 + lit * 1.2;
    glass = mix(glass, vec3(0.40, 0.46, 0.47) * E * 0.8, railing * 0.45);
    vec3 solid = vFrame * E * (old ? 0.94 + 0.12 * vnoise(vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y) * 0.4) : 1.0);
    if (burj) { // polished steel fins catch the sky and, after dark, the floodlights
      lamp *= mix(0.30, 1.35, pier / max(frame, 1e-3)); solid = vFrame * (day + lamp);
      solid = mix(solid, mirrored(R, 4.0), 0.30 + 0.25 * pow(1.0 - facing, 3.0));
      solid += vFrame * lamp * 0.5;
    }
    vec3 col = mix(glass, solid, frame);
    gl_FragColor = vec4(haze(col, dist), 1.0);
    ${OUTPUT}
  }
`;

// Everything else: the detailed copy, the ground and roofs (FLAT), and the things drawn many times (INSTANCED).
const fragment = (palette) => /* glsl */ `
  ${COMMON}
  ${defines(palette)}
  ${LIGHT}
  ${WALLS}
  ${FADE}
  uniform float uClip;
  uniform sampler2D uFoliage;
  varying vec3 vWorldPos;
  varying vec3 vN;
  varying vec2 vUv;
  varying vec3 vDay;
  varying float vSunny;
  varying vec3 vNightL;
  flat varying vec4 vInfo;
  flat varying vec3 vAlbedo;

  vec3 roofing(vec2 wp) {
    vec2 q = mat2(0.94, 0.34, -0.34, 0.94) * wp / 5.0, f = fwidth(q), g = abs(fract(q) - 0.5);
    float joint = max(smoothstep(0.485 - f.x, 0.495, g.x), smoothstep(0.485 - f.y, 0.495, g.y)) * (1.0 - smoothstep(0.2, 0.7, max(f.x, f.y)));
    return (1.0 - 0.12 * joint) * (0.96 + 0.06 * hash21(floor(q))) * (0.80 + 0.32 * vnoise(wp * 0.05 + 9.0)) * mix(vec3(1.0), groundTex(wp, 4.0, 5.0), 0.4);
  }
  vec3 liveLight(vec3 p) {
    return uLightColor * max(uLightDir.y, 0.0) * sunLight(p + vec3(0.0, 1.5, 0.0), vec3(0.0, 1.0, 0.0)) + uAmbSky * cityAO(p, cityInfo(p));
  }

  void main() {
    #ifdef FADE
      if ((dither(gl_FragCoord.xy) < uFade.x) != (uFade.y > 0.5)) discard;
    #endif
    #ifdef CUTOUT
      if (vWorldPos.y < uClip) discard; // only here: a discard costs the early depth test
    #endif
    int m = int(vInfo.x + 0.5);
    float seed = vInfo.y, r1 = fract(seed * 0.618034 + 0.13), r2 = fract(seed * 0.754877 + 0.71);
    vec3 n = normalize(vN), toCam = cameraPosition - vWorldPos, V = normalize(toCam);
    #if defined(INSTANCED) || defined(FLAT)
      if (!gl_FrontFacing) n = -n;
    #endif
    vec3 albedo = vAlbedo, emit = vec3(0.0);
    float gloss = 0.0, base = 0.04; // mirror share, reflectance face-on
    vec2 wp = vWorldPos.xz;
    float dist = length(toCam);

    #ifdef FLAT
      vec3 E = mapLight(vWorldPos);
      float px = max(fwidth(wp.x), fwidth(wp.y));
      float tone = vnoise(wp * 0.06) * 0.6 + vnoise(wp * 0.7) * 0.4;
      if (m == M_g_road) albedo *= groundTex(wp, 2.0, 6.0) * (0.85 + 0.35 * tone);
      else if (m == M_g_grass) { // mown, watered in patches, dry at the edges
        albedo = mix(albedo, vec3(0.150, 0.150, 0.085), 0.35 + 0.55 * smoothstep(0.35, 0.8, vnoise(wp * 0.045 + 3.0))) * (0.85 + 0.3 * tone) * groundTex(wp, 3.0, 5.0);
        albedo *= 1.0 + 0.10 * (smoothstep(0.45, 0.55, abs(fract((wp.x * 0.8 + wp.y * 0.6) / 9.0) - 0.5) * 2.0) - 0.5) * (1.0 - smoothstep(0.8, 3.0, px));
      }
      else if (m == M_g_base || m == M_g_walk || m == M_g_prom) {
        // Paving: slabs with joints, laid in bands, each slab a little different. Fades to its mean with distance.
        vec2 q = m == M_g_walk ? wp / vec2(0.9, 0.9) : (m == M_g_prom ? wp / vec2(1.2, 1.2) : mat2(0.924, 0.383, -0.383, 0.924) * wp / 1.6);
        vec2 f = fwidth(q); float keep = 1.0 - smoothstep(0.25, 0.8, max(f.x, f.y));
        vec2 g = abs(fract(q) - 0.5); float joint = smoothstep(0.47 - f.x, 0.49, g.x) + smoothstep(0.47 - f.y, 0.49, g.y);
        float slab = hash21(floor(q)) - 0.5;
        albedo *= 1.0 + keep * (slab * 0.16 - min(joint, 1.0) * 0.24);
        vec2 big = abs(fract(q / 8.0) - 0.5); float f8 = max(f.x, f.y) / 8.0;
        float band = max(smoothstep(0.45 - f8, 0.45 + f8, big.x), smoothstep(0.45 - f8, 0.45 + f8, big.y));
        albedo = mix(albedo, albedo * vec3(0.70, 0.64, 0.58), band * 0.5 * (1.0 - smoothstep(0.03, 0.12, f8)));
        albedo *= (0.88 + 0.24 * tone) * mix(vec3(1.0), groundTex(wp, 4.0, 3.0), 0.30);
      } else if (m == M_mallroof || m == M_roof) {
        albedo *= roofing(wp);
        vec2 rim = min(wp - uHole.xy, uHole.zw - wp); // a roof may run on past the light map: hand over to the live sun before its edge
        float k = 1.0 - smoothstep(2.0, 45.0, min(rim.x, rim.y));
        if (k > 0.0) E = mix(E, liveLight(vWorldPos), k * (1.0 - uNight));
      } else if (m == M_g_marks) albedo *= 0.75 + 0.35 * tone;
      else if (m == M_g_pool) { albedo *= 0.85 + 0.3 * vnoise(wp * 1.3 + uTime * 0.3); gloss = 1.0; base = 0.03; emit = vec3(0.01, 0.10, 0.12) * uNight; }
      // The rim of the modelled area turns into the older city's ground, in its colours and its light, along a ragged line.
      vec2 rim = min(wp - uHole.xy, uHole.zw - wp);
      float away = min(rim.x, rim.y) + (vnoise(wp * 0.03) - 0.5) * 34.0 + (vnoise(wp * 0.15) - 0.5) * 10.0;
      if (away < 62.0 && vWorldPos.y < 3.0 && m != M_g_marks) {
        float k = 1.0 - smoothstep(4.0, 62.0, away);
        vec4 info = cityInfo(vWorldPos);
        float drift = vnoise(wp * 0.0035) * 0.6 + vnoise(wp * 0.03) * 0.4, urban = smoothstep(0.02, 0.30, info.a * 0.6 + info.b * 0.6);
        vec3 there = mix(mix(vec3(0.47, 0.39, 0.25), vec3(0.56, 0.48, 0.33), drift), mix(vec3(0.38, 0.365, 0.34), vec3(0.45, 0.43, 0.395), vnoise(wp * 0.012 + 40.0)), urban * 0.85);
        there *= (0.94 + 0.12 * vnoise(wp / 55.0 + 7.0)) * mix(mix(vec3(1.0), groundTex(wp + 30.0 * vnoise(wp * 0.013), 0.0, 24.0), 0.5), groundTex(wp, 1.0, 3.2), step(0.5, urban));
        if (m == M_g_road) there = vec3(0.140, 0.137, 0.133) * groundTex(wp, 2.0, 7.0); else if (m == M_g_kerb) there = vec3(0.40, 0.385, 0.36); else if (m == M_g_grass) there = mix(albedo, there, 0.5);
        vec3 light = uLightColor * max(uLightDir.y, 0.0) * sunLight(vWorldPos, vec3(0.0, 1.0, 0.0)) + uAmbSky * cityAO(vWorldPos, info) + lampLight(vWorldPos, 0.0) + lampLight(vWorldPos, 60.0) * 0.9;
        albedo = mix(albedo, there, k); E = mix(E, light, k);
      }
    #elif defined(INSTANCED)
      vec3 D = vDay, N = vNightL * (uNight * NIGHT_GAIN);
      float sunny = vSunny;
      float facing = max(dot(n, uLightDir), 0.0);
      if (m == M_frond || m == M_leaf) facing = 0.30 + 0.60 * abs(dot(n, uLightDir)); // leaves let light through
      vec3 E = D * mix(0.75 + 0.25 * n.y, 0.36 + 1.05 * facing, sunny) + N * (0.72 + 0.28 * n.y);
      #ifdef CUTOUT
      if (m == M_frond || m == M_leaf) {
        vec2 uv;
        if (m == M_frond) {
          float k = mod(seed, 8.0), far = step(16.0, seed), side = step(8.0, mod(seed, 16.0));
          uv = vec2((k + vUv.y) / (far > 0.5 ? 2.0 : 3.0), 0.75 + (side - 0.5) * 0.46 * vUv.x);
        } else uv = vec2((step(128.0, seed) + clamp(vUv.x, 0.01, 0.99) * 0.875) * 0.5, clamp(vUv.y, 0.01, 0.99) * 0.4375);
        vec4 t = texture2D(uFoliage, uv);
        float lod = log2(max(max(fwidth(uv.x), fwidth(uv.y)) * 1024.0, 1.0));
        if (t.a * (1.0 + 0.30 * lod) < 0.42) discard; // small mips are thin: ask less of them, so that crowns stay full
        albedo = t.rgb * t.rgb * 0.62; // greyed: dusty desert greens
        albedo = mix(albedo, vec3(dot(albedo, vec3(0.35, 0.5, 0.15))) * vec3(0.90, 1.0, 0.78), 0.50) * (0.85 + 0.3 * vInfo.z);
        float up = clamp((vWorldPos.y - 3.5) / 5.0, 0.0, 1.0);
        albedo *= m == M_leaf ? mix(0.50, 1.15, up) : 0.75 + 0.35 * uv.x;
      } else if (m == M_trunk) albedo *= 0.55 + 0.9 * texture2D(uFoliage, vec2(vWorldPos.y * 0.35, 0.47 + 0.02 * vUv.x)).g + 0.35 * step(0.5, fract(vWorldPos.y * 3.0));
      else
      #endif
      if (m == M_leaf) albedo *= 0.45 + 0.5 * vnoise(vWorldPos.xz * 9.0 + vWorldPos.y * 7.0) + 0.5 * vnoise(vWorldPos.xz * 23.0 - vWorldPos.y * 19.0);
      else if (m == M_paint) {
        float k = vInfo.z;
        albedo = k < 0.44 ? vec3(0.62) : k < 0.60 ? vec3(0.30, 0.31, 0.32) : k < 0.78 ? vec3(0.025) : k < 0.88 ? vec3(0.11, 0.115, 0.12) : k < 0.92 ? vec3(0.24, 0.20, 0.15) : k < 0.96 ? vec3(0.22, 0.025, 0.02) : vec3(0.04, 0.07, 0.16);
        gloss = 0.8; base = 0.05;
      } else if (m == M_carglass) { gloss = 1.0; base = 0.10; }
      else if (m == M_cloth) albedo = vInfo.z < 0.55 ? vec3(0.72) : mix(vec3(0.10, 0.16, 0.30), vec3(0.45, 0.14, 0.09), fract(vInfo.z * 7.0));
      else if (m == M_canvas) albedo = vInfo.z < 0.7 ? albedo : vec3(0.34, 0.09, 0.05);
      if (m == M_head) emit = vec3(1.0, 0.9, 0.72) * 4.0 * uNight;
      if (m == M_tail) emit = vec3(1.0, 0.04, 0.02) * 1.8 * uNight;
    #else
      vec3 lamp = vNightL * (uNight * NIGHT_GAIN);
      if (m != M_bsteel && m != M_bglass) lamp = mix(lamp, vec3(dot(lamp, vec3(0.4, 0.4, 0.2))), 0.45 * smoothstep(15.0, 60.0, vWorldPos.y)) * mix(1.0, 0.55, smoothstep(30.0, 110.0, vWorldPos.y));
      vec3 E = vDay + lamp;
      if ((m == M_mallroof || m == M_roof) && n.y > 0.9) {
        vec2 rim = min(wp - uHole.xy, uHole.zw - wp);
        if (min(rim.x, rim.y) < 0.0) { albedo *= roofing(wp); E = mix(liveLight(vWorldPos), lamp, uNight); } // lit only at its corners: too coarse for shadows
      }
    #endif

    if (m == M_lamp) emit = vec3(1.0, 0.72, 0.42) * 7.0 * uNight;
    #if !defined(FLAT) && !defined(INSTANCED)
      bool pane = m == M_glassB || m == M_glassG || m == M_glassD || m == M_glassS || m == M_winO || m == M_bglass;
      vec2 fuv = fwidth(vUv);
      if (pane) {
        // A room behind each pane: blinds by day, lamps after dark.
        bool arch = m == M_winO, fine = m == M_bglass;
        float cols = arch ? 2.0 : 3.0, x = vUv.x * cols, fx = fuv.x * cols;
        float near = 1.0 - smoothstep(0.35, 1.0, max(fx, fuv.y));
        float frame = max(stripes(x + 0.03, 0.06, fx), stripes(vUv.y + 0.02, 0.05, fuv.y));
        float blind = mix(0.22, step(0.60, r1) * step(1.0 - r2 * 0.8, vUv.y), near);
        float shade_ = 1.0 - 0.30 * smoothstep(0.72, 1.0, vUv.y);
        vec3 inside = mix(albedo * 0.9 + 0.02, vec3(0.42, 0.41, 0.39), blind * 0.40) * (E - lamp * (fine ? 0.90 : 0.55)) * 0.62 * shade_;
        // Rooms come on by the flat (the seed the bake used), and within a flat window by window.
        float on = step(256.0 - 52.0 * clamp(uLitFraction / 0.55, 0.0, 1.0), seed), night = smoothstep(0.0, 0.3, uNight);
        float share = mix(0.055, 0.72, on) * night, wins = arch || fine ? 1.0 : 2.0, xw = vUv.x * wins;
        vec3 lit = share > 0.0 ? mix(vec3(1.0, 0.68, 0.40) * share * 0.10, room(vec2(fract(xw), vUv.y), hash21(vec2(vInfo.w * 811.0, floor(xw) + 3.0)), share), 1.0 - smoothstep(0.5, 1.4, max(fuv.x * wins, fuv.y))) : vec3(0.0);
        if (fine) lit *= 0.6;
        gloss = 1.0; base = m == M_glassS ? 0.34 : fine ? 0.40 : m == M_glassD ? 0.16 : arch ? 0.05 : 0.26;
        vec3 metal = m == M_glassS || fine ? vec3(0.45) : arch ? vec3(0.17, 0.09, 0.05) : vec3(0.26);
        albedo = metal * frame; emit = (lit + inside) * (1.0 - frame); gloss *= 1.0 - frame;
        if (arch) { // a pointed head to every opening
          float dx = abs(vUv.x - 0.5) * 2.0, top = 1.0 - 0.32 * pow(dx, 1.6);
          float wall = smoothstep(top - fuv.y, top + fuv.y, vUv.y);
          albedo = mix(albedo, vec3(0.45, 0.37, 0.27), wall); emit *= 1.0 - wall; gloss *= 1.0 - wall;
        }
      } else if (m == M_skylight) {
        float bar = max(stripes(vUv.x * 3.0 + 0.05, 0.1, fuv.x * 3.0), stripes(vUv.y * 3.0 + 0.05, 0.1, fuv.y * 3.0));
        emit = vec3(1.0, 0.78, 0.50) * 0.13 * (0.4 + 1.2 * hash21(floor(vUv * 3.0) + seed)) * uNight * (1.0 - bar); albedo = mix(albedo, vec3(0.6), bar); gloss = 0.8 * (1.0 - bar); base = 0.12;
      } else if (m == M_bsteel) { // polished fins: they catch the sky and, after dark, the floodlights
        gloss = 1.0; base = 0.30; emit = albedo * lamp * 0.5;
      } else if (m == M_steel) { gloss = 0.55; base = 0.30; albedo *= 0.85; }
      else if (m == M_metal) { gloss = 0.3; }
      else if (m == M_rail) { gloss = 0.4; base = 0.08; albedo *= 0.8; }
      else if (m == M_poolw) { gloss = 1.0; base = 0.03; albedo *= 0.8 + 0.4 * vnoise(wp * 1.5 + uTime * 0.3); emit = vec3(0.01, 0.10, 0.12) * uNight; }
      else if (m == M_green) {
        vec2 s = abs(n.y) > 0.5 ? wp : vec2(wp.x * 0.8 + wp.y * 1.1, vWorldPos.y);
        albedo *= 0.45 + 0.40 * vnoise(s * 6.0) + 0.40 * vnoise(s * 17.0 + 3.0) + 0.30 * vnoise(s * 41.0) * (1.0 - smoothstep(20.0, 90.0, dist));
      }
      else if (m < M_glassB || m == M_mallroof || m == M_roof || m == M_g_coping) {
        // Render and stone: weather stains, and coursing up close.
        float v = vWorldPos.y; vec2 s = vec2(wp.x + wp.y, v);
        if (dist < 500.0) {
        albedo *= 0.90 + 0.13 * vnoise(s * vec2(0.35, 0.12)) + 0.07 * vnoise(s * 1.7);
        float fy = fwidth(v / 0.6); albedo *= 1.0 - 0.10 * step(m == M_sand || m == M_sand2 ? 2.0 : 0.0, 1.0) * (1.0 - smoothstep(0.1, 0.4, fy)) * smoothstep(0.44, 0.49, abs(fract(v / 0.6) - 0.5)) * (1.0 - abs(n.y));
        } else albedo *= 0.99;
      }
    #endif

    vec3 col = albedo * E + emit;
    if (gloss > 0.0) {
      vec3 R = reflect(-V, n);
      #if !defined(INSTANCED) && !defined(FLAT)
        R = normalize(R + (vec3(r1, r2, fract(r1 + r2)) - 0.5) * 0.014 * (1.0 - smoothstep(0.1, 0.5, fuv.x))); // no two panes hang quite true
      #endif
      float fres = base + (1.0 - base) * pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 5.0);
      vec3 seen = mirrored(R, m == M_steel || m == M_bsteel || m == M_metal || m == M_paint ? 3.5 : mix(0.5, 2.6, smoothstep(30.0, 450.0, dist)));
      float sunOn = vSunny * (1.0 - uNight);
      seen += uLightColor * (pow(max(dot(R, uLightDir), 0.0), 400.0) * 5.0) * sunOn;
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
  uniform sampler2D uLake;
  uniform mat4 uReflectMatrix;
  uniform float uMirrorOn;
  uniform float uClip;
  varying vec3 vWorldPos;
  // Slope of the water: gusts carry short ripples across a slow swell. Waves smaller than a pixel become roughness.
  vec2 wave(vec2 p, float px, out float rough) {
    vec2 s = vec2(0.0); rough = 0.0;
    float gust = 0.45 + 0.9 * smoothstep(0.30, 0.75, vnoise(p * 0.018 + uTime * vec2(0.05, 0.02)));
    float a = 0.055, l = 7.0;
    for (int i = 0; i < 4; i++) {
      vec2 q = p / l + vec2(0.16, -0.10) * uTime * (1.0 + float(i) * 0.7); float e = 0.10;
      float h = vnoise(q), keep = 1.0 - smoothstep(0.25, 0.9, px / l);
      s += vec2(vnoise(q + vec2(e, 0.0)) - h, vnoise(q + vec2(0.0, e)) - h) / e * a * keep * gust;
      rough += a * (1.0 - keep) * gust;
      p = mat2(0.8, 0.6, -0.6, 0.8) * p; l *= 0.44; a *= 0.92;
    }
    return s;
  }
  void main() {
    if (vWorldPos.y < uClip) discard;
    vec3 toCam = cameraPosition - vWorldPos, V = normalize(toCam);
    vec2 p = vWorldPos.xz, dp = fwidth(p); float px = max(dp.x, dp.y), rough;
    vec2 s = wave(p, px, rough);
    vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0) * (1.0 - 1.5 * rough);
    vec3 E = mapLight(vWorldPos), lake = texture2D(uLake, mapUv(vWorldPos)).rgb;
    // Depth: pale over the shelf at the edge, turquoise farther out, and a dark basin under the fountain. The view is
    // bent at the surface, so the bed shifts with every ripple.
    float shore = lake.r * 42.0, deep = lake.g;
    vec2 bed = p + s * 9.0 - V.xz / max(V.y, 0.25) * 0.8;
    float patch_ = vnoise(bed * 0.016) * 0.6 + vnoise(bed * 0.07 + 7.0) * 0.4;
    vec3 body = mix(vec3(0.080, 0.330, 0.345), vec3(0.028, 0.235, 0.270), smoothstep(0.0, 22.0, shore + (patch_ - 0.5) * 14.0));
    body = mix(body, vec3(0.012, 0.115, 0.140), deep * 0.85);
    vec2 tile = bed / 6.0, ft = fwidth(tile); float seam = max(smoothstep(0.47 - ft.x, 0.49, abs(fract(tile.x) - 0.5)), smoothstep(0.47 - ft.y, 0.49, abs(fract(tile.y) - 0.5)));
    body *= 1.0 - 0.06 * seam * (1.0 - smoothstep(0.15, 0.5, max(ft.x, ft.y)));
    float c1 = vnoise(p * 0.85 + uTime * 0.45), c2 = vnoise(p * 0.97 - uTime * 0.38 + 5.0);
    body *= 0.95 + 0.22 * pow(1.0 - abs(c1 - c2), 7.0) * (1.0 - smoothstep(0.3, 1.4, px)) * (1.0 - uNight);
    body *= 1.0 + dot(s, normalize(uSunDir.xz + 1e-4)) * 2.2 * (1.0 - uNight); // the near side of a ripple shows more bed than the far side
    vec4 q = uReflectMatrix * vec4(vWorldPos, 1.0);
    vec2 uv = q.xy / q.w + s * vec2(0.30, 0.75) * min(1.0, 80.0 / length(toCam) + 0.35);
    float lod = 0.6 + 26.0 * rough + 1.6 * uNight;
    vec3 seen = textureLod(uReflection, clamp(uv, 0.002, 0.998), lod).rgb;
    if (uNight > 0.0) seen = mix(seen, textureLod(uReflection, clamp(uv + vec2(0.0, 0.03), 0.002, 0.998), lod + 1.5).rgb, 0.45); // lights drawn out toward the eye
    vec3 R = reflect(-V, n);
    seen = mix(envPlain(vec3(R.x, abs(R.y), R.z)), seen, uMirrorOn);
    vec3 col = mix(body * E * mix(1.0, 0.34, uNight) + vec3(0.002, 0.016, 0.020) * uNight * (1.0 - deep * 0.5), seen, clamp(fres * mix(1.35, 2.6, uNight), 0.0, 1.0));
    float shine = mix(420.0, 60.0, clamp(rough * 9.0, 0.0, 1.0));
    col += uLightColor * pow(max(dot(R, uLightDir), 0.0), shine) * (shine / 140.0) * smoothstep(0.6, 1.0, E.g) * (1.0 - uNight);
    gl_FragColor = vec4(applyFog(col, vWorldPos), 0.0); // alpha 0: this pixel moves (see post.js, refining)
    ${OUTPUT}
  }
`;

/** Two triangles a quad. Both end on corner 0, the corner whose flat values the pixels get. */
const quadIndex = (n) => {
  const index = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) index.set([i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3, i * 4], i * 6);
  return new THREE.BufferAttribute(index, 1);
};

// The names of the palette in town.bin, in order, written into the build (vite.config.js): the shaders depend on them, and
// with them here the shaders can be built while the model is still on its way.
const PALETTE = typeof __PALETTE__ === 'undefined' ? null : __PALETTE__;
const KINDS = { wall: {}, painted: { PAINTED: 1 }, wallFade: { FADE: 1 }, paintedFade: { PAINTED: 1, FADE: 1 }, floor: { FLAT: 1 }, lake: { FLAT: 1 }, thing: { INSTANCED: 1 }, plant: { INSTANCED: 1, CUTOUT: 1 } };
const makeMaterial = (kind, names, uniforms) => new THREE.ShaderMaterial({
  uniforms, defines: { LEAF: names.indexOf('leaf').toFixed(1), ...KINDS[kind] }, vertexShader: VERTEX,
  fragmentShader: kind === 'lake' ? WATER_FRAGMENT : (kind.startsWith('painted') ? PAINTED : fragment)(names), side: KINDS[kind].INSTANCED || KINDS[kind].FLAT ? THREE.DoubleSide : THREE.FrontSide,
});
/** Have the shaders built ahead: the ones of the light copy for the first view, the change to the detailed one for later. */
export function queueDowntownShaders() {
  if (!PALETTE) return;
  for (const kind of ['painted', 'wall', 'floor', 'lake', 'plant', 'thing']) ahead(makeMaterial(kind, PALETTE, {}), kind === 'thing' ? 'later' : 'first', { lacks: ['normal', 'position'] });
  for (const kind of ['paintedFade', 'wallFade']) ahead(makeMaterial(kind, PALETTE, {}), 'detail', { lacks: ['normal', 'position'] });
}

const small_ = (level) => (level === 'high' ? '' : '-s');
/** What must be here before Downtown can be shown, in the order it is asked for. */
export const firstFiles = (level) => ['town.bin', `light-day${small_(level)}.webp`, `light-night${small_(level)}.webp`, 'foliage.webp', 'lake.webp'].map((f) => `downtown/${f}`);
export const DETAIL_FILE = 'downtown/detail.bin';

/**
 * Load the light copy of Downtown and build it. The detailed copy comes later: see fetchDetail().
 * @param {'high' | 'low'} level Low takes smaller light maps and leaves out the smallest things
 * @param {Function} onFetched called when the files are here, or cannot be had: from then on the line is free for others
 */
export async function loadDowntown(renderer, env, level, downloads, onFetched) {
  const high = level === 'high';
  const worker = new Worker(new URL('./downtownWorker.js', import.meta.url), { type: 'module' }), waiting = new Map();
  worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (data.error) w[1](new Error(data.error)); else w[0](data); };
  worker.onerror = (e) => { for (const w of waiting.values()) w[1](new Error(e.message || 'the Downtown worker stopped')); waiting.clear(); };
  const unpacked = (name, file) => new Promise((ok, no) => { waiting.set(name, [ok, no]); worker.postMessage({ id: name, file }); });
  const picture = async (file, options = {}) => {
    const t = new THREE.Texture(await createImageBitmap(await file, { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none' }));
    t.flipY = false;
    t.anisotropy = high ? 8 : 2;
    Object.assign(t, options);
    t.needsUpdate = true;
    return t;
  };
  const files = firstFiles(level).map((path) => downloads.get(path));
  Promise.all(files).catch(() => {}).then(onFetched);
  const [{ head, sets, index: townIndex, places }, dayMap, nightMap, foliage, lakeMap] = await Promise.all([files[0].then((file) => unpacked('town', file)), picture(files[1]), picture(files[2]), picture(files[3], { wrapS: THREE.ClampToEdgeWrapping }), picture(files[4])]);
  const [w, s, e, n] = head.region;
  const cube = new THREE.WebGLCubeRenderTarget(high ? 256 : 128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const dummy = new THREE.WebGLCubeRenderTarget(1);
  const mirror = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  // Colours and painted wall styles, looked up once per vertex.
  const table = new Float32Array(256 * 3 * 4);
  head.palette.forEach(([, r, g, b], i) => table.set([r, g, b, 1], i * 4));
  head.styles.forEach((k, i) => { table.set(k.slice(0, 4), (256 + i) * 4); table.set(k.slice(4), (512 + i) * 4); });
  const lookup = new THREE.DataTexture(table, 256, 3, THREE.RGBAFormat, THREE.FloatType);
  lookup.needsUpdate = true;
  const own = {
    uScale: { value: new THREE.Vector3(...head.scale) }, uOrigin: { value: new THREE.Vector3(...head.origin) },
    uRange: { value: new THREE.Vector2(head.day, head.night) }, uRect: { value: new THREE.Vector4(w, s, 1 / (e - w), 1 / (n - s)) },
    uDayMap: { value: dayMap }, uNightMap: { value: nightMap }, uDayRatio: { value: new THREE.Vector3(1, 1, 1) }, uShadeRatio: { value: new THREE.Vector3(1, 1, 1) }, uFoliage: { value: foliage }, uLake: { value: lakeMap },
    uTable: { value: lookup }, uMirror: { value: cube.texture }, uClip: { value: -1e4 }, uMirrorOn: { value: 0 },
    uHaze: { value: new THREE.Color() }, uReflection: { value: mirror.texture }, uReflectMatrix: { value: new THREE.Matrix4() },
  };
  const names = head.palette.map(([name]) => name);
  const make = (kind, extra = {}) => makeMaterial(kind, names, { ...env.uniforms, ...own, ...extra });

  const group = new THREE.Group(), town = new THREE.Group(), ground = new THREE.Group(), small = new THREE.Group();
  group.add(town, ground, small);
  const still = (mesh) => { mesh.matrixAutoUpdate = false; return mesh; };

  // ---- buildings: a group is a tower, a low block or a square of ground, and has a distant and a detailed copy ----
  const wall = make('wall'), painted = make('painted'), blocks = new Map();
  const fadeIn = { uFade: { value: new THREE.Vector3(0, 1, 0) } }, fadeOut = { uFade: { value: new THREE.Vector3(0, 0, 0) } };
  const [wallIn, wallOut, paintedOut] = [make('wallFade', fadeIn), make('wallFade', fadeOut), make('paintedFade', fadeOut)];
  const box = (r) => new THREE.Box3(new THREE.Vector3(r[6] + EAST, r[8] + GROUND, -(r[10] + NORTH)), new THREE.Vector3(r[9] + EAST, r[11] + GROUND, -(r[7] + NORTH)));
  const lit = (d) => ({ aPos: new THREE.BufferAttribute(d.pos, 4), aNormal: new THREE.BufferAttribute(d.nor, 4, true), aDay: new THREE.BufferAttribute(d.day, 4, true), aNight: new THREE.BufferAttribute(d.night, 4, true) });
  const part = (attrs, index, start, count, material, bounds) => {
    const g = new THREE.BufferGeometry();
    for (const k in attrs) g.setAttribute(k, attrs[k]);
    g.setIndex(index);
    g.setDrawRange(start * 6, count * 6);
    g.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
    const mesh = still(new THREE.Mesh(g, material));
    town.add(mesh);
    return mesh;
  };
  const farAttrs = lit(sets.c), farIndex = new THREE.BufferAttribute(townIndex, 1);
  for (const r of head.cells) {
    const [id, start, count, walls, big] = r, b = box(r);
    blocks.set(id, {
      box: b, start, count, walls, big, near: null, close: false,
      far: [walls ? part(farAttrs, farIndex, start, walls, painted, b) : null, count > walls ? part(farAttrs, farIndex, start + walls, count - walls, wall, b) : null],
    });
  }
  // Seen from afar nothing is left out block by block, so all small faces go in one draw.
  let rest = null;
  {
    const list = [];
    for (const [, start, , walls, big] of head.cells) for (let i = (start + walls) * 6; i < (start + big) * 6; i++) list.push(townIndex[i]);
    const g = new THREE.BufferGeometry();
    for (const k in farAttrs) g.setAttribute(k, farAttrs[k]);
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(list), 1));
    rest = still(new THREE.Mesh(g, wall));
    rest.frustumCulled = false; rest.visible = false; rest.renderOrder = -110;
    town.add(rest);
  }
  // The detailed copies are 80 MB on the graphics card. They go there a piece per frame, then every block is drawn once
  // with a single face that leaves no mark, which is when the driver really takes it, and only then may they be seen.
  // Mostly nothing is close enough to change at that moment. If something is, on the tour it keeps its light copy until the
  // camera has passed; for a visitor who is there to look, the blocks in view fade over. The shaders for that take two
  // seconds of work, so they are built only then.
  let arriving = null, share = 1, fading = 'unbuilt';
  const unseen = Object.assign(makeMaterial('wall', names, wall.uniforms), { colorWrite: false, depthWrite: false });
  const addDetail = ({ head: h, sets: { m }, index }, shaders) => new Promise((done) => {
    const gl = renderer.getContext(), jobs = [], fresh = [], attrs = {};
    for (const [name, array, type, normalized] of [['aPos', m.pos, gl.UNSIGNED_SHORT, false], ['aNormal', m.nor, gl.BYTE, true], ['aDay', m.day, gl.UNSIGNED_BYTE, true], ['aNight', m.night, gl.UNSIGNED_BYTE, true]]) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, array.byteLength, gl.STATIC_DRAW);
      jobs.push({ buffer, bytes: new Uint8Array(array.buffer, array.byteOffset, array.byteLength), at: 0 });
      attrs[name] = new THREE.GLBufferAttribute(buffer, type, 4, array.BYTES_PER_ELEMENT, m.n * 4, normalized);
    }
    for (const r of h.cells) {
      const [id, start, count, big, most, fine] = r, b = box(r);
      const mesh = part(attrs, new THREE.BufferAttribute(index.slice(start * 6, (start + count) * 6), 1), 0, count, wall, b);
      mesh.visible = false;
      fresh.push(() => {
        const c = blocks.get(id) || { box: b, far: [null, null], close: false };
        blocks.set(id, c);
        c.box.union(b);
        c.near = mesh;
        c.ranks = { big, most, fine, count };
      });
      jobs.push({ mesh });
    }
    arriving = { jobs, fresh, next: 0, warm: [], done, shaders };
  });
  /** One frame's work on the detailed copies. */
  const receive = (dt, room, from, touring) => {
    for (const mesh of arriving.warm) { mesh.visible = false; mesh.frustumCulled = true; mesh.material = wall; }
    arriving.warm.length = 0;
    const gl = renderer.getContext(), { jobs } = arriving;
    while (room > 0 && arriving.next < jobs.length && jobs[arriving.next].buffer) {
      const j = jobs[arriving.next], n = Math.min(room, j.bytes.length - j.at);
      gl.bindBuffer(gl.ARRAY_BUFFER, j.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, j.at, j.bytes, j.at, n);
      room -= n;
      if ((j.at += n) < j.bytes.length) return;
      j.bytes = null;
      if (jobs[++arriving.next].mesh) return;
    }
    if (arriving.next < jobs.length) {
      if (!group.visible) return arriving.done(); // the camera is across the city, nothing would really be drawn: go on when it is back
      for (const { mesh } of jobs.slice(arriving.next, arriving.next + WARM)) {
        mesh.geometry.setDrawRange(0, 6);
        mesh.frustumCulled = false;
        mesh.material = unseen;
        mesh.visible = true;
        arriving.warm.push(mesh);
      }
      arriving.next += WARM;
      return;
    }
    if (arriving.fresh) {
      const close = detailed && !touring && [...blocks.values()].some((c) => c.box.distanceToPoint(from) < NEAR);
      if (close && fading !== 'ready') {
        if (fading === 'unbuilt') { fading = 'building'; arriving.shaders().then(() => { fading = 'ready'; }); }
        return;
      }
      for (const add of arriving.fresh) add();
      arriving.fresh = null;
      for (const c of blocks.values()) c.later = touring && c.box.distanceToPoint(from) < NEAR_KEEP;
      share = close ? 0 : 1;
      return;
    }
    share = Math.min(1, share + dt / ARRIVE);
    if (share === 1) { arriving.done(); arriving = null; }
  };

  // ---- ground, roofs and water, lit by the top-down maps ----
  const f = sets.f, water = head.palette.findIndex(([k]) => k === 'g_water');
  const fPos = new THREE.BufferAttribute(f.pos, 4), fNor = new THREE.BufferAttribute(f.nor, 4, true), pick = [[], []];
  for (let i = 0; i < f.n; i++) {
    const list = pick[(f.pos[i * 16 + 3] & 255) === water ? 1 : 0], o = i * 4;
    list.push(o + 1, o + 2, o);
    if (f.pos[o * 4 + 8] !== f.pos[o * 4 + 12] || f.pos[o * 4 + 9] !== f.pos[o * 4 + 13]) list.push(o + 2, o + 3, o);
  }
  const [floor, lake] = [make('floor'), make('lake')].map((material, i) => {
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
  const q = sets.i, { T, day: tD, night: tN } = places;
  const [thing, plant] = ['thing', 'plant'].map((kind) => make(kind, { uScale: { value: new THREE.Vector3(0.001, 0.001, 0.001) }, uOrigin: { value: new THREE.Vector3(-20, -20, -20) } }));
  const things = [], whole = [], middle = new THREE.Vector3(EAST + 60, 0, -(NORTH - 200)), ONLY_HIGH = /^(man|robe|abaya|child|bollard|bench|lantern|streetlamp)$/; // under a pixel or two at the heights Low is seen from
  let first = 0;
  const shape = (name) => {
    const p = head.parts.find((k) => k[0] === name);
    if (!p) return null;
    const [, start, quads] = p, g = new THREE.BufferGeometry();
    g.setAttribute('aPos', new THREE.BufferAttribute(q.pos.slice(start * 16, (start + quads) * 16), 4));
    g.setAttribute('aNormal', new THREE.BufferAttribute(q.nor.slice(start * 16, (start + quads) * 16), 4, true));
    g.setIndex(quadIndex(quads));
    return g;
  };
  for (const [name, , , copies] of head.parts) {
    if (!copies) continue;
    const from = first;
    first += copies;
    if (!high && ONLY_HIGH.test(name)) continue;
    const light = shape(`${name}Far`), shapes = high ? [shape(name), light].filter(Boolean) : [light || shape(name)]; // plants and cars have a lighter copy for the distance
    if (!SMALL_FAR[name]) { // and all palms and trees of a kind are one draw
      const h = new THREE.InstancedBufferGeometry(), g = light || shapes[0], a = new Float32Array(copies * 4), b = new Float32Array(copies * 2);
      for (let i = 0; i < copies; i++) { const o = (from + i) * 6; a.set(T.subarray(o, o + 4), i * 4); b.set(T.subarray(o + 4, o + 6), i * 2); }
      for (const key in g.attributes) h.setAttribute(key, g.attributes[key]);
      h.setAttribute('iPlace', new THREE.InstancedBufferAttribute(a, 4)); h.setAttribute('iMore', new THREE.InstancedBufferAttribute(b, 2));
      h.setAttribute('iDay', new THREE.InstancedBufferAttribute(tD.slice(from * 4, (from + copies) * 4), 4, true)); h.setAttribute('iNight', new THREE.InstancedBufferAttribute(tN.slice(from * 4, (from + copies) * 4), 4, true));
      h.setIndex(g.index); h.instanceCount = copies;
      const mesh = still(new THREE.Mesh(h, /^(palm|tree)/.test(name) ? plant : thing));
      mesh.frustumCulled = false; mesh.visible = false; small.add(mesh); whole.push(mesh);
    }
    const SIDE = 120, squares = new Map(); // copies are grouped by squares so that those out of sight or too far away are not drawn
    for (let i = from; i < from + copies; i++) {
      const key = `${Math.floor(T[i * 6] / SIDE)}_${Math.floor(T[i * 6 + 1] / SIDE)}`;
      if (!squares.has(key)) squares.set(key, []);
      squares.get(key).push(i);
    }
    for (const list of squares.values()) {
      const k = list.length, a = new Float32Array(k * 4), b = new Float32Array(k * 2), d = new Uint8Array(k * 4), nn = new Uint8Array(k * 4), bounds = new THREE.Box3();
      list.forEach((i, j) => {
        a.set(T.subarray(i * 6, i * 6 + 4), j * 4); b.set(T.subarray(i * 6 + 4, i * 6 + 6), j * 2);
        d.set(tD.subarray(i * 4, i * 4 + 4), j * 4); nn.set(tN.subarray(i * 4, i * 4 + 4), j * 4);
        bounds.expandByPoint(new THREE.Vector3(T[i * 6] + EAST, 5, -(T[i * 6 + 1] + NORTH)));
      });
      bounds.expandByScalar(8);
      const own4 = { iPlace: new THREE.InstancedBufferAttribute(a, 4), iMore: new THREE.InstancedBufferAttribute(b, 2), iDay: new THREE.InstancedBufferAttribute(d, 4, true), iNight: new THREE.InstancedBufferAttribute(nn, 4, true) };
      const meshes = shapes.map((g) => {
        const h = new THREE.InstancedBufferGeometry();
        for (const key in g.attributes) h.setAttribute(key, g.attributes[key]);
        for (const key in own4) h.setAttribute(key, own4[key]);
        h.setIndex(g.index);
        h.instanceCount = k;
        h.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
        const mesh = still(new THREE.Mesh(h, /^(palm|tree)/.test(name) ? plant : thing));
        small.add(mesh);
        return mesh;
      });
      things.push({ car: name.startsWith('car'), meshes, bounds, far: SMALL_FAR[name] || Infinity });
    }
  }

  const fountain = createFountain(env, head.jets.map(([x, y]) => [x + EAST, y + NORTH]), WATER);
  group.add(fountain.object);

  // ---- what the old city leaves behind: only a shadow ----
  const casters = new THREE.Group(), casterMaterial = new THREE.MeshBasicMaterial();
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

  const sunRef = new THREE.Vector3(1.55, 1.40, 1.13).multiplyScalar(0.545).add(new THREE.Vector3(0.15, 0.19, 0.28)), skyRef = new THREE.Vector3(0.15, 0.19, 0.28);
  const cubeCamera = new THREE.CubeCamera(20, 20000, cube);
  cubeCamera.position.set(EAST + 60, 90, -(NORTH - 200));
  const lens = new THREE.PerspectiveCamera(), look = new THREE.Vector3(), at3 = new THREE.Vector3(), centre = new THREE.Vector3(EAST + 60, 0, -(NORTH - 200));
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  let drawnFor = -9, face = 6, frameNo = 0, mirrorFor = '', detailed = high, film = false, detail = null, shift = 0;
  /** Which copy of each block to draw, and how much of it; nearest first, so that what it hides costs nothing. */
  const lod = (from, reflection, near) => {
    const afar = !film && from.distanceTo(middle) > AFAR, turning = near && share < 1; // blocks close by are changing copy
    rest.visible = afar;
    for (const c of blocks.values()) {
      const d = c.box.distanceToPoint(from), order = -200 + Math.min(d, 4000) * 0.02;
      if (near && c.later && (film || d > NEAR_KEEP)) c.later = false;
      if (near) c.close = detailed && !!c.near && !c.later && (film || d < (c.close ? NEAR_KEEP : NEAR));
      const close = near && c.close && !afar;
      if (c.near) {
        c.near.visible = close;
        c.near.renderOrder = order;
        c.near.material = turning ? wallIn : wall;
        if (close) { const k = c.ranks; c.near.geometry.setDrawRange(0, (film ? k.count : d > DETAIL_FAR[1] ? k.most : d > DETAIL_FAR[0] ? k.fine : k.count) * 6); }
      }
      c.far.forEach((mesh, i) => {
        if (!mesh) return;
        mesh.visible = (!close || turning) && !(afar && i);
        mesh.material = turning && close ? (i ? wallOut : paintedOut) : i ? wall : painted;
        mesh.renderOrder = order + i * 0.01;
        if (i) mesh.geometry.setDrawRange((c.start + c.walls) * 6, ((reflection || !high || d > 620 ? c.big : c.count) - c.walls) * 6);
      });
    }
    if (near) for (const w of whole) w.visible = afar;
    if (near) for (const t of things) {
      if (afar) { for (const mesh of t.meshes) mesh.visible = false; continue; }
      const d = t.bounds.distanceToPoint(from), far = t.meshes.length > 1 && d > (t.car ? CAR_FAR : PLANT_FAR) && !film ? 1 : 0;
      t.meshes.forEach((mesh, i) => { mesh.visible = i === far && (film || d < t.far); });
    }
  };
  const hidden = (list, run) => { const seen = list.map((o) => { const v = o.visible; o.visible = false; return [o, v]; }); run(); seen.forEach(([o, v]) => { o.visible = v; }); };

  return {
    object: group, casters, head, blocks,
    /** The detailed copies on or off. */
    setLevel(next) { detailed = next === 'high'; },
    /** Get the detailed copies, the first time they are asked for. Resolves when they are in place, or when they
     *  cannot be had. `shaders` builds the ones for the change; `calm` resolves when there is time to unpack them. */
    fetchDetail(shaders, calm) {
      detail ||= downloads.get(DETAIL_FILE).then(async (file) => { await calm(); return file; }).then((file) => unpacked('detail', file)).then((data) => addDetail(data, shaders))
        .catch((err) => { console.error('[downtown]', err); detail = null; });
      return detail;
    },
    /** The detailed copies are on their way to the graphics card: frames take longer than this device needs. */
    get arriving() { return !!arriving; },
    /** The city around has changed: redraw what is reflected. */
    refresh() { drawnFor = -9; face = 6; mirrorFor = ''; },
    /** For rendering a film frame by frame: every detail at every distance, both reflections redrawn for every frame. */
    setFilm(on) { film = on; },
    /** Take the place of the old Burj Khalifa, which keeps casting its shadow, and bring the red warning lights along. */
    replace(burj, beacons) {
      if (burj) casters.add(burj);
      beacons.filter((x, y, z) => y > 800 || !replaced(x, z));
      const tops = [];
      for (const [id, start, count, , , , , , , , , z1] of head.cells) {
        if (id === 0 || id >= 998 || z1 < 150) continue;
        let best = start * 4;
        for (let i = best; i < (start + count) * 4; i++) if (sets.c.pos[i * 4 + 2] > sets.c.pos[best * 4 + 2]) best = i;
        const at = [0, 1, 2].map((k) => sets.c.pos[best * 4 + k] * head.scale[k] + head.origin[k]);
        tops.push(at[0] + EAST, at[2] + GROUND + 1, -(at[1] + NORTH));
      }
      beacons.add(tops, [255, 14, 6, 255]);
    },
    /** The warning lights of a tile without those of the towers this model stands for: they are on the new ones. */
    keepBeacons(xyz) {
      const out = [];
      for (let i = 0; i + 2 < xyz.length; i += 3) if (!replaced(xyz[i], xyz[i + 2])) out.push(xyz[i], xyz[i + 1], xyz[i + 2]);
      return out;
    },
    /** Take the old buildings out of a new tile where this model stands, keeping them for the live shadow pass. */
    carve(mesh) {
      const kept = [];
      const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], box = new THREE.Box3(new THREE.Vector3(HOLE[0] - 700, -1e4, HOLE[1] - 700), new THREE.Vector3(HOLE[2] + 700, 1e4, HOLE[3] + 700));
      const { index, attributes: { position: p }, boundingSphere } = mesh.geometry, ix = index.array;
      if (!box.intersectsSphere(boundingSphere.clone().applyMatrix4(mesh.matrix))) return;
      for (let i = 0; i < ix.length; i += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, ix[i + k]).applyMatrix4(mesh.matrix);
        if (!replaced((v[0].x + v[1].x + v[2].x) / 3, (v[0].z + v[1].z + v[2].z) / 3)) continue;
        // The mall's old roof and its boxes are not where the new ones are: on that side what is low stays under the new roof.
        const cap = Math.min(v[0].x, v[1].x, v[2].x) > HOLE[2] - 70 && Math.max(v[0].y, v[1].y, v[2].y) < 32 ? 19 : 1e4;
        for (const c of v) kept.push(c.x, Math.min(c.y, cap), c.z);
        ix[i + 1] = ix[i + 2] = ix[i];
      }
      index.needsUpdate = true;
      if (!kept.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
      casters.add(new THREE.Mesh(g, casterMaterial));
    },
    /** Before the frame is drawn: the light of the hour, blocks by distance, and the two reflections. */
    update(scene, camera, buildings, hide, busy = false, dt = 0, moving = true, touring = false) {
      if (arriving) receive(dt, moving ? FEED : FEED * 4, camera.position, touring);
      fadeIn.uFade.value.x = fadeOut.uFade.value.x = share;
      fadeIn.uFade.value.z = fadeOut.uFade.value.z = (shift = (shift + 1) % 64) * 5.588238;
      const u = env.uniforms, dayShare = 1 - env.night, up = Math.max(u.uLightDir.value.y, 0.12);
      own.uDayRatio.value.set(u.uLightColor.value.r * up + u.uAmbSky.value.r, u.uLightColor.value.g * up + u.uAmbSky.value.g, u.uLightColor.value.b * up + u.uAmbSky.value.b).divide(sunRef).multiplyScalar(dayShare);
      own.uShadeRatio.value.set(u.uAmbSky.value.r, u.uAmbSky.value.g, u.uAmbSky.value.b).divide(skyRef).lerp(own.uDayRatio.value, 0.2).multiplyScalar(dayShare); // a fifth is sunlight off other walls
      // The sky just above the horizon in the direction of view, as fogColor() in the shared shader code has it.
      const h = own.uHaze.value.copy(u.uSkyZenith.value).lerp(u.uSkyHorizon.value, 0.9), glow = camera.getWorldDirection(look).dot(u.uSunDir.value);
      h.r += u.uSkyGlow.value.r * 0.5 * Math.max(glow, 0) ** 5; h.g += u.uSkyGlow.value.g * 0.5 * Math.max(glow, 0) ** 5; h.b += u.uSkyGlow.value.b * 0.5 * Math.max(glow, 0) ** 5;
      const from = camera.position.distanceTo(centre), target = renderer.getRenderTarget(), auto = renderer.autoClear;
      group.visible = from < 14000;
      small.visible = from < 2600;
      if (!group.visible) return;
      fountain.update(camera);
      renderer.autoClear = true;
      if (from < 3500) {
        if (Math.abs(env.t - drawnFor) > (film ? 0.0005 : 0.03)) { face = drawnFor < 0 || film ? -1 : 0; drawnFor = env.t; }
        if (face < 6) {
          busy = true;
          hidden([...hide, lake, small, fountain.object], () => {
            own.uMirror.value = dummy.texture;
            lod(cubeCamera.position, true, false);
            buildings.update(cubeCamera, 600, 0);
            hide.forEach((o) => { o.visible = false; }); // that update turns the warning lights on again
            if (cubeCamera.coordinateSystem !== renderer.coordinateSystem) { cubeCamera.coordinateSystem = renderer.coordinateSystem; cubeCamera.updateCoordinateSystem(); }
            cubeCamera.updateMatrixWorld();
            const a = face < 0 ? 0 : face, b = face < 0 ? 6 : face + 1; // all six at the start, then one a frame
            for (let i = a; i < b; i++) {
              cube.texture.generateMipmaps = i === 5;
              renderer.setRenderTarget(cube, i);
              renderer.render(scene, cubeCamera.children[i]);
            }
            face = b;
            mirrorFor = '';
            own.uMirror.value = cube.texture;
          });
        }
      }
      // The lake's mirror: the view from below the water line, from the distant copy. Never in a frame that also
      // redraws the cube, and not every frame: waves hide the lag.
      own.uMirrorOn.value = from < 2200 && camera.position.y > WATER + 0.3 ? 1 : 0;
      const pose = `${camera.position.x.toFixed(2)},${camera.position.y.toFixed(2)},${camera.position.z.toFixed(2)},${camera.quaternion.x.toFixed(5)},${camera.quaternion.y.toFixed(5)},${camera.quaternion.z.toFixed(5)},${env.t.toFixed(3)},${window.innerWidth}`;
      if (own.uMirrorOn.value && (!busy || film) && pose !== mirrorFor && (film || frameNo++ % (from > 700 ? 7 : high ? 2 : 4) === 0)) { // and not at all while nothing moves
        mirrorFor = pose;
        const share = film ? 1 : (high ? REFLECT : 0.5) * (from > 700 ? 0.7 : 1), mw = Math.round(window.innerWidth * share), mh = Math.round(window.innerHeight * share);
        if (mirror.width !== mw || mirror.height !== mh) mirror.setSize(mw, mh);
        lens.copy(camera, false);
        camera.getWorldDirection(look);
        lens.position.set(camera.position.x, 2 * WATER - camera.position.y, camera.position.z);
        lens.up.set(0, 1, 0);
        lens.lookAt(at3.copy(lens.position).add(look.set(look.x, -look.y, look.z)));
        lens.updateMatrixWorld();
        own.uReflectMatrix.value.multiplyMatrices(bias, lens.projectionMatrix).multiply(lens.matrixWorldInverse);
        hidden([...hide, ground, small, ...(camera.position.y > 150 ? [buildings.object] : [])], () => {
          own.uClip.value = WATER;
          lod(camera.position, true, false);
          buildings.update(camera, 0, 0);
          renderer.setRenderTarget(mirror);
          renderer.render(scene, lens);
          own.uClip.value = -1e4;
        });
      }
      renderer.setRenderTarget(target);
      renderer.autoClear = auto;
      lod(camera.position, false, true);
    },
  };
}
