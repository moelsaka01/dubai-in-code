// App shell: renderer, scene, quality state, render loop, and the wiring between data, world, camera and UI.
import * as THREE from 'three';
import { createEnv } from './env/timeOfDay.js';
import { createSky } from './world/sky.js';
import { createWater } from './world/water.js';
import { createLand } from './world/land.js';
import { createBuildings } from './world/buildings.js';
import { createRoads } from './world/roads.js';
import { createTraffic } from './world/traffic.js';
import { createProps } from './world/props.js';
import { createCityMap } from './world/cityMap.js';
import { loadFacades, FACADE_FILES } from './world/facades.js';
import { createLightField } from './world/lightField.js';
import { createSunShadow } from './world/sunShadow.js';
import { createClouds } from './world/clouds.js';
import { loadDowntown, queueDowntownShaders, firstFiles, DETAIL_FILE, HOLE, lowest, nearHole } from './world/downtown.js';
import { createFountain } from './world/fountain.js';
import { createLandmarks } from './landmarks/index.js';
import { openCity, CITY_FILES } from './data/loader.js';
import { createDownloads } from './data/downloads.js';
import { createControls } from './camera/controls.js';
import { createTour, tourPose, tourTime } from './camera/tour.js';
import { createUI } from './ui/ui.js';
import { createPerf } from './ui/perf.js';
import { parseParams } from './ui/params.js';
import { showFatal } from './ui/fatal.js';
import { createPost } from './post.js';
import { buildShaders } from './shaders/ahead.js';

