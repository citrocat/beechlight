<div align="center">

<img src="docs/assets/banner.jpg" alt="Beechlight — procedural WebGPU beech forest at dawn" width="100%" />

# Beechlight

**A zero-asset procedural WebGPU beech forest at dawn — 1.4M leaf cards, volumetric sunshafts, and a 190-feather soaring raptor in an exact 18-second loop**

<p>
  <a href="https://citrocat.github.io/beechlight/"><img src="docs/assets/badge-demo.svg" alt="Live Demo: Open in Browser" /></a>
  <img src="docs/assets/badge-webgpu.svg" alt="API: WebGPU + WGSL" />
  <img src="docs/assets/badge-engine.svg" alt="Engine: Three.js TSL" />
  <a href="docs/benchmarks/checks.json"><img src="docs/assets/badge-assets.svg" alt="Assets: 100% Procedural" /></a>
  <a href="https://github.com/citrocat/beechlight/releases/tag/v0.1.0"><img src="docs/assets/badge-loop.svg" alt="Loop: 18s @ 60fps Seamless" /></a>
  <a href="docs/benchmarks/profile-4mp.json"><img src="docs/assets/badge-gpu.svg" alt="Metal 3: 2.56ms 720p · 5.58ms 4.2Mpx" /></a>
  <a href="LICENSE"><img src="docs/assets/badge-license.svg" alt="License: MIT" /></a>
</p>

</div>

**Beechlight** is a real-time 3D procedural visual study built on Three.js WebGPU, TSL (Three Shading Language), and custom WGSL compute and post-processing pipelines. The camera walks steadily forward at `1 m/s` along a forest lane without ever looking back, tilted `40°–46°` up toward a morning sun. Mature *Fagus sylvatica* crowns shy away from one another overhead, slicing drifting forest haze into teal volumetric sunshafts while a 190-feather raptor weaves and glides along the lit corridor ahead.

Zero `.glb` models, zero `.bin` geometry files, and zero `.png` / `.webp` texture images are downloaded at runtime. When the page opens, eight botanical beech prototypes, pleated four-leaf spray atlases, doubly-periodic lenticel bark textures, winter twig buds, deep opacity solar maps, a `512 × 512 × 48` compute-baked 3D airlight volume, and 190 curved feather strips are synthesized directly in the browser in **~0.6 seconds** — and every moving element closes on itself pixel-for-pixel every **18 seconds**.

<div align="center">

<img src="docs/assets/seasons.jpg" alt="Summer, Autumn, and Winter in Beechlight" width="100%" />

<sub>Live botanical transitions across <b>Summer</b> (emerald canopy &amp; teal sunshafts), <b>Autumn</b> (staggered golden-copper crowns), and <b>Winter</b> (bare twig buds, sapling marcescence, and falling snow) — <a href="https://github.com/citrocat/beechlight/releases/tag/v0.1.0">watch or download the 18s 1080p60 3-season seamless film (v0.1.0)</a>.</sub>

</div>

## Quick Start

