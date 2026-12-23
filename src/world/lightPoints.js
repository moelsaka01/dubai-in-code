// A fixed-capacity cloud of additive light points (street lamps, aviation beacons). One draw call.
// A lamp is a small, very bright thing: about a metre across and far over the display's white, so bloom does the
// glow. When it covers less than a pixel it keeps its energy (area ratio) instead of its size, so distant streets
// settle into a fine glitter that thins out into haze.
import * as THREE from 'three';
import { COMMON, OUTPUT } from '../shaders/common.glsl.js';

export function createLightPoints(env, { capacity, size, power, blink = 0, maxPx = 14 }) {
  const array = new Float32Array(capacity * 3), lamp = new Uint8Array(capacity * 4);
  const attribute = new THREE.BufferAttribute(array, 3), lampAttribute = new THREE.BufferAttribute(lamp, 4, true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', attribute);
  geometry.setAttribute('aLamp', lampAttribute); // rgb: colour, a: relative power
  geometry.setDrawRange(0, 0);

  const material = new THREE.ShaderMaterial({
    uniforms: { ...env.uniforms, uPower: { value: power }, uSize: { value: size }, uBlink: { value: blink }, uMaxPx: { value: maxPx } },
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec4 aLamp;
      uniform float uPixelScale;
      uniform float uSize;
      uniform float uPower;
      uniform float uBlink;
      uniform float uMaxPx;
      uniform float uTime;
      varying vec3 vLight;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec4 mv = viewMatrix * wp;
        float d = max(-mv.z, 1.0);
        float px = uSize * uPixelScale / d;
        float s = clamp(px * 2.0, 2.0, uMaxPx);
        float phase = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float pulse = 0.03 + 0.97 * smoothstep(0.55, 0.9, sin(uTime * 2.4 + phase * 6.2832));
        vLight = aLamp.rgb * (uPower * aLamp.a * clamp((px * px) / (s * s * 0.25), 0.012, 1.0) * mix(1.0, pulse, uBlink));
        gl_PointSize = s;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON}
      varying vec3 vLight;
      varying vec3 vWorldPos;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vLight * (exp(-r * r * 4.0) * (1.0 - r * r * step(r, 1.0)) * step(r, 1.0) * uNight * fogTransmittance(vWorldPos)), 1.0);
        ${OUTPUT}
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.visible = false;
  let count = 0;

  return {
    object: points,
    geometry,
    get count() { return count; },
    /**
     * @param xyz scene coordinates, three per light
     * @param rgba bytes, four per light, or one [r, g, b, a] for all. Lights beyond the capacity are dropped.
     */
    add(xyz, rgba) {
      const h = env.uniforms.uHole.value;
      if (!blink && h.x < h.z) { // lamps where Downtown stands: it brings its own
        const keep = [], tint = [];
        for (let i = 0; i + 2 < xyz.length; i += 3) {
          if (xyz[i] > h.x && xyz[i] < h.z && xyz[i + 2] > h.y && xyz[i + 2] < h.w) continue;
          keep.push(xyz[i], xyz[i + 1], xyz[i + 2]);
          for (let k = 0; k < 4; k++) tint.push(rgba[rgba.length === 4 ? k : (i / 3) * 4 + k]);
        }
        xyz = keep; rgba = tint;
      }
      const n = Math.min(Math.floor(xyz.length / 3), capacity - count);
      for (let i = 0; i < n * 3; i++) array[count * 3 + i] = xyz[i];
      const one = rgba.length === 4;
      for (let i = 0; i < n * 4; i++) lamp[count * 4 + i] = rgba[one ? i % 4 : i];
      if (n <= 0) return;
      count += n;
      attribute.needsUpdate = lampAttribute.needsUpdate = true;
      geometry.setDrawRange(0, count);
    },
    /** Drop the lights for which test(x, y, z) is false. */
    filter(test) {
      let n = 0;
      for (let i = 0; i < count; i++) {
        if (!test(array[i * 3], array[i * 3 + 1], array[i * 3 + 2])) continue;
        array.copyWithin(n * 3, i * 3, i * 3 + 3); lamp.copyWithin(n * 4, i * 4, i * 4 + 4); n++;
      }
      count = n;
      attribute.needsUpdate = lampAttribute.needsUpdate = true;
      geometry.setDrawRange(0, count);
    },
    update() {
      points.visible = count > 0 && env.night > 0.02;
    },
  };
}