// ---- Tuning constants: LOD distances and the resolution governor ----
// Everything that decides how far things draw and when the render scale changes, in one place.
// Distances are metres from the camera. Values here are the live ones; the three groups marked "lives in"
// are read by other modules and are listed so a tuning pass knows where to look.
//
// Per quality level (used by frame() below):
//   lodFar    beyond it a tile draws only its >= 40 m buildings (the tallest-first draw range).
//   minorFar  beyond it class >= 4 roads are hidden.
//   plantFar  within it a tile also draws its roof plant (0 = never).
//   props     palms, trees, cars and boats: a multiplier on their draw distances (0 = none).
//   dpr       device pixel ratio cap, before the governor's scale.
//   post      the post pipeline: bloom, grade, FXAA, and with it the crisp sun shadows.
//   ao        contact shading (SSAO) inside the post pipeline.
//   shadowEvery  the sun shadow map is redrawn every n-th frame.
//   treeShadows  palms and trees may cast into it.
//
// Low is the same picture as High with fewer pixels and less of the expensive detail, not a different renderer:
// it keeps the light (crisp shadows, bloom at night, the grade) and gives up resolution (DPR 1), contact
// shading, roof plant, tree shadows, distance. Before Phase 4A it rendered straight to the canvas with none
// of that and looked like another app. If a device cannot hold even this at the governor's smallest scale,
// govern() falls back to that bare mode (`bare` below).
const QUALITY = {
  high: { dpr: 1.5, post: true, ao: true, shadowEvery: 4, treeShadows: true, lodFar: 7000, minorFar: 5000, plantFar: 2200, props: 1 },
  low: { dpr: 1, post: true, ao: false, shadowEvery: 8, treeShadows: false, lodFar: 4500, minorFar: 3000, plantFar: 0, props: 0.35 },
};
// The sharp picture. The moving picture is drawn at whatever size keeps it smooth; when the view and the hour have stood
// still for a moment it is drawn at full size and refined (post.js), and the first movement brings the smooth size back.
const SHARP = {
  afterMs: 500,     // stand still this long first
  fadeMs: 260,      // fade the full-size picture in over the smooth one
  most: 16,         // frames averaged: edges and windows finer than a pixel stop crawling
  moving: 0.6,      // water, the fountain and traffic keep this much of every new frame, so they keep moving
  slowMs: 60,       // a device that needs longer than this for a full-size frame stays at its smooth size
};
const BARE_AFTER = 3; // slow windows in a row at the smallest scale before Low drops the post pipeline
const LOADING_FRAME_MS = 100; // while the city loads and nobody moves the camera, draw this seldom: the machine has other work, and the tour comes next
// Loading uses up a laptop's allowance of full speed, and then the machine is held back for some seconds, which is when the
// tour would start. So it rests first, drawing seldom; longer on High, which needs the speed. The city is there to use
// meanwhile. (Asking the machine whether it is ready does not work: a still view is quick to draw until the very moment it
// is held back.)
const REST_MS = { high: 9000, low: 3000 };
const OPENING_MS = 12000; // the detailed Downtown is unpacked only after this much of the tour, so that the opening runs smoothly
const FOV = 50;
const FOV_UPRIGHT = 58; // taller than wide (a phone): room for the title above the spire and the controls below the lake
// Palms and trees are drawn into the sun shadow map only while its box is narrower than this (half-width, m).
const TREE_SHADOW_HALF = 1100;
// Lives in src/world/props.js (FAR, metres from the edge of a 2 km cell): palms 1900, trees 1900, cars 1000, boats 6000.
// Lives in src/world/sunShadow.js: shadow map 2048 px; half-width of the box 700..2600 m (0.9 x reach + 300);
//   reach capped at 2800 m (1500 m when looking level); towers-only draw beyond 1400 m, no roof plant.
//   Those two files are not touched in Phase 4B, so their numbers are described here, not imported.
//
// Resolution governor. When frames run long the render size shrinks (the canvas is stretched back up), and
// it creeps up again once there is headroom. This is what keeps the tour smooth on an integrated GPU.
// Every reduction is a trial: if the frame time does not improve, the cause is not the GPU's fill rate (a
// throttled tab, a 30 fps cap, a busy CPU), so the reduction is undone and not tried again for a while.
const GOVERNOR = {
  minScale: 0.5,       // never render below half size
  slowMs: 20.5,        // average frame time above this -> try a smaller scale
  fastMs: 17.6,        // average below this for climbAfterMs -> try a larger scale
  windowMs: 750,       // frames are averaged over this long before a decision
  hitchMs: 250,        // a single frame longer than this (tab switch, tile upload) is ignored
  settleMs: 300,       // after a resize, let it settle before judging
  stepDown: 0.82,      // scale multiplier per reduction
  stepUp: 1.12,        // scale multiplier per climb
  trialGain: 0.88,     // a reduction must bring the average below this fraction, or it is undone
  climbAfterMs: 4500,  // time under fastMs before climbing
  climbHoldMs: 3000,   // wait after a climb before the next
  climbWaitMs: 6000,   // initial wait after a reduction before climbing; grows by climbWaitGrow up to climbWaitMax
  climbWaitGrow: 1.6,
  climbWaitMax: 120000,
  lockMs: 30000,       // after an undone trial, no reductions for this long; doubles up to lockMax
  lockMax: 600000,
  // The start. The first size is measured, not guessed: a few hidden frames of the opening view at two sizes give the
  // cost that follows the pixels and the cost that does not, and from those the size that fits a frame.
  startMs: 17,         // aim for this long a frame when drawn and waited for; in the loop the next frame overlaps it a little
  startScale: 0.6,     // never start smaller than this,
  startPixels: 210000, // or with fewer pixels than this: a phone's picture is small already
  startSizes: [1, 0.6],
  startFrames: 4,      // per size; one of every four redraws the shadows
  earlyMs: 12000,      // just after loading the readings are noisy: judge sooner, and lock only briefly if a trial fails
  earlyWindowMs: 450,
  earlyLockMs: 4000,
  earlyGain: 0.8,      // and only try a smaller size that should bring the frame below this fraction
  graceMs: 400,        // the very first frames still upload things: not counted
};

