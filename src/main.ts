import GUI from 'lil-gui';
import {
  DepthTexture, FloatType, HalfFloatType, LinearSRGBColorSpace, NoToneMapping, PerspectiveCamera,
  RenderTarget, Scene, Vector3, WebGPUCoordinateSystem, WebGPURenderer,
} from 'three/webgpu';
import { Airlight } from './airlight';
import { generateForest } from './beechgen';
import { avoidFlight } from './droop';
import { makeFoliage } from './foliage';
import { Forest } from './forest';
import { nativeTexture, nextFrame, textureAllocation } from './gpu';
import { makeDust, makeGround } from './ground';
import { LOOP, P, TAU, composition, mix, mod, smooth } from './math';
import { loadOutline, validOutline } from './outline-data';
import { Raptor } from './raptor';
import { Shafts } from './shafts';
import { SunMaps } from './sun';
import './scene.css';

const canvas = document.querySelector<HTMLCanvasElement>('#forest')!;
const loader = document.querySelector<HTMLDivElement>('#loader')!;
const query = new URLSearchParams(location.search);
const clean = query.has('clean');
const testing = query.has('test');
document.body.classList.toggle('clean', clean);
const seasons = { summer: [0,0], autumn: [1,0], winter: [1,1] } as const;
type Season = keyof typeof seasons;
const flags = { cull: true, lod: true, fog: true, bloom: true, shadow: true, dust: true };
type Flags = Partial<typeof flags>;
const isSeason = (id: string): id is Season => id in seasons;
const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-season]'));

