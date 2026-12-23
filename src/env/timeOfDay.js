// Time of day. One parameter t in [0, 1] (noon -> night) is interpolated between keyframes
// into a single set of uniforms that every material shares by reference.
import * as THREE from 'three';
import { emptyArrayTexture } from '../world/facades.js';

const DEG = Math.PI / 180;
/** sRGB hex -> linear colour, scaled. */
const S = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
/** Linear RGB given directly (light intensities). */
const L = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);

// el/az: sun elevation and compass azimuth in degrees. fog: haze density per metre at sea level.
const KEYS = [
  { t: 0.0, el: 70, az: 205, zenith: S(0x1f57ae), horizon: S(0xb4cbdc), glow: S(0xfff0d0, 0.1), sun: L(1.45, 1.38, 1.24),
    ambSky: L(0.17, 0.22, 0.31), ambGround: L(0.20, 0.17, 0.12), water: S(0x0b4f68), fog: 3.6e-5, exposure: 1.18, night: 0, lit: 0, bloom: 0, stars: 0 },
  { t: 0.3, el: 33, az: 255, zenith: S(0x2156a8), horizon: S(0xbccbd4), glow: S(0xffe2b0, 0.25), sun: L(1.55, 1.40, 1.13),
    ambSky: L(0.15, 0.19, 0.28), ambGround: L(0.18, 0.145, 0.10), water: S(0x0b4860), fog: 4.4e-5, exposure: 1.22, night: 0, lit: 0.02, bloom: 0, stars: 0 },
  // Golden hour and sunset: a strong warm sun against a cool, dim sky fill. The contrast between the two is what
  // gives the evening its definition; with a warm fill everything turns one shade of orange.
  { t: 0.5, el: 8, az: 285, zenith: S(0x3f6a9c), horizon: S(0xf0b478), glow: S(0xff9c44, 1.0), sun: L(1.9, 1.08, 0.50),
    ambSky: L(0.08, 0.11, 0.19), ambGround: L(0.085, 0.07, 0.055), water: S(0x1d5068), fog: 4.8e-5, exposure: 1.15, night: 0.06, lit: 0.06, bloom: 0.10, stars: 0 },
  { t: 0.64, el: 2.5, az: 291, zenith: S(0x2b4a72), horizon: S(0xe09a66), glow: S(0xff7e3c, 1.0), sun: L(1.15, 0.60, 0.28),
    ambSky: L(0.060, 0.080, 0.125), ambGround: L(0.055, 0.046, 0.042), water: S(0x16384e), fog: 5.6e-5, exposure: 1.3, night: 0.45, lit: 0.34, bloom: 0.2, stars: 0 },
  { t: 0.75, el: -6, az: 296, zenith: S(0x10203e), horizon: S(0x5c5a6c), glow: S(0xff7840, 0.4), sun: L(0.3, 0.12, 0.05),
    ambSky: L(0.04, 0.055, 0.11), ambGround: L(0.04, 0.032, 0.03), water: S(0x0a1a38), fog: 6.8e-5, exposure: 1.4, night: 0.85, lit: 0.50, bloom: 0.32, stars: 0.25 },
  // Night: the haze over the city is lit from below, so the horizon is a dull amber and distance fades into it.
  { t: 1.0, el: -30, az: 310, zenith: S(0x090d18), horizon: S(0x413936), glow: S(0x000000), sun: L(0, 0, 0),
    ambSky: L(0.026, 0.030, 0.042), ambGround: L(0.020, 0.017, 0.015), water: S(0x03080f), fog: 7.5e-5, exposure: 1.8, night: 1, lit: 0.55, bloom: 0.34, stars: 1 },
];
const SCALARS = ['el', 'az', 'fog', 'exposure', 'night', 'lit', 'bloom', 'stars'];
const COLORS = ['zenith', 'horizon', 'glow', 'sun', 'ambSky', 'ambGround', 'water'];
const MOON_COLOR = L(0.035, 0.045, 0.07);
const MOON = { az: 150, el: 48 };

