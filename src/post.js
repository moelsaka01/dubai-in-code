// Final image. Every frame goes through here, in High and in Low (Low skips step 2):
//   1. the scene renders into one float target with a depth texture (no MSAA: 4x MSAA on a float target cost
//      6 to 7 ms a frame at 1920x1080 on Intel Iris Xe);
//   2. contact shading (SSAO) is computed at quarter size from the depth alone and blurred: it darkens the foot of
//      every wall, the gaps between buildings and the creases of the landmarks, which is most of what makes
//      a model look built instead of drawn;
//   3. when the hour calls for it, a bright-pass is blurred down and up five levels (dual filtering) for bloom;
//   3b. while the view stands still (and in the film), refining: every frame is drawn at full size, shifted by a fraction
//      of a pixel, and averaged with the ones before it. Water, the fountain and traffic write alpha 0 and keep moving;
//   4. one full-screen pass does FXAA, applies the contact shading, adds the bloom, tone-maps (AgX), grades
//      (contrast, cool shadows and warm highlights, vignette, grain) and writes sRGB.
// Only Low on a device too slow for this renders straight to the canvas; every material tone-maps itself there
// (OUTPUT chunk).
import * as THREE from 'three';
import { ahead } from './shaders/ahead.js';

const LEVELS = 5;
const THRESHOLD = 0.9; // scene-linear; only what exceeds it glows
const AO_SAMPLES = 6;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** The n-th number (from 1) of the Halton sequence: shifts that cover a pixel evenly however many are taken. */
function halton(n, base) {
  let f = 1, v = 0;
  for (let i = n; i > 0; i = Math.floor(i / base)) { f /= base; v += f * (i % base); }
  return v;
}