async function initialize() {
  const outlinePromise = loadOutline();
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU is unavailable.');
  const features = (['timestamp-query','indirect-first-instance'] as const).filter(feature => adapter.features.has(feature));
  const device = await adapter.requestDevice({ requiredFeatures: features });
  const gpuErrors: string[] = [];
  const recordError = (message: string) => { gpuErrors.push(message); console.error(message); };
  device.addEventListener('uncapturederror', event => recordError(event.error.message));
  void device.lost.then(event => recordError(`WebGPU device lost: ${event.message}`));
  const renderer = new WebGPURenderer({ canvas, device, alpha: true, antialias: false });
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  await renderer.init();
  const camera = new PerspectiveCamera(50, 16/9, 0.13, 61);
  camera.coordinateSystem = WebGPUCoordinateSystem;
  const depthTexture = new DepthTexture(1,1,FloatType);
  depthTexture.name = 'Forest multisampled depth';
  const target = new RenderTarget(1,1, { type: HalfFloatType, colorSpace: LinearSRGBColorSpace, depthTexture, samples: 4, storeMultisampledColorBuffer: false, resolveDepthBuffer: false });
  target.texture.name = 'Forest HDR surfaces';
  const scene = new Scene();
  const started = performance.now();
  const { prototypes, trees } = generateForest();
  const generationMs = performance.now() - started;
  await nextFrame();
  const maps = makeFoliage();
  await nextFrame();
  const outline = await outlinePromise;
  const bird = new Raptor(outline);
  let flight = avoidFlight(trees, bird.rig);
  await nextFrame();
  const sun = new SunMaps(device, maps.leafImage, maps.twigImage);
  sun.updateForest(trees);
  sun.bake(0, true);
  const air = new Airlight(renderer, device, sun);
  const shafts = new Shafts(device, canvas);
  air.start();
  const forest = new Forest(prototypes, trees, maps, air, device.features.has('indirect-first-instance'));
  const mat = forest.material;
  const dust = makeDust(mat);
  scene.add(forest, bird, dust, makeGround(mat));
  const meter = document.createElement('output');
  meter.className = 'meter'; meter.hidden = true; document.body.append(meter);
  const backend = renderer.backend as typeof renderer.backend & { trackTimestamp: boolean };
  const look = new Vector3();
  const options = { ...flags };
  let animate = !testing, aspect = 1, last = 0, frame = 0, fps = 60, raf = 0, modifying = false, queuedBake = false;
  let season: Season = 'summer', autumn = 0, winter = 0, bakedWinter = 0;
  let transition: { from: [number, number]; target: readonly [number, number]; time: number } | undefined;
  const initialSeason = query.get('season');
  const gui = clean ? undefined : new GUI({ title: 'Forest' });
  if (gui) {
    gui.hide();
    for (const key of Object.keys(options) as (keyof Flags)[]) gui.add(options, key);
  }

  function size() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(4_200_000 / (w*h)));
    const width = Math.floor(w*dpr), height = Math.floor(h*dpr);
    if (target.width === width && target.height === height) return;
    aspect = w/h;
    renderer.setSize(width,height,false);
    target.setSize(width,height);
    const view = composition(aspect);
    camera.aspect = aspect;
    camera.fov = view.fov;
    camera.updateProjectionMatrix();
  }

  function aim(travel: number) {
    const { pitch } = composition(aspect);
    const t = TAU * mod(travel, LOOP) / LOOP;
    const yaw = -0.15 + Math.sin(t)*0.031;
    camera.position.set(0.24*Math.sin(t),1.65+0.019*Math.sin(t*9),travel);
    look.set(Math.cos(pitch)*Math.sin(yaw),Math.sin(pitch),Math.cos(pitch)*Math.cos(yaw)).add(camera.position);
    camera.lookAt(look);
    camera.updateMatrixWorld(true);
  }

  function draw(travel: number, config: Flags & { fixedJitter?: boolean; unwrapped?: boolean; jitterStep?: number } = {}, timed = false) {
    if (!config.unwrapped) travel = mod(travel, LOOP);
    size(); aim(travel);
    const t = mod(travel, LOOP), enabled = { ...options, ...config };
    mat.time.value = t;
    mat.autumn.value = autumn; mat.winter.value = winter;
    mat.lod.value = +enabled.lod; mat.shadows.value = +enabled.shadow;
    forest.update(camera, enabled.cull, enabled.lod);
    bird.update(travel);
    dust.visible = enabled.dust;
    renderer.setRenderTarget(target);
    backend.trackTimestamp = timed && device.features.has('timestamp-query');
    renderer.render(scene, camera);
    const data = textureAllocation(renderer, depthTexture);
    shafts.draw(nativeTexture(renderer, target.texture), data.msaaTexture ?? data.texture, air, camera, travel, enabled, winter, !!config.fixedJitter, backend.trackTimestamp, config.jitterStep);
  }

  function select(id: Season) {
    season = id;
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.season === id));
  }

  async function bake(id: number, trunk = false) {
    sun.bake(id, trunk);
    air.start();
    await air.finish();
    mat.updateAir();
    bakedWinter = id;
  }

  async function lock(id: Season) {
    select(id);
    transition = undefined;
    [autumn, winter] = seasons[id];
    if (queuedBake) {
      await air.finish();
      mat.updateAir();
      queuedBake = false;
    }
    if (bakedWinter !== winter) await bake(winter);
  }

  function interact(id: Season) {
    select(id);
    transition = { from: [autumn, winter], target: seasons[id], time: performance.now() };
  }

  function stop() { animate = false; cancelAnimationFrame(raf); }
  function tick(now: number) {
    if (!animate) return;
    raf = requestAnimationFrame(tick);
    if (modifying) return;
    if (transition) {
      const t = (now-transition.time)/2500;
      const k = smooth(0,1,t);
      autumn = mix(transition.from[0], transition.target[0], k);
      winter = mix(transition.from[1], transition.target[1], k);
      if (t >= 1) transition = undefined;
    }
    if (air.busy) {
      if (air.step()) { mat.updateAir(); queuedBake = false; }
    } else if (frame % 8 === 0 && Math.abs(bakedWinter-winter)>0.025) {
      queuedBake = true;
      bakedWinter = winter;
      sun.bake(winter);
      air.start();
    }
    draw(mod((now-playStart)/1000,LOOP));
    if (last) fps += (1000/Math.max(1,now-last)-fps)*0.08;
    if (++frame % 12 === 0 && !meter.hidden) meter.value = `${fps.toFixed(0)} fps  ·  ${forest.stats.draws} draws`;
    last = now;
  }

  await air.finish();
  mat.updateAir();
  if (initialSeason && isSeason(initialSeason)) await lock(initialSeason);
  for (let i=0;i<3;i++) {
    draw(i/60);
    await device.queue.onSubmittedWorkDone();
    await nextFrame();
  }
  const playStart = performance.now();
  loader.classList.add('dismiss');
  loader.addEventListener('transitionend', () => loader.remove(), { once: true });
  for (const b of buttons) b.addEventListener('click', () => interact(b.dataset.season as Season));
  const fullscreen = async () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  document.querySelector('.fullscreen')?.addEventListener('click', () => void fullscreen());
  window.addEventListener('keydown', e => {
    if (e.repeat || clean || e.metaKey || e.ctrlKey || (e.target instanceof HTMLElement && e.target.matches('input,select,textarea'))) return;
    if (e.key.toLowerCase() === 'f') void fullscreen();
    if (e.key.toLowerCase() === 'g') { meter.hidden = !meter.hidden; gui?.show(!meter.hidden); }
  });
  const channel = new BroadcastChannel('under-the-beeches:outline');
  let pending = false;
  let rebuild = 0;
  async function rebuildFlight() {
    if (modifying) return;
    modifying = true;
    try {
      while (pending) {
        pending = false;
        await air.finish();
        queuedBake = false;
        flight = avoidFlight(trees, bird.rig);
        forest.updateDroop();
        sun.updateForest(trees);
        await bake(winter, true);
      }
      if (!animate) draw(0);
    } finally { modifying = false; }
  }
  channel.addEventListener('message', event => {
    if (!validOutline(event.data)) return;
    bird.setOutline(event.data);
    pending = true;
    clearTimeout(rebuild);
    rebuild = window.setTimeout(() => void rebuildFlight(), 280);
  });

  const api = {
    device, renderer, forest, bird, camera, options, gpuErrors, generationMs, loop: LOOP, period: P,
    get season() { return season; },
    get flight() { return { ...flight }; },
    get stats() { return { ...forest.stats }; },
    canvasFormat: shafts.format,
    async holdSeason(a: number, w: number) {
      transition = undefined;
      autumn = a;
      winter = w;
      const active: Season = w > 0.5 ? 'winter' : a > 0.5 ? 'autumn' : 'summer';
      select(active);
      if (queuedBake) {
        air.finishSync();
        mat.updateAir();
        queuedBake = false;
      }
      if (Math.abs(bakedWinter - winter) > 1e-4) {
        sun.bake(winter);
        air.start();
        air.finishSync();
        await device.queue.onSubmittedWorkDone();
        mat.updateAir();
        bakedWinter = winter;
      }
    },
    lock, stop,
    async render(t: number, config: Flags & { fixedJitter?: boolean; pixels?: boolean; timed?: boolean; unwrapped?: boolean; jitterStep?: number } = {}) {
      stop();
      const start = performance.now();
      draw(t, config, config.timed);
      await device.queue.onSubmittedWorkDone();
      const wallMs = performance.now() - start;
      const times = backend.trackTimestamp ? await Promise.all([renderer.resolveTimestampsAsync(), shafts.gpuTime()]) : null;
      const gpuMs = times ? (times[0] ?? 0) + times[1] : null;
      return { wallMs, gpuMs, gpuPasses: times, stats: { ...forest.stats }, ...(config.pixels ? { pixels: await shafts.read(), width: canvas.width, height: canvas.height } : {}) };
    },
    audit(t: number) { size(); aim(t); return forest.audit(camera); },
    // Rebuild the swept envelope from the same fitted outline used by the vertex geometry.
    verifyFlight() { return { ...flight, feathers: bird.rig.feathers.length }; },
  };
  return { api, play: () => { if (animate) raf = requestAnimationFrame(tick); } };
}

declare global { interface Window { __nest?: Awaited<ReturnType<typeof initialize>>['api']; __nestError?: string } }

initialize().then(({ api, play }) => {
  window.__nest = api;
  play();
}).catch(error => {
  window.__nestError = String(error);
  console.error(error);
  const message = document.createElement('div');
  message.className = 'error';
  message.append('The forest could not start in this browser. ');
  const link = document.createElement('a'); link.href = '/notes.html'; link.textContent = 'Open field notes';
  message.append(link);
  loader.replaceChildren(message);
});
