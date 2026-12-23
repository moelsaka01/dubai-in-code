// The Dubai Fountain: a line of jets on the Burj lake, in front of the mall. One draw call of points; every jet
// is a column of droplets whose height is worked out in the vertex shader from the clock, so the whole show
// costs nothing on the CPU. The jets rise and fall in waves that travel along the arc, as the real ones do.
// Lit warm white after dark; by day it is pale spray.
import * as THREE from 'three';
import { COMMON, OUTPUT } from '../shaders/common.glsl.js';

// The arc, in (east, north) metres: measured from the water mask of the lake, kept clear of its banks.
const WEST = 7815, EAST = 8040, NORTH = 5600, BOW = 12;
const JETS = 46, DROPS = 26; // enough droplets that a jet is a column, not a string of beads
const TOP = 78; // metres; the tallest real jets reach about 150
const FAR = 5000; // not drawn beyond this distance from the camera

/** @param {number[][]} nozzles (east, north) of each jet; without them, one arc across the lake */
export function createFountain(env, nozzles = null, level = 0.6) {
  const jets = nozzles ? nozzles.length : JETS, drops = nozzles ? 64 : DROPS, n = jets * drops;
  const base = new Float32Array(n * 3), info = new Float32Array(n * 3);
  for (let j = 0; j < jets; j++) {
    const f = nozzles ? (nozzles[j][0] - WEST) / (EAST - WEST) : j / (jets - 1);
    const [east, north] = nozzles ? nozzles[j] : [WEST + (EAST - WEST) * f, NORTH + BOW * Math.sin(Math.PI * f)];
    for (let k = 0; k < drops; k++) {
      const i = j * drops + k;
      base[i * 3] = east; base[i * 3 + 1] = level; base[i * 3 + 2] = -north;
      info[i * 3] = f; info[i * 3 + 1] = Math.pow((k + 0.5) / drops, 0.8); // droplets crowd near the top, where they slow down
      info[i * 3 + 2] = ((j * 37 + k * 11) % 17) / 17;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(base, 3));
  geometry.setAttribute('aInfo', new THREE.BufferAttribute(info, 3)); // place along the arc, place up the jet, seed
  const centre = new THREE.Vector3((WEST + EAST) / 2, 0, -NORTH);
  geometry.boundingSphere = new THREE.Sphere(centre.clone(), (EAST - WEST) / 2 + TOP);

  const material = new THREE.ShaderMaterial({
    uniforms: { ...env.uniforms, uFine: { value: nozzles ? 1 : 0 }, uJet: { value: nozzles ? new THREE.Vector3(0.55, 0.9, 52) : new THREE.Vector3(5, 2.6, TOP) } },
    blending: THREE.CustomBlending, // additive, and alpha 0: "this pixel moves" (see post.js, refining)
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.ZeroFactor,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec3 aInfo;
      uniform float uTime;
      uniform float uNight;
      uniform float uPixelScale;
      uniform vec3 uJet; // droplet size at the foot and the top (m), and how high this fountain throws
      varying float vGlow;
      varying vec3 vWorldPos;
      void main() {
        float along = aInfo.x, up = aInfo.y, seed = aInfo.z;
        // Two waves travel along the arc in opposite directions and a slow swell lifts the whole line.
        float w1 = 0.5 + 0.5 * sin(uTime * 1.1 - along * 9.0);
        float w2 = 0.5 + 0.5 * sin(uTime * 0.7 + along * 5.0 + 1.7);
        float swell = 0.55 + 0.45 * sin(uTime * 0.19);
        float h = uJet.z * (0.12 + 0.88 * w1 * w1 * mix(0.5, 1.0, w2)) * swell;
        // In the ringed fountain no two nozzles throw alike.
        if (uJet.z < 60.0) h *= 0.35 + 0.65 * fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
        vec3 p = position;
        p.y += h * up;
        // Water thrown up slows and spreads: the column widens and leans a little toward the top.
        float spread = up * up * (uJet.z < 60.0 ? 0.35 + h * 0.022 : 1.5 + h * 0.035);
        p.x += sin(seed * 40.0 + uTime * 2.3) * spread;
        p.z += cos(seed * 23.0 + uTime * 1.9) * spread;
        vWorldPos = p;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float d = max(-mv.z, 1.0);
        float px = mix(uJet.x, uJet.y, up) * uPixelScale / d;
        gl_PointSize = clamp(px, 1.5, 40.0);
        vGlow = smoothstep(0.05, 0.4, uNight) * mix(1.0, 0.45, up) * min(1.0, px / 1.5) * smoothstep(0.0, 4.0, h);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON}
      varying float vGlow;
      varying vec3 vWorldPos;
      uniform float uFine;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float soft = max(1.0 - r, 0.0);
        // After dark the jets are lit from below, warm white. By day they are spray in sunlight.
        vec3 lit = mix((uLightColor + uAmbSky * 2.0) * 0.14, vec3(1.0, 0.86, 0.62) * (uFine > 0.5 ? 0.16 : 0.5), uNight);
        gl_FragColor = vec4(lit * (soft * soft * vGlow * fogTransmittance(vWorldPos)), 1.0);
        ${OUTPUT}
      }
    `,
  });
  const points = new THREE.Points(geometry, material);
  return {
    object: points,
    update(camera) {
      // The show runs from dusk. By day the water is still, as it is between the real ones.
      points.visible = env.night > 0.05 && camera.position.distanceTo(centre) < FAR;
    },
  };
}
