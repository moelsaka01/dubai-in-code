// The light the city's lamps throw on the city. Once everything has loaded, every street lamp is splatted from
// above into one HDR map of ground irradiance (4096^2 over the 24 km grid, 5.9 m per texel), each with the falloff
// of a real lamp on a pole: E = h^3 / (h^2 + r^2)^1.5. Built-up blocks add a little of their own (shopfronts,
// lobbies, signs). Everything then reads that map: ground, roads, walls, roofs, trees, landmarks, the shallows.
//
// Its mip chain is the trick that makes it cheap: a point y metres up a wall is lit by a patch of ground about
// y metres wide, which is one lookup in a coarser mip. See lampLight() in src/shaders/common.glsl.js.
import * as THREE from 'three';

const HALF = 12000;
const REACH = 60; // metres; a lamp's light is cut off here

export function createLightField(renderer, env, lights) {
  const size = Math.min(4096, renderer.capabilities.maxTextureSize);
  return {
    /** Call once, after the city map has been rendered (the built-up glow reads it). */
    render() {
      const rt = new THREE.WebGLRenderTarget(size, size, {
        format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type, depthBuffer: false,
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      });
      const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const blend = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, transparent: true };

      const glow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        ...blend,
        uniforms: { tCity: env.uniforms.uCityMap },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform sampler2D tCity;
          varying vec2 vUv;
          void main() {
            vec4 c = texture2D(tCity, vUv);
            float busy = smoothstep(0.03, 0.35, c.r); // tall neighbourhoods are the lit ones
            gl_FragColor = vec4(vec3(1.0, 0.74, 0.46) * (0.05 * c.b + 0.45 * busy * c.b), 1.0);
          }`,
      }));
      const points = new THREE.Points(lights.geometry, new THREE.ShaderMaterial({
        ...blend,
        uniforms: { uPoint: { value: (2 * REACH * size) / (2 * HALF) } },
        vertexShader: /* glsl */ `
          attribute vec4 aLamp;
          uniform float uPoint;
          varying vec3 vColor;
          varying float vH;
          void main() {
            vColor = aLamp.rgb * aLamp.a;
            vH = clamp(position.y, 6.0, 14.0);
            gl_PointSize = uPoint;
            gl_Position = vec4(position.x / ${HALF.toFixed(1)}, -position.z / ${HALF.toFixed(1)}, 0.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          varying float vH;
          void main() {
            float r = length(gl_PointCoord - 0.5) * ${(2 * REACH).toFixed(1)};
            float k = max(1.0 - r / ${REACH.toFixed(1)}, 0.0);
            float e = pow(vH * vH / (vH * vH + r * r), 1.5) * k;
            gl_FragColor = vec4(vColor * e, 1.0);
          }`,
      }));
      points.frustumCulled = glow.frustumCulled = false;
      glow.renderOrder = 0;
      points.renderOrder = 1;
      scene.add(glow, points);

      const target = renderer.getRenderTarget(), auto = renderer.autoClear;
      const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 1);
      renderer.autoClear = true;
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera); // three builds the mips when the target is released
      renderer.setRenderTarget(target);
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      for (const o of [glow, points]) o.material.dispose();
      glow.geometry.dispose();
      env.uniforms.uLightField.value = rt.texture;
    },
  };
}
