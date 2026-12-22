// The one building shader, shared by every tile.
// Attributes: aNormal (xyz + kind/127), aUv (x: whole window bays along the wall, y: metres above ground,
// z: top of this volume in metres), aColor (sRGB palette colour + seed/255).
//
// Walls are the facade modules modelled in Blender (blender/facades.py), four bays by four floors each:
//   colour   the wall and, behind the glass, the room with its curtains and furniture
//   data     glass mask, occlusion, depth in metres from the wall plane
//   night    the light those rooms give off with their lamps on
// Near the camera the depth map is marched, so balconies stand out, windows sit back and rooms shift as you pass,
// and marched again toward the sun, so slabs and fins throw real shadows. With distance the mips take over and a
// facade settles into its own average. Which rooms are lit is decided here, per room and per building.
import { COMMON, OUTPUT } from './common.glsl.js';
import { FACADE_NIGHT_MAX } from '../world/facades.js';

export const buildingVertex = /* glsl */ `
attribute vec4 aNormal;
attribute vec3 aUv;
attribute vec4 aColor;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vUv;
varying vec3 vColor;
varying float vSeed;
varying float vKind;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormal = aNormal.xyz;
  vUv = aUv;
  vColor = aColor.rgb * aColor.rgb; // cheap sRGB decode
  vSeed = floor(aColor.a * 255.0 + 0.5);
  vKind = floor(aNormal.w * 127.0 + 0.5);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const buildingFragment = /* glsl */ `
${COMMON}
uniform mediump sampler2DArray uFacadeColor;
uniform mediump sampler2DArray uFacadeData;
uniform mediump sampler2DArray uFacadeNight;
uniform highp sampler2D uTopMap; // height of the city, 11.7 m per texel
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vUv;
varying vec3 vColor;
varying float vSeed;
varying float vKind;

const float DEPTH_SPAN = 4.0;   // metres covered by the depth map
const float WALL_DEPTH = 0.425; // the wall plane in it
// Frontmost depth of each module: the marched ray starts here, so flat curtain walls waste no steps on empty air.
const float FRONT[17] = float[17](0.39, 0.27, 0.22, 0.38, 0.38, 0.04, 0.04, 0.38, 0.33, 0.33, 0.33, 0.38, 0.33, 0.37, 0.40, 0.38, 0.11);

float kindIs(float k) {
  return 1.0 - step(0.5, abs(vKind - k));
}

// The neighbours, as glass at p sees them along r: walks the reflected ray over the city's height map.
// Returns their colour and, in w, whether the ray met one.
vec4 neighbours(vec3 p, vec3 r) {
  float flat2 = max(length(r.xz), 1e-3);
  vec2 dir = r.xz / flat2;
  float climb = r.y / flat2, reach = 26.0;
  for (int i = 0; i < 9; i++) {
    vec3 q = vec3(p.x + dir.x * reach, p.y + climb * reach, p.z + dir.y * reach);
    if (q.y > 420.0 || q.y < 0.0) break; // over the roofs, or into the street
    float h = texture2D(uTopMap, cityUv(q)).r;
    if (h > q.y && h > 2.0) {
      vec2 block = floor(q.xz / 40.0);
      float tone = hash21(block);
      vec3 wall = mix(vec3(0.12, 0.15, 0.18), vec3(0.46, 0.42, 0.36), tone) * (0.75 + 0.25 * step(0.4, fract(q.y / 3.6)));
      vec3 c = wall * (hemi(vec3(0.0, 0.1, 1.0)) + uLightColor * 0.38);
      c += mix(vec3(1.0, 0.66, 0.36), vec3(1.0, 0.92, 0.80), tone) * (uNight * 0.16 * step(0.5, hash21(vec2(floor(q.y / 3.6), tone * 91.0))));
      return vec4(c, 1.0 - smoothstep(300.0, 700.0, reach));
    }
    reach *= 1.5;
  }
  return vec4(0.0);
}

