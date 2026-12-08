# Under the Beeches

An 18-second WebGPU walk through a procedural beech forest at dawn. Tree tubes, leaf and bark atlases, the raptor, and atmospheric lighting are generated from code.

Run `npm ci`, then `npm run dev -- --port 5325`. The forest opens at `/`, the tracing editor at `/outline.html`, and the illustrated field notes at `/notes.html`. Use `F` for fullscreen, `G` for the controls and frame-rate display, or `?clean` for a view without controls. **Save outline** writes `public/bird-outline.json` on the dev server and downloads the JSON in a static build.

## Verification report

`npm run build` runs TypeScript and the Vite production build. Start `npm run preview -- --port 5325`, then run `npm run shot`, `npm run profile`, and `npm run check` against it. The tools use the installed macOS Chrome with the Metal WebGPU backend. Set `BEECH_URL` to use a different local port.

The production build completed without warnings. All three 1440 × 900 forest captures passed luminance and color checks with zero WebGPU validation errors. [Summer](renders/summer.png) · [Autumn](renders/autumn.png) · [Winter](renders/winter.png) · [Outline editor](renders/outline.png) · [Capture measurements](renders/shots.json)

### GPU time

Headless Chrome reported an Apple Metal 3 adapter. Each row contains 24 interleaved frames over one summer loop after warmup. GPU timings sum the hardware timestamps for the scene and post-processing passes. These are steady-state frame costs. Seasonal shadow and airlight rebakes run separately.

| Variant | 1280 × 720 median / p90 (ms) | 2129 × 1972 median / p90 (ms) |
| --- | ---: | ---: |
| Full pipeline | 2.56 / 2.95 | 5.58 / 5.76 |
| Whole trees | 2.94 / 3.27 | 6.17 / 6.54 |
| Full-density leaf cards | 3.25 / 3.77 | 7.50 / 8.28 |
| Shafts off | 2.28 / 2.37 | 4.74 / 5.00 |
| Bloom off | 2.47 / 2.70 | 5.58 / 5.78 |
| Solar lighting off | 2.48 / 2.69 | 5.55 / 5.77 |
| Particles off | 2.46 / 2.79 | 5.55 / 5.81 |

The 2160 × 2000 test viewport rendered at 2129 × 1972 under the 4.2 Mpx cap. Median elapsed time including CPU submission and GPU completion was 4.5 ms at 720p and 7.8 ms at the cap. [720p measurements](renders/profile.json) · [Capped-resolution measurements](renders/profile-4mp.json)

### Invariants

| Check | Measured result |
| --- | --- |
| 18-second loop | The 0 s and 18 s frames matched byte for byte. Moving the camera and forest by a full strip without wrapping the coordinates produced a mean absolute difference of 0.00792 on the 0–255 scale. The seam step was 17.556 versus 17.592 for the first ordinary 30 fps step. |
| Tree visibility at 30 fps | 541 rendered camera poses, 170 tree entry or exit events, and zero frustum audit violations. Whole-tree rendering changed zero pixels across the 148 frames containing those events. |
| Eight-part culling equivalence | Zero changed pixels in each of four 2,000,000-pixel comparisons. Culling excluded 339–413 parts per frame. |
| Bird clearance | A conservative 0.611 m lower bound over 1,621 poses of the 190-feather bird. The solver lowered 26 branch subtrees. |

[Invariant measurements](renders/checks.json)

Browser smoke checks also covered live seasonal transitions, the three camera compositions, IndexedDB reference import and reload, live outline sync, saving through the Vite middleware, and the fullscreen and frame-rate controls.