/** Compass azimuth + elevation -> unit vector in scene space (x east, y up, z = -north). */
function direction(azDeg, elDeg, out) {
  const az = azDeg * DEG, el = elDeg * DEG;
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

const smooth = (a, b, x) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** 1x1 float texture: what the shadow and city maps read as until src/world/cityMap.js has rendered them. */
function flatTexture(v) {
  const t = new THREE.DataTexture(new Float32Array([v, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

export function createEnv() {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: direction(MOON.az, MOON.el, new THREE.Vector3()) },
    uSunDisc: { value: new THREE.Color() },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uLightColor: { value: new THREE.Color() },
    uAmbSky: { value: new THREE.Color() },
    uAmbGround: { value: new THREE.Color() },
    uSkyZenith: { value: new THREE.Color() },
    uSkyHorizon: { value: new THREE.Color() },
    uSkyGlow: { value: new THREE.Color() },
    uWaterDeep: { value: new THREE.Color() },
    uFogDensity: { value: 0 },
    uNight: { value: 0 },
    uLitFraction: { value: 0 },
    uStars: { value: 0 },
    uShadowMap: { value: flatTexture(-1000) },
    uCityMap: { value: flatTexture(0) },
    uHeightMap: { value: flatTexture(0) },
    uShadowOn: { value: 0 },
    uSunMap: { value: null }, // set by src/world/sunShadow.js before the first frame
    uSunMatrix: { value: new THREE.Matrix4() },
    uSunTexel: { value: 1 },
    uSunOn: { value: 0 },
    uLightField: { value: flatTexture(0) },
    uFacadeColor: { value: emptyArrayTexture([128, 126, 122, 255]) }, // set by src/world/facades.js
    uFacadeData: { value: emptyArrayTexture([90, 230, 108, 255]) },
    uFacadeNight: { value: emptyArrayTexture() },
    uGround: { value: emptyArrayTexture([128, 128, 128, 255]) },
    uTopMap: { value: flatTexture(0) },
    uCloudMap: { value: flatTexture(0) },
    uHole: { value: new THREE.Vector4(1e9, 1e9, -1e9, -1e9) }, // x0, z0, x1, z1: ground cut away for src/world/downtown.js
    uPixelScale: { value: 1000 }, // pixels per metre at 1 m distance; set by the app on resize
  };
  const cur = {};
  for (const k of COLORS) cur[k] = new THREE.Color();

  const env = {
    t: -1,
    night: 0,
    exposure: 1,
    bloom: 0,
    shadow: 0,
    sunElevation: 0,
    uniforms,
    /** Advance the animation clock. */
    tick(dt) {
      uniforms.uTime.value += dt;
    },
    setTime(t) {
      t = Math.min(1, Math.max(0, t));
      if (t === env.t) return;
      env.t = t;
      let i = 0;
      while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
      const a = KEYS[i], b = KEYS[i + 1];
      const f = (t - a.t) / (b.t - a.t);
      for (const k of SCALARS) cur[k] = a[k] + (b[k] - a[k]) * f;
      for (const k of COLORS) cur[k].copy(a[k]).lerp(b[k], f);

      // Key light: the sun while it is up, a dim moon afterwards. Both are at zero where they hand over (-4 deg).
      const sunAmt = smooth(-4, 3, cur.el);
      const moonAmt = smooth(-4, -10, cur.el);
      direction(cur.az, cur.el, uniforms.uSunDir.value);
      if (cur.el > -4) {
        direction(cur.az, Math.max(cur.el, 3), uniforms.uLightDir.value);
        uniforms.uLightColor.value.copy(cur.sun).multiplyScalar(sunAmt);
      } else {
        uniforms.uLightDir.value.copy(uniforms.uMoonDir.value);
        uniforms.uLightColor.value.copy(MOON_COLOR).multiplyScalar(moonAmt);
      }
      uniforms.uSunDisc.value.copy(cur.sun).multiplyScalar(14 * smooth(-2, 4, cur.el));
      uniforms.uAmbSky.value.copy(cur.ambSky);
      uniforms.uAmbGround.value.copy(cur.ambGround);
      uniforms.uSkyZenith.value.copy(cur.zenith);
      uniforms.uSkyHorizon.value.copy(cur.horizon);
      uniforms.uSkyGlow.value.copy(cur.glow);
      uniforms.uWaterDeep.value.copy(cur.water);
      uniforms.uFogDensity.value = cur.fog;
      uniforms.uNight.value = cur.night;
      uniforms.uLitFraction.value = cur.lit;
      uniforms.uStars.value = cur.stars;
      // Shadows fade out as the sun reaches the horizon; the moon casts none.
      env.shadow = smooth(0, 3, cur.el);
      env.sunElevation = cur.el;
      env.night = cur.night;
      env.exposure = cur.exposure;
      env.bloom = cur.bloom;
    },
  };
  env.setTime(0.5);
  return env;
}