/** Facade module for this building: glass towers 0-4, flats 5-9, low blocks 8-11, villas 12, civic 13, sheds 14. */
float moduleFor(float top) {
  float h = hash11(vSeed * 2.77 + 9.0);
  if (vKind < 0.5) return top > 40.0 ? (h < 0.22 ? 5.0 : h < 0.44 ? 6.0 : h < 0.58 ? 7.0 : h < 0.80 ? 9.0 : 11.0) : 8.0 + floor(h * 3.99);
  if (vKind < 1.5) return floor(h * 4.99);
  if (vKind < 2.5) return top > 25.0 ? (h < 0.34 ? 5.0 : h < 0.62 ? 6.0 : h < 0.80 ? 7.0 : 8.0) : (h < 0.5 ? 10.0 : 8.0);
  if (vKind < 3.5) return 12.0;
  if (vKind < 4.5) return 14.0;
  if (vKind < 5.5) return h < 0.5 ? 9.0 : 2.0;
  if (vKind < 6.5) return h < 0.6 ? 13.0 : 11.0;
  return 14.0;
}

// Lit rooms on one floor come in runs of bays: a flat is one to three bays, an office floor plate three to ten.
// Returns the brightness of the run that bay cx of floor cy belongs to (0 when it is dark) and the run's lamp
// tone in [0, 1]. Most runs are dim and a few are bright, as in any photograph of a city at night. Where a run
// is narrower than a pixel (fwx bays) the floor's mean comes back instead.
float litRun(float cx, float cy, float glass, float chance, float fwx, out float tone) {
  float runLen = mix(1.0 + floor(hash11(cy * 7.1 + vSeed * 3.3) * 3.0), 1.0 + floor(hash11(cy * 5.3 + vSeed * 1.7) * 5.0), glass);
  float run = floor((cx + floor(hash11(cy * 3.7 + vSeed) * runLen)) / runLen);
  float hr = hash21(vec2(run, cy) + vSeed * 7.13);
  float ht = hash21(vec2(run, cy) * 1.9 + vSeed * 2.3);
  float inUse = mix(1.0, 0.55 + step(hash11(cy * 9.1 + vSeed * 2.9), 0.4) * 0.9, glass); // some office floors are busy, most are nearly empty
  float p = min(chance * inUse, 1.0);
  float sharp = 1.0 - smoothstep(0.35, 1.0, fwx / runLen);
  tone = mix(0.5, ht, sharp);
  float hb = fract(ht * 17.3);
  float bay = 0.35 + 0.95 * hash21(vec2(cx, cy) * 3.1 + vSeed * 5.7);          // rooms of one flat are never equally bright
  return mix(p * 0.49, step(hr, p) * (0.20 + 1.60 * hb * hb * hb) * mix(0.82, bay, 1.0 - smoothstep(0.35, 1.0, fwx)), sharp);
}