Try the hosted build right away at **[https://citrocat.github.io/beechlight/](https://citrocat.github.io/beechlight/)** (plus the live **[Raptor Outline Workbench](https://citrocat.github.io/beechlight/outline.html)** and **[Field Notes](https://citrocat.github.io/beechlight/notes.html)**), or run it locally in any WebGPU-enabled desktop browser (Chrome 113+, Edge 113+, Safari 18+, or [ego lite](https://github.com/citrolabs/ego-lite)) with Node.js 22+.

### 1. Install & Run

```bash
gh repo clone citrocat/beechlight
cd beechlight
npm install
npm run dev -- --port 5325
```

Open the local Vite dev URL in your browser. To type-check, build, and preview the production bundle:

```bash
npm run build
npm run preview -- --port 5325
```

### 2. Explore the Three Built-in Pages

| Route | Purpose |
|---|---|
| `/` (`index.html`) | **Main 3D Forest Scene** — 18-second seamless morning walk with live Summer / Autumn / Winter switching, responsive aspect framing, and fullscreen `4.2 Mpx` smart resolution cap. |
| `/outline.html` | **Raptor Outline Workbench** — 2D interactive spline editor for tracing an underside bird reference photo, previewing the 190 fitted feathers flapping in real time, and hot-syncing edits to an open `/` tab over `BroadcastChannel`. |
| `/notes.html` | **Illustrated Field Notes** — visual and mathematical breakdown of the toroidal strip, pipe-model branching, deep opacity lighting, feather kinematics, and winter marcescence. |

### 3. Controls & URL Parameters

- **Season Pill Bar** (top center): smoothly transitions the canopy, solar transmittance, atmospheric scattering, and dust/snow particles between **Summer**, **Autumn**, and **Winter** over `2.5 s`.
- **`F` / Bottom-right button**: toggle fullscreen (continuously interpolates camera FOV and pitch across `9:16`, `1:1`, and `16:9` aspect ratios while capping total rendered pixels at `4.2 Mpx`).
- **`G`**: toggle the live FPS / draw-call counter and `lil-gui` render-pass inspector (`cull`, `lod`, `fog`, `bloom`, `shadow`, `dust`).
- **URL switches**:
  - `?season=summer|autumn|winter` — boot directly into a specific season.
  - `?clean` — hide all UI chrome for recording or ambient display.
  - `?test` — pause autonomous playback for deterministic frame-by-frame scripting via `window.__nest`.

## Highlights of Beechlight

| Feature | How it works |
|---|---|
| **Zero-asset botanical growth & crown shyness** | `src/beechgen.ts` grows 8 prototype European beeches (4 mature `tall`, 2 `mid`, 2 `low` saplings) at startup. Trunk forks spiral by the golden angle; inner limbs stay bare (`bareLimb`) so crowns break into distinct clouds of foliage rather than solid spheres; alternating side shoots flatten into characteristic beech leaf plates. Branch radii propagate inward from twig tips via Da Vinci's pipe model ($r_{\text{parent}}^{2.4} = \sum r_{\text{child}}^{2.4}$). Each mature tree tracks its 4 nearest toroidal neighbors and discards leaf cards near their Voronoi mid-planes, carving natural **crown shyness** sky channels overhead while planting saplings where sunbeams land. |
| **Synthesized, albedo-calibrated textures** | `src/foliage.ts` paints a `1024²` pleated four-leaf spray atlas (serrated ovate blades, alternating lit/shaded inter-vein pleats, mipmap-safe green bleed), a `512 × 2048` doubly-periodic bark texture (multi-octave lattice noise, horizontal lenticels, pale lichen patches, and branch-scar eyes), and a `512²` zigzag winter twig-and-bud atlas — normalizing opaque pixel RGB means to natural botanical reference values. |
| **Exact 18-second toroidal loop topology** | The entire forest is planted once on an `18 m` periodic strip (`P = 18 m`) using wrap-around Poisson disk rejection ($d_y = \min(|\Delta y| \bmod 18, 18 - |\Delta y| \bmod 18)$). Walking `1 m/s` for `18 s` advances the camera by exactly one strip. Every motion — `14` wingbeats across two bursts and glides, `1` orbital weave, wind gusts, leaf stalk flutter, periodic mist drift, twinkling motes, and `15 m` winter snowfall — runs on integer harmonics of `18 s`, making `t = 0 s` and `t = 18 s` byte-identical. |
| **3-pass Deep Opacity Map & Compute 3D Airlight** | `src/sun.ts` rasterizes a `4096²` trunk depth map alongside an 8-band exponential **Deep Opacity Map** for leaves (first-hit depth + two additive layer-count passes) governed by Beer–Lambert spectral absorption so light filtering deep through foliage shifts emerald green. Instead of hammering `4096²` shadow textures during raymarching, `src/airlight.ts` dispatches a WGSL compute shader (`4 × 4` jittered supersampling per voxel) into a double-buffered `512 × 512 × 48` `Storage3DTexture` (`RGB` = solar transmittance, `Alpha` = `13 cm` mean sky openness for artifact-free close-up trunk ambient). Shifting lookups by `-sway(p, t)` makes sunshafts sway with the wind without redrawing `4096²` shadow maps every frame. |
| **40%-scale dual-HG sunshafts & Rec.2020 AgX grading** | `src/shafts.ts` marches 32 IGN-jittered steps at `0.4×` resolution strictly inside the active haze slab (`[1.6 m, canopyTop]`), leaving the first `8 m` near the camera crystal clear so the raptor silhouette stays crisp and dark against bright air. A 5-tap depth-weighted bilateral upsampler eliminates trunk-edge halos before feeding separable bloom, a 6th-order polynomial **Rec.2020 AgX** tonemapper, teal-shadow / warm-highlight split grading, black-point toe crush, and subtle film grain. |
| **Photo-traced 190-feather raptor & branch sag solver** | `src/raptor.ts` solves 3-bone wing kinematics from a 2D underside curve (`public/bird-outline.json`), fitting `190` individual curved feather strips (primaries, secondaries, tertials, upper/under coverts, and 12 rectrices) to the silhouette. Four smooth knots drive a lagging travelling-wave stroke, upstroke wrist fold, twisting primary tip slots, `tanh`-clamped signed lateral banking (preventing inflection-point roll flips), and golden backlit single-vane transmission with dark bar shadows. At load, `src/droop.ts` sweeps the bird's 3D flight envelope across `1,621` poses and applies minimal cantilever parabolic sag ($\Delta z = -k r^2$) with analytical normal correction to any encroaching branch subtree. |
| **Botanical seasons & TBDR-conscious GPU budget** | `src/forest.ts` clusters every tree into **8 Lloyd K-Means bounding spheres** for fine-grained frustum culling (`indirect-first-instance` when supported), morphs trees smoothly between `15 m` and `25 m` into an area-preserving `40%` card subset (scaling kept cards by $1/\sqrt{0.4}$ and collapsing thin twigs to their axes so zero pixels pop), packs `21` bits of seasonal state + sapling **marcescence** (retained dry copper winter leaves) into a single `f32` varying, and sorts front-to-back with hardware `alphaToCoverage`. |

## Raptor Outline Workbench (`/outline.html`)

<div align="center">

<img src="docs/assets/outline-editor.jpg" alt="Raptor Outline Workbench" width="100%" />

</div>

Procedural creatures often look mechanical when built from purely analytic curves. Beechlight includes an in-browser 2D tracing workbench at `/outline.html`:

1. **Import an underside reference photo** onto the left canvas (stored locally in IndexedDB across reloads).
2. **Shape the mirrored centripetal Catmull-Rom splines** for the **Wing**, **Tail**, and **Body**, and drag the yellow **Wrist** and **Palm** landmarks along the leading edge.
3. **Inspect the live 190-feather fit** on the right canvas while scrubbing or playing the wingbeat cycle — driven by the exact same `Raptor` solver used in the 3D scene.
4. **Hot-sync & save**: every point adjustment broadcasts over `BroadcastChannel('beechlight:outline')` to any open `/` tab (re-fitting feathers and re-solving branch clearance live), and clicking **Save outline** writes `public/bird-outline.json` via the Vite dev middleware (`vite.config.ts`) or downloads the JSON in static builds.

## Frame Pipeline & Project Structure

```text
CPU Frame Tick (src/main.ts)
 ├─ Seasonal state machine (Summer ⇄ Autumn ⇄ Winter, progressive 8-slice/frame airlight rebake)
 ├─ Raptor 3-bone / 4-knot travelling-wave pose & 190 dynamic feather strips (src/raptor.ts)
 └─ Camera 1 m/s toroidal walk + aspect-adaptive FOV/pitch framing (src/math.ts)
       │
GPU Solar & Volumetric Pre-passes
 ├─ 4096² Trunk depth + 3-pass 8-layer Leaf Deep Opacity Map (src/sun.ts, cached at wind t=0)
 └─ WGSL Compute 4×4 supersampled 512×512×48 RGBA16F Airlight Volume (src/airlight.ts)
       │
GPU 4× MSAA Scene Pass (src/forest.ts, src/ground.ts)
 ├─ 8-part K-Means sphere culling + front-to-back Early-Z + 15–25 m area-preserving card LOD
 ├─ Double-sided foliage & lenticel bark with 9-band SH ambient, back-scattering & edge sheen
 └─ 190-feather golden backlit transmission + 10,500 tiled dust motes / winter snowflakes
       │
GPU WGSL Post-processing Pipeline (src/shafts.ts)
 ├─ 0.4× resolution 32-step dual-Henyey-Greenstein volumetric raymarch (8 m clear near-zone)
 ├─ 5-tap depth-weighted bilateral upsample + 7-tap separable HDR bloom
 └─ Rec.2020 6th-order polynomial AgX tonemap + teal/warm split grade + vignette
```

```text
beechlight/
├── index.html                 # Main WebGPU forest entry & pure-CSS loader
├── outline.html               # Interactive 2D raptor photo-tracing workbench
├── notes.html                 # Illustrated mathematical & botanical field notes
├── public/
│   └── bird-outline.json      # Default traced wing, tail, body & joint landmarks
├── src/
│   ├── main.ts                # WebGPU lifecycle, render loop, seasons & window.__nest API
│   ├── beechgen.ts            # Pipe-model Fagus sylvatica generator & toroidal layout
│   ├── foliage.ts             # Procedural leaf spray, lenticel bark & winter bud textures
│   ├── forest.ts              # 8-part K-Means culling, continuous LOD & TSL/WGSL materials
│   ├── sun.ts                 # 4096² trunk depth & 3-pass 8-band Deep Opacity Map
│   ├── airlight.ts            # 512×512×48 WGSL compute solar-transmittance volume
│   ├── shafts.ts              # 40%-scale volumetric raymarch, bilateral composite, bloom & AgX
│   ├── raptor.ts              # 3-bone IK, 190 curved feather strips & backlit vane shader
│   ├── droop.ts               # Swept flight-corridor collision & cantilever branch sag solver
│   ├── ground.ts              # Procedural moss/frost forest floor & dust/snow particles
│   ├── editor.ts              # 2D spline editor, IndexedDB reference store & live preview
│   ├── outline-data.ts        # Spline schema validation & loader
│   ├── math.ts                # Loop constants, toroidal ring metric, wind sway & framing
│   └── gpu.ts                 # Low-level WebGPU bind-group & native texture helpers
├── tools/
│   ├── browser.mjs            # Headless macOS Chrome + Metal WebGPU harness
│   ├── shot.mjs               # Automated multi-season screenshot & histogram validator
│   ├── profile.mjs            # Hardware GPU timestamp profiler across pipeline ablations
│   ├── check.mjs              # 4-invariant automated geometry & pixel-equivalence suite
│   └── film.mjs               # Supersampled 60fps raw-BGRA -> ffmpeg Lanczos MP4 recorder
└── docs/
    ├── assets/                # Banner, seasonal triptych, workbench capture & SVG badges
    ├── benchmarks/            # Recorded Metal 3 GPU profiles & invariant check telemetry
    ├── analysis.md            # Deep architectural & mathematical reference notes (zh-CN)
    └── prompts.md             # Prompt engineering playbook & clean-room build spec (zh-CN)
```

## Benchmarks & Automated Invariant Verification

Every rendering optimization and geometric guarantee in Beechlight is verified by headless Chrome + Apple Metal 3 WebGPU automation (`tools/`). Hardware GPU timestamps sum the scene rasterization and WGSL post-processing passes across 24 interleaved frames over the 18-second loop:

| Pipeline Variant | `1280 × 720` GPU Median / P90 | `2129 × 1972` (`4.2 Mpx` Cap) GPU Median / P90 | Active Leaf Cards (`4.2 Mpx`) |
|---|---:|---:|---:|
| **Full pipeline** (8-part culling + 40% continuous LOD) | **2.56 ms / 2.95 ms** | **5.58 ms / 5.76 ms** | **1,419,421** |
| Whole trees (8-part sphere culling disabled) | 2.94 ms / 3.27 ms | 6.17 ms / 6.54 ms | 1,871,008 |
| Full-density leaf cards (continuous LOD disabled) | 3.25 ms / 3.77 ms | 7.50 ms / 8.28 ms | 2,746,962 |
| Volumetric shafts disabled (`fog: false`) | 2.28 ms / 2.37 ms | 4.74 ms / 5.00 ms | 1,419,421 |

### Four Verified Invariants (`npm run check`)

| Invariant | Measured Result ([`docs/benchmarks/checks.json`](docs/benchmarks/checks.json)) |
|---|---|
| **18-second loop closure** | `t = 0 s` and `t = 18 s` match **byte for byte** (`0` pixel difference); unwrapped full-strip camera translation differs by `0.00792 / 255` MAD, and the seam frame step (`17.556`) is smaller than the first ordinary 30 fps step (`17.592`). |
| **Zero visible tree pop-in / pop-out** | Across `541` camera poses at 30 fps (`170` far-window entry/exit events), frustum audit violations = **`0`**, changed boundary pixels vs. unculled rendering = **`0`**, WebGPU validation errors = **`0`**. |
| **8-part culling pixel equivalence** | **`0` changed pixels out of `2,000,000`** in each of four full-frame comparisons (`t = 0.23, 6.75, 12.41, 17.94 s`) while pruning `339–413` off-screen sub-parts per frame. |
| **190-feather flight corridor clearance** | Conservative lower bound of **`0.611 m`** across `1,621` poses and `93,165` tested branch/leaf pairs (`>= 0.50 m` threshold, `0` blocked) after lowering `26` encroaching branch subtrees. |

### Running the Verification & Film Suite

Start `npm run preview -- --port 5325` in one terminal (except `npm run film` / `npm run film:seasons`, which spin up an isolated static + binary-sink server automatically):

```bash
# Capture and validate Summer, Autumn, Winter, and Outline Workbench screenshots
npm run shot

# Run the 4-invariant loop, culling, visibility, and clearance audit
npm run check

# Collect hardware GPU timestamp profiles (720p default, or 4.2 Mpx capped viewport)
npm run profile
BEECH_WIDTH=2160 BEECH_HEIGHT=2000 npm run profile

# Record an 18-second 60fps supersampled (2732×1537 -> 1920×1080 Lanczos) H.264 seamless loop MP4
npm run film              # Pure summer loop
npm run film:seasons      # Summer -> Autumn -> Winter -> Summer loop (requires ffmpeg)
```

## Inspiration & Documentation

Inspired by Yuri Artiukh's (*akella*) Codevember 2026 Day 24 study (*Nest: Under the Beeches*), re-imagined and engineered from scratch as a clean-room zero-prior WebGPU synthesis project.

- **In-app Field Notes**: `/notes.html`
- **Architectural Reference Study**: [`docs/analysis.md`](docs/analysis.md)
- **Prompt Playbook & Clean-Room Spec**: [`docs/prompts.md`](docs/prompts.md)

## License

Released under the [MIT License](LICENSE).