export function createPost(renderer, scene, camera) {
  // AgX, not ACES: bright lamps and windows roll off toward white the way film does, instead of clipping to flat orange.
  renderer.toneMapping = THREE.AgXToneMapping;

  // Two sets of targets, so that going from the moving size to the full size and back allocates nothing.
  const sets = { smooth: { key: '' }, full: { key: '' } };
  let sceneRT = null, aoRT = null, aoBlurRT = null, mips = [];
  let size = { width: 1, height: 1, dpr: 1, outer: 1 };
  let clock = 0;

  const flat = { depthTest: false, depthWrite: false, vertexShader: VERTEX };

  const aoMaterial = new THREE.ShaderMaterial({
    ...flat,
    uniforms: { tDepth: { value: null }, uPixel: { value: new THREE.Vector2() }, uNear: { value: 1 }, uFar: { value: 1 }, uProj: { value: new THREE.Vector2() } },
    fragmentShader: /* glsl */ `
      uniform sampler2D tDepth;
      uniform vec2 uPixel;  // one full-resolution pixel in uv
      uniform float uNear;
      uniform float uFar;
      uniform vec2 uProj;   // tan(fov / 2) * aspect, tan(fov / 2)
      varying vec2 vUv;

      float viewZ(vec2 uv) {
        float z = texture2D(tDepth, uv).r * 2.0 - 1.0;
        return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
      }
      vec3 viewPos(vec2 uv) {
        float z = viewZ(uv);
        return vec3((uv * 2.0 - 1.0) * uProj * z, -z);
      }

      void main() {
        vec3 p = viewPos(vUv);
        float z = -p.z;
        if (z > uFar * 0.5) { gl_FragColor = vec4(1.0); return; } // sky

        // Surface normal from the depth of the neighbours, taking the nearer neighbour on each axis so edges stay sharp.
        vec3 xa = viewPos(vUv + vec2(uPixel.x, 0.0)) - p, xb = p - viewPos(vUv - vec2(uPixel.x, 0.0));
        vec3 ya = viewPos(vUv + vec2(0.0, uPixel.y)) - p, yb = p - viewPos(vUv - vec2(0.0, uPixel.y));
        vec3 n = normalize(cross(abs(xa.z) < abs(xb.z) ? xa : xb, abs(ya.z) < abs(yb.z) ? ya : yb));

        // The radius grows with distance so the shading reads the same in a close-up and from the air.
        float radius = clamp(z * 0.014, 2.0, 45.0);
        vec2 reach = radius / (z * uProj) * 0.5;
        float turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
        float occ = 0.0;
        for (int i = 0; i < ${AO_SAMPLES}; i++) {
          float a = turn + float(i) * 2.39996;
          float r = sqrt((float(i) + 0.5) / ${AO_SAMPLES.toFixed(1)});
          vec3 v = viewPos(vUv + vec2(cos(a), sin(a)) * r * reach) - p;
          float d = length(v);
          occ += max(dot(n, v) / (d + 1e-3) - 0.1, 0.0) * (1.0 - smoothstep(radius * 0.8, radius * 2.2, d));
        }
        // Faded out far away: depth is too coarse there and the shading turns to blotches on the sea and the haze.
        float ao = 1.0 - clamp(occ * ${(2.2 / AO_SAMPLES).toFixed(4)}, 0.0, 1.0);
        gl_FragColor = vec4(vec3(mix(ao, 1.0, smoothstep(5000.0, 11000.0, z))), 1.0);
      }
    `,
  });
  const tapsMaterial = (weights, extra = '', blend = {}) => new THREE.ShaderMaterial({
    ...flat,
    ...blend,
    uniforms: { tMap: { value: null }, uTexel: { value: new THREE.Vector2() } },
    fragmentShader: /* glsl */ `
      uniform sampler2D tMap;
      uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tMap, vUv).rgb * ${weights[0].toFixed(3)};
        c += texture2D(tMap, vUv + uTexel * vec2(-1.0, -1.0)).rgb * ${weights[1].toFixed(3)};
        c += texture2D(tMap, vUv + uTexel * vec2(1.0, -1.0)).rgb * ${weights[1].toFixed(3)};
        c += texture2D(tMap, vUv + uTexel * vec2(-1.0, 1.0)).rgb * ${weights[1].toFixed(3)};
        c += texture2D(tMap, vUv + uTexel * vec2(1.0, 1.0)).rgb * ${weights[1].toFixed(3)};
        ${extra}
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
  const blurMaterial = tapsMaterial([0, 0.25]); // four bilinear taps: a 4x4 box
  const brightMaterial = tapsMaterial([0, 0.25], /* glsl */ `
    c = min(c, vec3(24.0)); // keeps a stray huge pixel from flooding the frame
    float l = max(c.r, max(c.g, c.b));
    c *= max(l - ${THRESHOLD.toFixed(2)}, 0.0) / max(l, 1e-4);
  `);
  const downMaterial = tapsMaterial([0.5, 0.125]);
  // Adds the next smaller level on top of this one.
  const upMaterial = tapsMaterial([0, 0.25], '', { blending: THREE.AdditiveBlending, transparent: true });

  // Refining: this frame into the running average, in the squeezed colour space so that one bright lamp does not rule it.
  const averageMaterial = new THREE.ShaderMaterial({
    ...flat,
    uniforms: { tScene: { value: null }, tBefore: { value: null }, uShare: { value: 1 }, uMoving: { value: 1 } },
    fragmentShader: /* glsl */ `
      uniform sampler2D tScene;
      uniform sampler2D tBefore;
      uniform float uShare;
      uniform float uMoving;
      varying vec2 vUv;
      vec3 squeeze(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
      void main() {
        vec4 now = texture2D(tScene, vUv);
        vec3 c = mix(squeeze(texture2D(tBefore, vUv).rgb), squeeze(now.rgb), max(uShare, uMoving * (1.0 - clamp(now.a, 0.0, 1.0))));
        gl_FragColor = vec4(c / max(1.0 - max(c.r, max(c.g, c.b)), 0.002), 1.0);
      }
    `,
  });

  // From the moving size to the canvas: Catmull-Rom in nine bilinear taps less the four corners, crisper than plain bilinear.
  const enlargeMaterial = new THREE.ShaderMaterial({
    ...flat,
    uniforms: { tMap: { value: null }, uSize: { value: new THREE.Vector2() } },
    fragmentShader: /* glsl */ `
      uniform sampler2D tMap;
      uniform vec2 uSize;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * uSize, c = floor(p - 0.5) + 0.5, f = p - c;
        vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
        vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
        vec2 a = (c - 1.0) / uSize, b = (c + w2 / w12) / uSize, d = (c + 2.0) / uSize;
        vec4 s = vec4(texture2D(tMap, b).rgb, 1.0) * (w12.x * w12.y);
        s += vec4(texture2D(tMap, vec2(a.x, b.y)).rgb, 1.0) * (w0.x * w12.y);
        s += vec4(texture2D(tMap, vec2(d.x, b.y)).rgb, 1.0) * (w3.x * w12.y);
        s += vec4(texture2D(tMap, vec2(b.x, a.y)).rgb, 1.0) * (w12.x * w0.y);
        s += vec4(texture2D(tMap, vec2(b.x, d.y)).rgb, 1.0) * (w12.x * w3.y);
        gl_FragColor = vec4(s.rgb / s.a, 1.0);
      }
    `,
  });

  const finalMaterial = new THREE.ShaderMaterial({
    ...flat,
    toneMapped: false, // three only tone-maps what goes straight to the canvas; this pass does it itself, wherever it draws
    // Alpha is uMix: 1 for a frame of its own, less while the full-size picture fades in over the moving-size one.
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      tScene: { value: null }, tBloom: { value: null }, tAO: { value: null },
      uStrength: { value: 0 }, uAO: { value: 0.85 }, uPixel: { value: new THREE.Vector2() }, uClock: { value: 0 },
      uSmooth: { value: 1 }, uMix: { value: 1 },
    },
    fragmentShader: /* glsl */ `
      #include <tonemapping_pars_fragment>
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform sampler2D tAO;
      uniform float uStrength;
      uniform float uAO;
      uniform vec2 uPixel;
      uniform float uClock;
      uniform float uSmooth; // how much of the FXAA to keep: an averaged picture does not need it
      uniform float uMix;
      varying vec2 vUv;

      // Scene colour squeezed into 0..1 so edges are judged the way the eye sees them.
      vec3 tap(vec2 uv) {
        vec3 c = texture2D(tScene, uv).rgb;
        return c / (1.0 + max(c.r, max(c.g, c.b)));
      }

      // FXAA (Timothy Lottes), the compact nine-tap form.
      vec3 fxaa(vec2 uv, out vec3 around) {
        const vec3 W = vec3(0.299, 0.587, 0.114);
        vec3 nw = tap(uv + vec2(-1.0, -1.0) * uPixel), ne = tap(uv + vec2(1.0, -1.0) * uPixel);
        vec3 sw = tap(uv + vec2(-1.0, 1.0) * uPixel), se = tap(uv + vec2(1.0, 1.0) * uPixel);
        vec3 m = tap(uv);
        around = (nw + ne + sw + se) * 0.25;
        float lnw = dot(nw, W), lne = dot(ne, W), lsw = dot(sw, W), lse = dot(se, W), lm = dot(m, W);
        float lmin = min(lm, min(min(lnw, lne), min(lsw, lse)));
        float lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
        vec2 dir = vec2(-((lnw + lne) - (lsw + lse)), (lnw + lsw) - (lne + lse));
        float reduce = max((lnw + lne + lsw + lse) * 0.03125, 0.0078125);
        dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), vec2(-8.0), vec2(8.0)) * uPixel;
        vec3 a = 0.5 * (tap(uv + dir * (1.0 / 3.0 - 0.5)) + tap(uv + dir * (2.0 / 3.0 - 0.5)));
        vec3 b = a * 0.5 + 0.25 * (tap(uv - dir * 0.5) + tap(uv + dir * 0.5));
        float lb = dot(b, W);
        return (lb < lmin || lb > lmax) ? a : b;
      }

      void main() {
        vec3 around;
        vec3 c = fxaa(vUv, around);
        c = mix(tap(vUv), c, uSmooth);
        // Unsharp mask from the same four taps: FXAA and upscaling soften the frame, this puts the edges back.
        // Capped: a lamp against a dark street would otherwise ring, and the next line would multiply the ringing.
        c = clamp(c + clamp((c - around) * 0.5, -0.035, 0.035), 0.0, 0.985);
        c = c / max(1.0 - max(c.r, max(c.g, c.b)), 0.02); // back to scene-linear
        c *= mix(1.0, texture2D(tAO, vUv).r, uAO);
        c += texture2D(tBloom, vUv).rgb * uStrength;
        gl_FragColor = vec4(AgXToneMapping(c), 1.0);

        // Grade, on the tone-mapped image: a touch more contrast and colour, shadows pulled cool and highlights
        // warm, the corners a little darker. These are the habits of a camera, and their absence reads as CG.
        vec3 g = gl_FragColor.rgb;
        float l = dot(g, vec3(0.2126, 0.7152, 0.0722));
        g = mix(vec3(l), g, 1.12); // AgX desaturates; this puts the colour back
        g = pow(max(g, 0.0), vec3(1.10));
        g = mix(g, g * g * (3.0 - 2.0 * g), 0.62);
        g *= mix(vec3(0.96, 0.99, 1.05), vec3(1.04, 1.0, 0.95), smoothstep(0.0, 0.65, l));
        g *= mix(0.80, 1.0, 1.0 - smoothstep(0.38, 1.05, length((vUv - 0.5) * vec2(1.0, 0.82))));
        gl_FragColor.rgb = max(g, 0.0);
        gl_FragColor = sRGBTransferOETF(gl_FragColor);
        vec3 h = fract(vec3(gl_FragCoord.xy, fract(uClock * 7.13) * 977.0).xyx * vec3(0.1031, 0.1030, 0.0973) + fract(uClock * 7.13)); // no sine: that one weaves at 4K
        h += dot(h, h.yzx + 33.33);
        float grain = fract((h.x + h.y) * h.z) - 0.5;
        gl_FragColor.rgb += grain * 0.014;
        gl_FragColor.a = uMix;
      }
    `,
  });

  for (const m of [aoMaterial, blurMaterial, brightMaterial, downMaterial, upMaterial, finalMaterial]) ahead(m, 'first');
  ahead(finalMaterial, 'first', { canvas: true });
  ahead(averageMaterial, 'first');
  ahead(enlargeMaterial, 'first', { canvas: true });

  const fsScene = new THREE.Scene();
  const fsCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
  quad.frustumCulled = false;
  fsScene.add(quad);
  function draw(material, target, clear = true) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.autoClear = clear;
    renderer.render(fsScene, fsCamera);
  }
  function pass(material, target, source, clear = true) {
    material.uniforms.tMap.value = source.texture;
    material.uniforms.uTexel.value.set(0.5 / source.width, 0.5 / source.height);
    draw(material, target, clear);
  }

  function allocate(name) {
    const set = sets[name], w = Math.max(2, Math.round(size.width * size.dpr)), h = Math.max(2, Math.round(size.height * size.dpr));
    const key = `${w}x${h}`;
    if (key !== set.key) {
      for (const t of [set.scene, set.ao, set.aoBlur, set.out, ...(set.mips || []), ...(set.average || [])]) if (t) t.dispose();
      set.key = key;
      const depthTexture = new THREE.DepthTexture(w, h);
      depthTexture.minFilter = depthTexture.magFilter = THREE.NearestFilter;
      set.scene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthTexture });
      const half = { depthBuffer: false };
      // Quarter size: the shading is soft by nature, and at half size it cost about 4 ms a frame at 1080p.
      set.ao = new THREE.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), half);
      set.aoBlur = new THREE.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), half);
      set.out = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
      set.average = name === 'full' ? [0, 1].map(() => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false })) : null;
      set.mips = [];
      let mw = w, mh = h;
      for (let i = 0; i < LEVELS; i++) {
        mw = Math.max(2, mw >> 1);
        mh = Math.max(2, mh >> 1);
        set.mips.push(new THREE.WebGLRenderTarget(mw, mh, { type: THREE.HalfFloatType, depthBuffer: false }));
      }
    }
    ({ scene: sceneRT, ao: aoRT, aoBlur: aoBlurRT, mips } = set);
    return set;
  }

  /** The last pass, from a set of targets to the canvas. */
  function finish(set, env, ao, picture, smooth, mix) {
    const f = finalMaterial.uniforms, bloom = env.bloom > 0.01;
    f.tScene.value = picture.texture;
    f.tBloom.value = set.mips[0].texture;
    f.tAO.value = set.aoBlur.texture;
    f.uAO.value = ao ? 0.85 : 0;
    f.uPixel.value.set(1 / picture.width, 1 / picture.height);
    f.uStrength.value = bloom ? env.bloom * 0.6 : 0; // five summed levels, see timeOfDay.js for env.bloom
    f.uClock.value = clock;
    f.uSmooth.value = smooth;
    f.uMix.value = mix;
    const small = picture.width < Math.floor(size.width * size.outer) - 1;
    draw(finalMaterial, small ? set.out : null, mix === 1);
    if (small) {
      enlargeMaterial.uniforms.tMap.value = set.out.texture;
      enlargeMaterial.uniforms.uSize.value.set(picture.width, picture.height);
      draw(enlargeMaterial, null);
    }
  }

  return {
    /** @param {number} dpr of the picture  @param {number} outer of the canvas, which the last step enlarges it to */
    setSize(width, height, dpr, outer = dpr) {
      size = { width, height, dpr, outer };
    },
    /**
     * @param {{ exposure: number, bloom: number }} env
     * @param {boolean} full true for the pipeline, false to render straight to the canvas
     * @param {number} dt seconds, for the grain
     * @param {boolean} ao contact shading on or off
     * @param {{ n: number, most: number, moving: number, mix: number } | null} refine the n-th frame (from 1) of a view that
     *   stands still, averaged over `most`; water keeps `moving` of each new frame; `mix` fades it in over the last moving frame
     */
    render(env, full, dt = 0, ao = true, refine = null) {
      renderer.toneMappingExposure = env.exposure;
      if (!full) {
        renderer.setRenderTarget(null);
        renderer.autoClear = true;
        renderer.render(scene, camera);
        return;
      }
      const set = allocate(refine ? 'full' : 'smooth');
      if (refine) camera.setViewOffset(sceneRT.width, sceneRT.height, halton(refine.n, 2) - 0.5, halton(refine.n, 3) - 0.5, sceneRT.width, sceneRT.height);
      renderer.setRenderTarget(sceneRT);
      renderer.autoClear = true;
      renderer.render(scene, camera);
      let picture = sceneRT;
      if (refine) {
        camera.clearViewOffset();
        const u = averageMaterial.uniforms, to = set.average[refine.n & 1], before = set.average[1 - (refine.n & 1)];
        u.tScene.value = sceneRT.texture;
        u.tBefore.value = before.texture;
        u.uShare.value = 1 / Math.min(refine.n, refine.most);
        u.uMoving.value = refine.moving;
        draw(averageMaterial, to);
        picture = to;
      }

      const tan = Math.tan((camera.fov * Math.PI) / 360);
      const u = aoMaterial.uniforms;
      u.tDepth.value = sceneRT.depthTexture;
      u.uPixel.value.set(2 / sceneRT.width, 2 / sceneRT.height); // neighbours two pixels away: steadier normals at this size
      u.uNear.value = camera.near;
      u.uFar.value = camera.far;
      u.uProj.value.set(tan * camera.aspect, tan);
      if (ao) {
        draw(aoMaterial, aoRT);
        pass(blurMaterial, aoBlurRT, aoRT);
      }

      const bloom = env.bloom > 0.01;
      if (bloom) {
        pass(brightMaterial, mips[0], picture);
        for (let i = 1; i < LEVELS; i++) pass(downMaterial, mips[i], mips[i - 1]);
        for (let i = LEVELS - 2; i >= 0; i--) pass(upMaterial, mips[i], mips[i + 1], false);
      }

      clock = (clock + dt) % 10;
      if (refine && refine.mix < 1 && sets.smooth.key) finish(sets.smooth, env, ao, sets.smooth.scene, 1, 1);
      finish(set, env, ao, picture, refine ? Math.max(0, 1 - (refine.n - 1) / 6) : 1, refine && sets.smooth.key ? refine.mix : 1);
    },
  };
}