void main() {
  vec3 n = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  // Clamped: under MSAA a varying can be extrapolated far outside its range on an edge-on triangle.
  float y = max(vUv.y, 0.0);
  float top = max(vUv.z, y);
  float villa = kindIs(3.0);
  vec3 col;

  if (abs(n.y) > 0.5) {
    // ---- roofs and undersides ----
    vec4 info = cityInfo(vWorldPos);
    float lit = sunLight(vWorldPos, n);
    vec3 albedo = vColor;
    vec2 rw = fwidth(vWorldPos.xz);
    float near = 1.0 - smoothstep(0.3, 0.9, max(rw.x, rw.y) / 2.8);
    // Tiled villa roofs: ridges. Flat roofs: membrane laid in sheets, stained where water stands and dust settles.
    albedo *= mix(1.0, 0.88 + 0.12 * sin(dot(vWorldPos.xz, vec2(0.8, 0.6)) * 2.4), villa * near);
    float stain = vnoise(vWorldPos.xz * 0.11 + vSeed) * 0.6 + vnoise(vWorldPos.xz * 0.45 + vSeed) * 0.4;
    albedo *= (0.80 + 0.36 * stain) * mix(groundTex(vWorldPos.xz, 4.0, 6.0), vec3(1.0), villa);
    col = shade(albedo, n, lit, cityAO(vWorldPos, info));
    col += albedo * lampLight(vWorldPos, y + 30.0) * 0.5; // a roof sees the lamps only by way of the air and the walls around it
  } else {
    // ---- walls ----
    float glass = kindIs(1.0);
    float bare = max(kindIs(4.0), kindIs(7.0)); // sheds, roof plant and canopies: cladding, no rooms
    float seedA = hash11(vSeed * 1.31 + 3.0);
    float tower = step(70.0, top);

    // Zones up the wall: shopfront, typical floors, a louvred plant floor, parapet.
    float floorH = mix(3.3, 3.9, glass);
    float parapet = step(top - 1.1, y) * (1.0 - bare) * (1.0 - glass);
    float plant = tower * step(top - 1.1 - floorH * 1.6, y) * (1.0 - parapet) * (1.0 - glass);
    float ground = (1.0 - step(4.4, y)) * (1.0 - villa) * (1.0 - bare) * step(5.0, top);
    float typical = (1.0 - ground) * (1.0 - parapet) * (1.0 - plant);
    float layer = ground > 0.5 ? 16.0 : plant > 0.5 ? 15.0 : moduleFor(top);

    // Position in the module: x in bays, y in floors, both shifted by whole cells so neighbours differ.
    float fh = ground > 0.5 ? 4.4 : floorH;
    vec2 g = vec2(vUv.x + floor(seedA * 4.0), ground > 0.5 ? y / 4.4 + floor(hash11(vSeed * 5.1) * 4.0) : (y - 4.4 * (1.0 - villa)) / floorH + 16.0);
    vec2 base = vec2(vUv.x, y / floorH);                     // continuous across the zones: derivatives come from this
    vec2 fw = max(fwidth(base), vec2(1e-4));
    vec2 dx = dFdx(base) * 0.25, dy = dFdy(base) * 0.25;
    vec2 uv = g * 0.25;
    vec2 metres = vec2(3.1, fh) * 4.0;
    float relief = (1.0 - smoothstep(0.10, 0.24, max(fw.x, fw.y))) * (1.0 - parapet);

    vec3 along = vec3(n.z, 0.0, -n.x); // the direction aUv.x grows in
    vec3 Vt = vec3(dot(V, along), V.y, max(dot(V, n), 0.14));
    float front = FRONT[int(layer)];
    float depth = WALL_DEPTH, selfShadow = 1.0;
    vec3 bump = n;
    if (relief > 0.001) {
      // March the view ray into the depth map, from the module's frontmost plane back to the deepest glass.
      const int STEPS = 12;
      float span = mix(0.30, 0.52, step(front, 0.1)) ;
      if (layer > 6.5 && layer < 7.5) span = 0.46;
      float stepD = span / float(STEPS);
      vec2 slide = -Vt.xy / Vt.z * (DEPTH_SPAN * stepD) / metres * relief;
      float ray = front, prev = 0.0, here = 0.0;
      vec2 q = uv;
      for (int i = 0; i < STEPS; i++) {
        here = textureGrad(uFacadeData, vec3(q, layer), dx, dy).b;
        if (here <= ray) break;
        prev = here - ray;
        q += slide;
        ray += stepD;
      }
      float back = clamp((ray - here) / max(ray - here + prev, 1e-4), 0.0, 1.0);
      uv = q - slide * back * step(1e-5, ray - front);
      depth = ray - stepD * back;
      // Which way the surface leans there: tops of slabs face up, sides of piers face along the wall.
      vec2 e = vec2(0.09) / metres;
      float d0 = textureGrad(uFacadeData, vec3(uv, layer), dx, dy).b;
      vec2 lean = vec2(textureGrad(uFacadeData, vec3(uv + vec2(e.x, 0.0), layer), dx, dy).b, textureGrad(uFacadeData, vec3(uv + vec2(0.0, e.y), layer), dx, dy).b) - d0;
      bump = normalize(n + (along * clamp(lean.x * 9.0, -1.2, 1.2) + vec3(0.0, clamp(lean.y * 9.0, -1.2, 1.2), 0.0)) * relief);
      // And toward the sun: anything standing further out on the way is in the light.
      vec3 Lt = vec3(dot(uLightDir, along), uLightDir.y, dot(uLightDir, n));
      if (Lt.z > 0.02 && uShadowOn > 0.0) {
        float reach = max(depth - front, 0.0);
        vec2 toSun = Lt.xy / max(Lt.z, 0.12) * (DEPTH_SPAN * reach) / metres;
        float blocked = 0.0;
        for (int i = 1; i <= 6; i++) {
          float k = (float(i) - 0.5) / 6.0;
          float s = textureGrad(uFacadeData, vec3(uv + toSun * k, layer), dx, dy).b;
          blocked = max(blocked, smoothstep(0.004, 0.02, depth - reach * k - s));
        }
        selfShadow = 1.0 - blocked * relief;
      }
    }
    vec3 surface = textureGrad(uFacadeColor, vec3(uv, layer), dx, dy).rgb;
    vec3 data = textureGrad(uFacadeData, vec3(uv, layer), dx, dy).rgb;
    float win = data.r * (1.0 - parapet) * (1.0 - bare);
    float crease = mix(data.g, 1.0, parapet);
    vec2 cell = floor(uv * 4.0 + 1e-4);
    vec2 f = fract(uv * 4.0);
    float h1 = hash21(cell + vSeed * 7.13);

    // Wall material: the module's own texture, in this building's colour, dirtier low down and under sills.
    vec3 wallAlbedo = mix(surface, vec3(0.70), parapet) * mix(vColor, vec3(0.42) + vColor * 0.5, glass) * 1.32;
    wallAlbedo *= 0.88 + 0.20 * vnoise(vec2(vUv.x * 0.21, y * 0.06) + vSeed);
    wallAlbedo *= mix(0.86, 1.0, smoothstep(0.0, 14.0, y));

    // Light: sample the city maps a little outside our own footprint.
    vec3 outside = vWorldPos + n * 9.0;
    float lit = sunLight(vWorldPos, n);
    vec4 info = cityInfo(outside);
    float ao = cityAO(vWorldPos, info) * mix(0.75, 1.0, smoothstep(0.0, 10.0, y));
    // Beyond the marched range the shadows inside the relief become their average: deep modules are darker.
    float deep = mix(1.0, 0.72 + 0.28 * crease, 1.0 - relief);
    vec3 wall = shade(wallAlbedo, bump, lit * selfShadow * deep, ao * crease);

    // Glass: what a coated pane really returns is a third to a half of the sky, more at a grazing angle. The rest is
    // the room behind it, dim by day. Each building has its own glass: silver, blue, green, bronze or near black.
    vec3 R = reflect(-V, n);
    R = normalize(R + (vec3(h1, fract(h1 * 7.7), fract(h1 * 31.3)) - 0.5) * mix(0.05, 0.012, glass) * relief);
    float fres = pow(1.0 - max(dot(n, V), 0.0), 5.0);
    float tinted = hash11(vSeed * 6.1 + 4.0);
    // Seen from the air a pane mirrors streets and other buildings, not open sky; half and half reads right.
    vec3 up = envColor(normalize(vec3(R.x, abs(R.y) * 0.6 + 0.05, R.z)));
    vec3 mirror = mix(up, envGround() * (0.45 + 0.35 * lit), smoothstep(0.05, -0.45, R.y) * 0.62);
    if (win > 0.02 && glass + tower > 0.5 && (uNight < 0.8 || relief > 0.0)) {
      vec4 seen = neighbours(vWorldPos, R);
      mirror = mix(mirror, seen.rgb, seen.a);
    }
    mirror *= mix(0.72, 1.0, ao) * mix(0.6, 1.0, smoothstep(0.0, 70.0, y));
    vec3 tint = mix(vec3(1.0), vColor / max(max(vColor.r, max(vColor.g, vColor.b)), 0.05), glass * 0.85);
    float reflectance = mix(0.24, mix(0.55, 0.28, tinted), glass);
    vec3 interior = surface * mix(vec3(1.0), tint, 0.8) * mix(0.17, 0.075, glass);
    vec3 glassCol = shade(interior, n, lit, ao) * (0.5 + 0.5 * crease) + mirror * mix(tint * reflectance, vec3(1.0), fres * 0.85) * mix(0.55, 1.0, crease);
    glassCol += uLightColor * (pow(max(dot(R, uLightDir), 0.0), 220.0) * lit * selfShadow * mix(1.2, 3.5, glass));
    col = mix(wall, glassCol, win);

    // Night. The light of each room comes from the Blender render: lamps, curtains, furniture, the glow on a
    // balcony ceiling. Which rooms are on is decided here, in runs: a flat spans a few bays, an office floor is in
    // use or dark as a whole. From the air the pattern must not change, only blur: where a bay or a floor is
    // smaller than a pixel its brightness is blended with its neighbours', and beyond that comes the mean.
    if (uNight > 0.001) {
      vec3 rooms = textureGrad(uFacadeNight, vec3(uv, layer), dx, dy).rgb;
      rooms = rooms * rooms * ${FACADE_NIGHT_MAX.toFixed(1)};
      float chance = clamp(uLitFraction * (0.30 + 0.75 * seedA), 0.0, 0.9);
      float hcA, hcB;
      float runA = litRun(cell.x, cell.y, glass, chance, fw.x, hcA);
      float side = f.y > 0.5 ? 1.0 : -1.0;
      float runB = litRun(cell.x, cell.y + side, glass, chance, fw.x, hcB);
      float spill = clamp((abs(f.y - 0.5) + 0.5 * fw.y - 0.5) / fw.y, 0.0, 0.5); // share of this pixel on the next floor
      float floors = 1.0 - smoothstep(0.9, 2.4, fw.y);
      float on = mix(chance * mix(1.0, 0.85, glass) * 0.49, mix(runA, runB, spill), floors);
      float hc = mix(0.5, mix(hcA, hcB, spill), floors);
      float nightAmt = pow(uNight, 0.7);
      vec3 lamp = mix(mix(vec3(1.0, 0.66, 0.36), vec3(1.0, 0.88, 0.70), hc), mix(vec3(1.0, 0.76, 0.50), vec3(0.88, 0.96, 1.0), smoothstep(0.35, 0.95, hc)), glass);
      col += rooms * lamp * (on * typical * (1.0 - bare) * nightAmt * mix(1.5, 1.05, glass));
      float open = step(0.22, hash11(floor(cell.x * 0.5) * 3.1 + vSeed)); // some shops are shut
      col += rooms * (ground * mix(0.78, open, 1.0 - smoothstep(0.5, 2.0, fw.x)) * nightAmt * 1.6);

      // The streets light the walls: strong on the first floors, wider and weaker the higher up (see lampLight()).
      vec3 street = lampLight(vWorldPos + n * (4.0 + y * 0.35), y + 0.5);
      col += mix(wallAlbedo, vec3(0.08), win) * street * (0.75 * crease);

      // Architectural lighting. About half of the tall towers have one scheme each, mostly white: a line of light at
      // the top of every tier, strips up the shaft, a crown washed from above, or floodlit podiums.
      float scheme = hash11(vSeed * 4.7 + 1.0);
      float pick = hash11(vSeed * 9.3 + 2.0);
      vec3 accentCol = mix(vec3(0.92, 0.95, 1.0), vec3(1.0, 0.72, 0.42), step(0.45, pick));
      accentCol = mix(accentCol, vec3(0.32, 0.52, 1.0), step(0.86, pick));
      float tall = step(110.0, top);
      float in1 = step(0.50, scheme) * step(scheme, 0.62), in2 = step(0.62, scheme) * step(scheme, 0.70);
      float in3 = step(0.70, scheme) * step(scheme, 0.87), in4 = step(0.87, scheme);
      float line = step(top - 0.9, y) * (1.0 - step(top - 0.4, y));
      // A slim line of light up every sixth bay. Narrower than a pixel it keeps its share of the pixel.
      float bay6 = mod(vUv.x, 6.0);
      float strip = clamp((0.08 - min(bay6, 6.0 - bay6)) / fw.x + 0.5, 0.0, min(1.0, 0.16 / fw.x)) * (1.0 - ground);
      float crown = smoothstep(top - 18.0, top - 1.0, y);
      float flood = exp(-max(y - 6.0, 0.0) / 22.0) * step(6.0, y);
      float accent = tall * (in1 * line * 3.0 + in2 * strip * 1.6) + (in3 * tall * crown * crown * 0.9 + in4 * tower * flood * 0.5) * (1.0 - 0.8 * win);
      col += accentCol * mix(vec3(1.0), wallAlbedo * 1.6, in3 + in4) * (accent * uNight);
    }
  }

  col = applyFog(col, vWorldPos);
  gl_FragColor = vec4(col, 1.0);
  ${OUTPUT}
}
`;