export function createApp(canvas) {
  const params = parseParams();
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const small = touch || Math.min(window.innerWidth, window.innerHeight) < 600;
  // Smoothing by the canvas itself only matters in the bare mode, which only Low can fall back to.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: params.q ? params.q === 'low' : small, powerPreference: 'high-performance' });
  renderer.info.autoReset = false; // count a whole frame, including the post passes
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 5, 60000);

  const env = createEnv();
  const sky = createSky(env);
  const water = createWater(env);
  const land = createLand(env);
  const buildings = createBuildings(env);
  const roads = createRoads(env);
  const props = createProps(env);
  const fountain = createFountain(env);
  scene.add(sky.object, water.object, land.object, roads.object, roads.casters, buildings.object, props.object, fountain.object);
  let traffic = null, landmarks = null, downtown = null;
  let detailDue = false, detailWanted = null; // the detailed Downtown is fetched last: see the data section

  const post = createPost(renderer, scene, camera);
  const cityMap = createCityMap(renderer, env);
  const sunShadow = createSunShadow(renderer, env);
  const clouds = createClouds(renderer, env);
  const lightField = createLightField(renderer, env, roads.lights);

  // ---- quality + resize ----
  let level = 'high';
  let bare = false, bareCount = 0; // Low on a device too slow for the post pipeline: straight to the canvas
  const res = { enabled: true, scale: 1, sum: 0, n: 0, skip: 0, fast: 0, hold: 0, climbWait: GOVERNOR.climbWaitMs, lock: 0, lockWait: GOVERNOR.lockMs, trial: null, early: 0, start: null };
  let canvasSize = '', roomy = false;
  let blank = true; // a canvas that changes size is empty until something is drawn on it
  function resize(scale = res.scale) {
    const w = window.innerWidth, h = window.innerHeight;
    const most = Math.min(window.devicePixelRatio || 1, QUALITY[level].dpr), dpr = most * scale;
    // Once the view has stood still for the first time, the canvas keeps its full size and only the picture behind it
    // changes (post.js enlarges it): a canvas that changes size makes the browser finish every frame it has in hand, a
    // stall of up to 100 ms, which would show as soon as something moves. Enlarging costs about 1.5 ms a frame, so until
    // then, which includes the opening of the tour, the canvas is as small as the picture.
    const outer = bare || !roomy ? dpr : most, key = `${w},${h},${outer}`;
    if (key !== canvasSize) {
      canvasSize = key;
      renderer.setPixelRatio(outer);
      renderer.setSize(w, h, false);
      blank = true;
    }
    camera.aspect = w / h;
    camera.fov = w < h ? FOV_UPRIGHT : FOV;
    camera.updateProjectionMatrix();
    post.setSize(w, h, dpr, outer);
    env.uniforms.uPixelScale.value = (h * dpr) / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }
  function setQuality(next) {
    if (!QUALITY[next]) return;
    if (next !== level) res.start = null; // measured for the other level
    dull(true);
    level = next;
    bare = false;
    bareCount = 0;
    if (downtown) downtown.setLevel(level);
    fetchDetail();
    ui.setQuality(level);
    resize();
  }
  const sharp = { n: 0, still: 0, fade: 0, ms: 0, off: false, pose: new Float64Array(8), enabled: true };
  /** Back to the smooth size. `fresh`: something else changed as well, so a verdict of "too slow" is out of date. */
  function dull(fresh = false) {
    if (fresh) sharp.off = false;
    sharp.still = 0;
    if (!sharp.n) return;
    sharp.n = 0;
    resize();
    res.skip = Math.max(res.skip, GOVERNOR.settleMs);
    res.sum = res.n = 0;
  }
  /** Decide whether this frame is a sharp one: called once a frame, when the camera and the hour are final. */
  function settle(ms, usePost) {
    const p = camera.position, q = camera.quaternion, now = [p.x, p.y, p.z, q.x, q.y, q.z, q.w, env.t], was = sharp.pose;
    // The end of a glide creeps on for a second or more: less than a tenth of a pixel a frame counts as standing still.
    const same = now.every((v, i) => Math.abs(v - was[i]) < (i < 3 ? 0.02 : i < 7 ? 2e-5 : 1e-5));
    was.set(now);
    if (!same || !usePost || tour.playing || sharp.off || !sharp.enabled || (res.start && res.start.cost[0] > SHARP.slowMs)) return dull();
    sharp.still += Math.min(ms, 100); // after a long pause some frames must come first: the sharp picture fades in over them
    if (sharp.still < SHARP.afterMs) return;
    if (!sharp.n) {
      roomy = true;
      resize(1);
      sharp.fade = sharp.ms = 0;
    } else {
      sharp.fade += Math.min(ms, 50);
      // Only frames that are slow one after another count: a single hitch (another tab, a busy machine) proves nothing.
      if (sharp.n > 2 && ms < GOVERNOR.hitchMs && !(downtown && downtown.arriving)) sharp.ms = sharp.ms ? sharp.ms * 0.9 + Math.min(ms, SHARP.slowMs * 2) * 0.1 : Math.min(ms, SHARP.slowMs);
      if (sharp.n > 12 && sharp.ms > SHARP.slowMs) {
        dull();
        sharp.off = true;
        return;
      }
    }
    sharp.n++;
  }
  /** Feed one frame time (ms) to the resolution governor. */
  function govern(ms) {
    if (!res.enabled || ms > GOVERNOR.hitchMs) return; // a hitch (tab switch, tile upload) is not a slow frame
    res.hold -= ms;
    res.lock -= ms;
    res.early -= ms;
    if (res.skip > 0) { res.skip -= ms; return; } // let a resize settle before judging it
    res.sum += ms;
    res.n++;
    if (res.sum < (res.early > 0 ? GOVERNOR.earlyWindowMs : GOVERNOR.windowMs)) return;
    const avg = res.sum / res.n, span = res.sum;
    res.sum = res.n = 0;
    const set = (scale) => { res.scale = scale; res.skip = GOVERNOR.settleMs; resize(); };
    if (res.trial) {
      const helped = avg < res.trial.before * GOVERNOR.trialGain;
      if (!helped) {
        if (res.early > 0) res.lock = GOVERNOR.earlyLockMs;
        else {
          res.lock = res.lockWait;
          res.lockWait = Math.min(GOVERNOR.lockMax, res.lockWait * 2);
        }
        set(res.trial.from);
      }
      res.trial = null;
      return;
    }
    res.fast = avg < GOVERNOR.fastMs ? res.fast + span : 0;
    if (level === 'low' && !bare && avg > GOVERNOR.slowMs && res.scale <= GOVERNOR.minScale + 1e-3) {
      if (++bareCount >= BARE_AFTER) { bare = true; resize(); }
    } else bareCount = 0;
    // If the opening measurement says a smaller size cannot save enough, do not try: the picture would only change twice.
    const next = Math.max(GOVERNOR.minScale, res.scale * GOVERNOR.stepDown);
    const useful = !res.start || res.start.perPixel * (res.scale ** 2 - next ** 2) > avg * (1 - (res.early > 0 ? GOVERNOR.earlyGain : GOVERNOR.trialGain));
    if (avg > GOVERNOR.slowMs && res.scale > GOVERNOR.minScale && res.lock <= 0 && useful) {
      res.trial = { before: avg, from: res.scale };
      res.fast = 0;
      res.hold = res.climbWait;
      res.climbWait = Math.min(GOVERNOR.climbWaitMax, res.climbWait * GOVERNOR.climbWaitGrow); // each retreat waits longer before climbing again
      set(next);
    } else if (res.fast >= GOVERNOR.climbAfterMs && res.hold <= 0 && res.scale < 1) {
      res.fast = 0;
      res.hold = GOVERNOR.climbHoldMs;
      set(Math.min(1, res.scale * GOVERNOR.stepUp));
    }
  }

  /** A render size for the time the rest of the city still loads: one frame, timed. chooseStart() measures properly later. */
  function guessStart() {
    const gl = renderer.getContext(), pixel = new Uint8Array(4), t0 = performance.now();
    frame(t0);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    if (res.enabled) res.scale = Math.min(1, Math.max(GOVERNOR.startScale, Math.sqrt((GOVERNOR.startMs * 1.5) / (performance.now() - t0))));
    resize();
  }

  /** Pick the render size to open with, from hidden frames of the opening view. Runs once, before the city is shown. */
  function chooseStart() {
    const gl = renderer.getContext(), pixel = new Uint8Array(4);
    roomy = false;
    const cost = GOVERNOR.startSizes.map((scale) => {
      res.scale = scale;
      resize();
      let t0 = 0;
      for (let i = 0; i <= GOVERNOR.startFrames; i++) {
        frame(performance.now());
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // waits until the frame is really drawn
        if (i === 0) t0 = performance.now(); // the first frame at a new size also makes its buffers
      }
      return (performance.now() - t0) / GOVERNOR.startFrames;
    });
    const [a, b] = GOVERNOR.startSizes, perPixel = (cost[0] - cost[1]) / (a * a - b * b), fixed = cost[0] - perPixel * a * a;
    const fits = perPixel > 0.5 ? Math.sqrt(Math.max(0, GOVERNOR.startMs - fixed) / perPixel) : 1; // pixels cost next to nothing: full size
    res.scale = 1;
    resize();
    const least = Math.max(GOVERNOR.startScale, Math.sqrt(GOVERNOR.startPixels / (canvas.width * canvas.height)));
    res.scale = fits > 0.94 ? 1 : Math.min(1, Math.max(least, fits));
    res.start = perPixel > 0.5 ? { cost, fixed, perPixel } : null;
    resize();
  }

  // ---- camera: tour and free controls ----
  const controls = createControls(camera, canvas);
  const tour = createTour(camera, {
    onTime(t) {
      env.setTime(t);
      ui.setTime(t);
    },
    onEnd(look) {
      controls.target.copy(look);
      controls.enabled = true;
      ui.setTourPlaying(false);
    },
  });
  camera.position.copy(tour.first.position);
  controls.target.copy(tour.first.look);
  camera.lookAt(tour.first.look);

  // Phones and tablets (coarse pointer or a narrow screen) start in Low; ?q overrides. Reduced motion: no automatic tour.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let autoTour = params.tour && !reducedMotion; // play once when the city has loaded, unless the user has already taken over
  function startTour() {
    autoTour = false; // also when the button is pressed before the city is complete
    controls.enabled = false;
    tour.start();
    tourSince = performance.now();
    ui.setTourPlaying(true);
  }
  function stopTour() {
    autoTour = false;
    if (!tour.playing) return;
    controls.target.copy(tour.stop());
    controls.enabled = true;
    ui.setTourPlaying(false);
  }

  const ui = createUI({
    onTime(t) {
      stopTour();
      env.setTime(t);
    },
    onTour() {
      if (tour.playing) stopTour();
      else startTour();
    },
    onQuality: setQuality,
    onLandmark(key) {
      const view = landmarks && landmarks.view(key);
      if (!view) return;
      stopTour();
      controls.flyTo(view.position, view.target);
    },
  });
  env.setTime(tourTime(0)); // before the tour, and without it, the site opens on the tour's first frame
  ui.setTime(env.t);
  const perf = params.perf
    ? createPerf(() => app.stats(), () => (sharp.n ? { scale: 1 } : res), () => (sharp.n ? `${level}, sharp` : level))
    : null;

  // URL parameters: quality, time of day and camera.
  const startLevel = params.q || (small ? 'low' : null);
  if (startLevel) setQuality(startLevel);
  if (params.t !== null) {
    env.setTime(params.t);
    ui.setTime(params.t);
  }
  if (params.cam) {
    const [x, y, z, tx, ty, tz] = [...params.cam.position, ...params.cam.target];
    camera.position.set(x, y, z);
    controls.target.set(tx, ty, tz);
    camera.lookAt(controls.target);
  }

  // Any input on the scene skips the tour.
  const takeOver = (e) => {
    if (ui.isControl(e.target) || ui.isHudKey(e)) return;
    stopTour();
    controls.cancelFlight();
  };
  canvas.addEventListener('pointerdown', takeOver, { capture: true }); // before the orbit controls see it: the same drag that stops the tour also turns the view
  canvas.addEventListener('wheel', takeOver, { passive: true });
  window.addEventListener('keydown', takeOver);
  window.addEventListener('resize', () => {
    res.start = null; // measured for the other window size
    dull(true);
    resize();
  });
  resize();

  // ---- film ----
  // For scripts/film.mjs, which draws a clip frame by frame: every tile, tree and detail at every distance, every map and
  // reflection redrawn for every frame, and each frame averaged from as many shifted ones as asked for.
  const FILM = { ...QUALITY.high, shadowEvery: 1, lodFar: Infinity, minorFar: Infinity, plantFar: Infinity, props: 4 };
  let film = null;
  function setFilm(on) {
    film = on ? { n: 1, most: 1e9, moving: 0, mix: 1 } : null;
    res.enabled = !on;
    if (downtown) downtown.setFilm(on);
    renderer.setAnimationLoop(on ? null : loop);
    dull(true);
    resize(on ? 1 : res.scale);
    return film;
  }
  setFilm.state = () => film;

  // ---- loop ----
  let last = performance.now();
  let covered = true, loaded = false, resting = false, tourPending = false, tourSince = 0;
  function frame(now) {
    if (covered) return; // behind the loading screen there is nothing to draw, and it would wait for shaders
    const last0 = last;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    if (loaded && now > last && !sharp.n) govern(now - last);
    last = now;
    renderer.info.reset();
    env.tick(dt);
    if (tour.playing) tour.update(dt);
    else controls.update(dt);
    const q = film ? FILM : QUALITY[level];
    const usePost = q.post && !bare;
    if (!film) settle(now - last0, usePost);
    // With Downtown in front, the generic city is background: give its share of the frame to what is near.
    const inTown = !film && downtown && camera.position.y < 700 && nearHole(camera.position.x, camera.position.z, 700);
    let heavy = false; // one costly refresh a frame at most
    sky.update(camera);
    // Crisp shadows near the camera. Its own pass over buildings, landmarks, bridge decks and trees.
    if (loaded && usePost) {
      // Palms and trees cast too, but only when the shadow box is small (camera low and close): from the air
      // their shadows are under a pixel and the pass would draw every tree in view for nothing.
      const trees = q.treeShadows && sunShadow.half < TREE_SHADOW_HALF;
      if (trees) props.castOnly(); // props.update() below restores the cars and boats
      const hide = [sky.object, water.object, land.object, roads.object, traffic.object, buildings.beacons.object, fountain.object];
      if (!trees) hide.push(props.object);
      if (downtown) hide.push(downtown.object);
      heavy = sunShadow.update(scene, camera, hide, buildings, downtown ? [roads.casters, downtown.casters] : [roads.casters], inTown ? q.shadowEvery * 3 : q.shadowEvery);
    }
    else env.uniforms.uSunOn.value = 0;
    if (downtown) downtown.update(scene, camera, buildings, notInMaps(), heavy, dt, tour.playing || controls.busy || !loaded, tour.playing);
    buildings.update(camera, inTown ? q.lodFar * 0.4 : q.lodFar, inTown ? 0 : q.plantFar);
    props.object.visible = q.props > 0;
    if (q.props > 0) props.update(camera, inTown ? q.props * 0.4 : q.props);
    roads.update(camera, inTown ? q.minorFar * 0.6 : q.minorFar);
    if (!downtown) fountain.update(camera);
    if (traffic) traffic.update(dt);
    if (landmarks) landmarks.update(dt);
    cityMap.update(!!film);
    clouds.update(!!film);
    blank = false;
    post.render(env, usePost, dt, q.ao, film || (sharp.n ? { n: sharp.n, most: SHARP.most, moving: SHARP.moving, mix: Math.min(1, sharp.fade / SHARP.fadeMs) } : null));
    if (perf) perf.tick(now - last0, now);
    if (tourPending) {
      tourPending = false;
      if (autoTour) startTour();
    }
  }
  /** The loop. A still view of a city that is still loading is drawn now and then; as soon as the camera moves, every time. */
  function loop(now) {
    if ((!loaded || resting) && !blank && !tour.playing && !controls.busy && now - last < LOADING_FRAME_MS) return;
    frame(now);
  }
  renderer.setAnimationLoop(loop);

  // ---- data ----
  // On a slow line the order matters: first the light Downtown and the land, which stay behind the loading screen until
  // they can be shown together, then the rest of the city, nearest first, and last the detailed Downtown (High only).
  const downloads = createDownloads((stage, got, total) => ui.setProgress(stage, got, total));
  const notInMaps = () => [water.object, roads.object, traffic.object, buildings.beacons.object, props.object, fountain.object];
  /** Resolves when no tour is about to play and none is in its opening. */
  const calm = async () => { while (autoTour || (tour.playing && performance.now() - tourSince < OPENING_MS)) await new Promise((r) => { setTimeout(r, 250); }); };
  /** The detailed Downtown, once the line is free and if this level shows it. */
  function fetchDetail() {
    if (!detailDue || !downtown || level !== 'high') return Promise.resolve();
    downloads.show('detail');
    return downtown.fetchDetail(() => buildShaders(renderer, camera, 'detail'), calm).then(() => { downloads.show(''); ui.setProgress('done'); });
  }
  /** Resolves when nothing more is on its way. */
  const detailed = (async () => {
    await new Promise((r) => { detailWanted = r; });
    await fetchDetail();
  })();
  const ready = (async () => {
    downloads.plan('first', [...firstFiles(level), ...CITY_FILES]);
    downloads.plan('detail', [DETAIL_FILE]);
    downloads.show('first');
    queueDowntownShaders();
    const shaders = buildShaders(renderer, camera, 'first', scene);
    // Downtown stands in a hole in the generic city. Only if it cannot be loaded does that city stay whole.
    env.uniforms.uHole.value.set(...HOLE);
    let lineFree;
    const fetched = new Promise((r) => { lineFree = r; });
    const modelled = loadDowntown(renderer, env, level, downloads, lineFree).catch((err) => { console.error('[downtown]', err); return null; });
    const city = await openCity(downloads);
    landmarks = createLandmarks(env, city.landmarks, buildings.beacons);
    traffic = createTraffic(env, city.traffic, city.bridges);
    const burj = landmarks.object.children[0]; // the generic one, first of the landmarks
    burj.visible = false;
    scene.add(landmarks.object, traffic.object);
    const moreShaders = buildShaders(renderer, camera, 'first', scene);
    let failed = 0;
    const ground = city.land().then((m) => { land.setData(m); return m; }, (err) => { failed++; console.error('[loader] land:', err); return null; });

    // The rest of the city. What arrives before Downtown is settled waits, because it has to be cut to fit.
    await fetched;
    downloads.plan('city', [...city.tileFiles, ...FACADE_FILES]);
    const facades = loadFacades(renderer, env, downloads);
    facades.catch(() => {});
    const waiting = [];
    let settled = false, near;
    const nearest = new Promise((r) => { near = r; });
    const place = (m) => {
      if (downtown) m.buildings.beacons = downtown.keepBeacons(m.buildings.beacons);
      const mesh = buildings.addTile(m.origin, m.buildings);
      if (downtown && mesh) downtown.carve(mesh);
      roads.addTile(m.origin, m.roads);
      props.add(m.props);
    };
    const streamed = city.stream({
      focus: [camera.position.x, -camera.position.z], // the start pose, or ?cam
      onTile: (m) => (settled ? place(m) : waiting.push(m)),
      onNear: () => near(),
    });
    streamed.catch(() => {});

    const [model, m] = await Promise.all([modelled, ground]);
    if (model) {
      model.replace(burj, buildings.beacons);
      model.setLevel(level);
      fountain.object.visible = false;
      controls.floor = lowest;
      scene.add(model.object, model.casters);
      downtown = model;
    } else {
      env.uniforms.uHole.value.set(1e9, 1e9, -1e9, -1e9);
    }
    burj.visible = true;
    settled = true;
    if (m) props.add(m.props);
    waiting.splice(0).forEach(place);
    if (!model) await Promise.race([nearest, streamed]); // without it the nearest old buildings are the first view
    await Promise.all([shaders, moreShaders]);
    covered = false;
    frame(performance.now()); // sends everything to the graphics card and draws the reflections, still covered
    guessStart();
    downloads.show('city');
    ui.reveal();
    const lastShaders = buildShaders(renderer, camera, 'later');

    const result = await streamed;
    result.total++; // the land
    result.failed += failed;
    if (result.failed === result.total) throw new Error('every data file failed to load');
    await facades;
    await lastShaders;
    downloads.show('');
    ui.setProgress('done');
    const count = city.manifest.counts.buildings.toLocaleString('en-US');
    ui.setStatus(result.failed
      ? `${result.failed} of ${result.total} data files failed to load. See the console.`
      : `${count} buildings from OpenStreetMap${touch ? '.\nDrag to orbit, pinch to zoom, two fingers to move.' : '. Drag to orbit, scroll to zoom, WASD to fly.'}`);
    // The line is free for the detailed Downtown. The tour does not wait for it: nothing in its opening is close enough to need it.
    detailDue = true;
    detailWanted();

    // The finished city differs from the unfinished one all over (shadows, paving, trees), and finishing it holds the page
    // up for a moment: the last picture stays on top meanwhile, and fades.
    frame(performance.now());
    const uncover = ui.hold(canvas);
    if (model) {
      model.casters.visible = true;
      model.object.visible = false;
    }
    // Height, shadow and occlusion maps: every tile at full detail, without the layers that are not ground or buildings.
    buildings.update(camera, Infinity);
    cityMap.render(scene, [sky.object, ...notInMaps()]);
    lightField.render();
    props.addBoats(cityMap.waterMask());
    props.build();
    if (model) {
      model.casters.visible = false;
      model.object.visible = true;
      model.refresh();
    }
    loaded = true;
    const governed = res.enabled;
    res.enabled = sharp.enabled = false;
    roomy = false; // the view stood still while loading; the tour still starts on a canvas as small as the picture (see resize)
    dull(true);
    // Hidden night frames, one from the opening pose and one from close in (the next frame redraws the canvas before
    // anything is shown): the street lamps, the fountain and the nearer trees build their shaders and upload their
    // models here, behind the loading screen, not as hitches during the tour.
    const opening = { t: env.t, position: camera.position.clone(), quaternion: camera.quaternion.clone(), target: controls.target.clone() };
    env.setTime(1);
    frame(performance.now());
    if (downtown) {
      const close = tourPose(9);
      camera.position.copy(close.position);
      controls.target.copy(close.look);
      camera.lookAt(close.look);
      frame(performance.now());
      camera.position.copy(opening.position);
      controls.target.copy(opening.target);
      camera.quaternion.copy(opening.quaternion);
    }
    env.setTime(opening.t);
    // One full-size picture as well, so that its buffers and shaders exist before the view first stands still.
    if (QUALITY[level].post) {
      resize(1);
      post.render(env, true, 0, QUALITY[level].ao, { n: 1, most: 1, moving: 1, mix: 1 });
      resize();
    }
    last = performance.now();
    frame(last);
    await uncover();
    if (governed) chooseStart();
    if (autoTour) {
      resting = true;
      await new Promise((r) => { setTimeout(r, REST_MS[level]); });
      resting = false;
    }
    res.skip = GOVERNOR.graceMs;
    res.early = GOVERNOR.earlyMs;
    res.sum = res.n = 0;
    res.enabled = governed;
    sharp.enabled = true;
    last = performance.now();
    tourPending = true; // the tour starts at the end of the first frame that has the city in it
    return result;
  })().catch((err) => {
    console.error(err);
    showFatal('Could not load the city data.', 'Run "npm run data:build" if you are working from the source, then reload. Details are in the console.');
    throw err;
  });

  const app = {
    renderer, scene, camera, env, controls, tour, buildings, roads, props, ready, detailed, frame, cityMap, sunShadow, res, post, sharp, setFilm,
    get landmarks() { return landmarks; },
    get downtown() { return downtown; },
    setQuality,
    get quality() { return level; },
    /** Numbers for checks and the Phase 4 perf overlay. */
    stats() {
      const i = renderer.info;
      return { calls: i.render.calls, triangles: i.render.triangles, geometries: i.memory.geometries, programs: i.programs ? i.programs.length : 0,
        tiles: buildings.tileCount, streetLights: roads.lights.count, beacons: buildings.beacons.count, cars: traffic ? traffic.count : 0 };
    },
  };
  return app;
}
