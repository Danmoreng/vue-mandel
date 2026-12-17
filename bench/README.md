# Deep zoom validation

## Reproduction

Use a Chromium installation with a working Vulkan WebGPU adapter on Linux. Run `npm ci` and `npx playwright install chromium`, or point CHROME to an installed executable. The Playwright launcher explicitly requests WebGPU and Vulkan in its isolated test browser. Results can differ from an ordinary browser profile. Start Vite with `npm run dev -- --port 5183 --strictPort`. Run these commands from the repository root.

```sh
npm run test
node bench/trace.mjs direct
node bench/trace.mjs final
FLAGS=timing node bench/trace.mjs timed
node bench/parity.mjs
node bench/gpu.mjs
node bench/worker.mjs
node bench/history.mjs
node bench/continuation.mjs
node bench/limits.mjs
node bench/samples.mjs
python3 bench/oracle.py
node bench/ui.mjs
# Optional second driver on Linux with Mesa installed
VK_DRIVER_FILES=/usr/share/vulkan/icd.d/lvp_icd.json SOFTWARE=1 RESULTS=/tmp/mandel-software node bench/samples.mjs
RESULTS=/tmp/mandel-software python3 bench/oracle.py
# With npm run preview running on port 4173
BASE=http://localhost:4173/vue-mandel/ node bench/ui.mjs
```

The tests write raw results and reference frames under [results](results/). Use the same display and adapter for comparisons. The baseline uses the original direct WGSL and renderer from 0b89c7f. Select it with ?direct and the WebGPU button. All options here are diagnostics.

## Timing on the development machine

Headless Chromium 159, Intel Xe2 HPG, DPR 1. One cold trace followed by two warm traces per size. Each pass has 14 requests. Timings start at the renderer API and end at GPU queue completion. They exclude input device latency, Vue scheduling and physical display scanout. CPU call time measures submission to the renderer. Timestamp queries in the separate timed run measure compute passes only and add readback overhead. The preview column uses completion of the first presentation, including final detail when no previous view can be projected.

| Renderer | Width | Preview p50 / p95 ms | Final p50 / p95 ms | Warm final frames over 16.7 ms |
| --- | ---: | ---: | ---: | ---: |
| Original | 1920 | 2.3 / 3.0 | 2.3 / 3.0 | 0/28 |
| Original | 3840 | 5.6 / 12.9 | 5.6 / 12.9 | 0/28 |
| Compute | 1920 | 2.5 / 21.7 | 4.7 / 21.7 | 2/28 |
| Compute | 3840 | 2.4 / 50.9 | 4.1 / 50.9 | 2/28 |

The two expensive requests jump from a different scene to the 10⁹ fixture at 4,000 steps. The original produces a uniform frame there. At 4K the final warm deep frame took 52.5 ms. The timed run measured 41.3 ms of compute on that frame. A 100-pixel horizontal move requires 216,000 of 8,294,400 samples. GPU copies, queue fences and presentation still cost time. For simple scenes the two-pass renderer can be slower, particularly at 1080p.

## Choices backed by experiments

- The delayed resize redraw duplicated the ordinary store-triggered redraw. A single coalesced frame after resize and explicit initialization now cover both paths. UI tests exercise a nonzero Y before resizing.
- Backtracking at 1080p averaged 2.4 ms per move with strips. The 128 and 256 tile histories took 7.0 and 5.5 ms. Idle 256-pixel prefetch with 256 tiles took 6.5 ms. Leave ?history=128, ?history=256 and ?history=256&prefetch disabled. The FIFO atlas uses 64 MiB plus one scratch tile. A generation swap commits only complete fields, so interrupted tiles need no persistent validity mask. Zero and repair codes are never valid cached samples.
- The scheduler groups work on 64-pixel boundaries where possible. ?tile=128 was marginally slower. The analytic interior test reduced the 1,000-step interior request from 6.5 to 2.7 ms. Use ?noInterior to disable it.
- ?retain reuses state for direct single-batch jobs up to 262,144 pixels. On the final 512² trial, extending 4,096 to 5,000 steps took 3.1 ms versus 5.7 ms. Retaining full-screen continuation state at 4K would cost another 126.6 MiB before exponent data, so it remains optional. Long jobs always retain temporary state within each active batch.
- ?series tests a bounded linear approximation. It skipped 21 steps at 10¹² but did not consistently reduce latency. It stays off. When a reference becomes unstable, inline rebasing runs first. Clusters up to 128² can receive one local retry. Individual repair is capped at 1,024 samples and approximately four million iterations. An unresolved frame is marked incomplete and excluded from reuse.
- The 72,025-byte Rust module uses num-bigint fixed-point arithmetic (MIT or Apache-2.0) and decimal.js (MIT) for input. On a 4,000-step interior orbit the first worker request took 15.3 ms including 0.5 ms for instantiation. The mean warm round trip was 0.23 ms versus 0.02 ms for the in-thread JS loop without messaging. The worker isolates long jobs and supports precision above FP64. The raw JS loop is faster for this short case.

## Numerical checks

[Acceptance rules](accuracy.md) distinguish grid agreement from cross-precision checks. Instrumenting the original fragment shader returned the same escape codes as the direct compute path at every pixel of three 512 × 257 views. Seven cache comparisons against forced redraws on the same anchor had zero mismatches. Reuse starts from unrounded camera state. The visible preview never becomes an exact sample source.

The independent Python decimal oracle sampled 117 points in each of seven scenes. All 819 classifications matched at the chosen limits. In the three sensitive boundary views, 7, 9 and 12 iteration counts differed, with maximum differences of 765, 155 and 583 steps. All mismatches were sensitive to offsets of 0.01 pixel. This can cause local color differences. No stable outliers or clusters were found. See [raw sample data](results/samples.json) and [error coordinates](results/errors.json).

The real-axis tip at −2 passed at 10⁵⁰ and 10⁴⁰⁰ with separate binary exponents. These are special test locations. General deep boundary accuracy is limited by the rounded reference and FP32 perturbations. A second run with Mesa's software Vulkan ICD on the five smaller fixtures also passed the stable-point checks. A separate forced SwiftShader run lost its device. Test the actual browser and driver before relying on extreme scales.

## Motion and final review

The trace table above records the first release candidate, before the iPad motion correction. The interactive path now recomputes a complete preview at the requested camera during a gesture. It reuses a nearby orbit, coalesces queued updates, and schedules native refinement after 140 ms of quiet. The exact strip cache is still available for the settled view. Reprojection is restricted to fully covered centered zoom-ins outside active gestures.

- Run `node bench/motion.mjs` to compare screenshots. Six successive 6-pixel moves each displaced the image by 6 pixels. The final refinement had zero measured horizontal displacement. No uncovered dark pixels appeared in the 14-frame fixture.
- Run `node bench/gesture.mjs` for the integrated 1024 × 768 touch simulation at DPR 2. Scheduling directly on input increased submissions from 30 to 60 for 60 animation-frame inputs on the test PC. This is a submission count, not measured iPad display throughput.
- Gemini 4 Neon High reviewed the implementation via AGY. The follow-up hardens exponent handling and cancellation tests, guards zero-sized allocations and initialization fallback, narrows the real-axis shortcut and avoids oversized references. The reported Decimal freeze was not reproducible in the existing 10⁴⁰⁰ regression. The grid now uses the camera's full decimal precision defensively. A separate pinch-to-drag test covers the remaining finger position.

## WebGL2 deep zoom

Run the following against the dev server. The first script injects nine invalid escape values through the test browser, verifies the repair, cancels obsolete work and exercises the 262,144-step limit. The second runs the viewer with WebGPU hidden and exercises context loss, a 10⁴⁰⁰ camera, a fractional DPR and precision overrides. It also works against the production preview with BASE set.

```sh
node bench/webgl.mjs
node bench/webgl-ui.mjs
WEBGL=1 RESULTS=/tmp/mandel-gl node bench/samples.mjs
RESULTS=/tmp/mandel-gl python3 bench/oracle.py
WEBGL=1 RESULTS=/tmp/mandel-gl node bench/motion.mjs
WEBGL=1 node bench/gesture.mjs
```

On the Intel adapter with Chromium 159, WebGL2 matched the recorded WebGPU escape counts at all 819 sampled locations, including the 28 sensitive points that differ from decimal arithmetic. A 4,000-step warm deep frame took about 27 ms at 1080p and 89 ms at 4K. In the simulated touch sequence the renderer submitted 60 frames for 60 inputs. The motion fixture found no holes or reverse displacement. These observations apply to the development PC.

WebGL2 always computes a new field. Each pass covers at most 4,096 iterations. Longer jobs keep temporary state for at most 262,144 pixels at a time in two alternating integer textures. Each 32-bit mask word identifies possible glitches in 8 × 4 pixels. An occlusion query avoids reading the mask back in the common case. The repair worker receives top-down indices converted from WebGL’s bottom-up coordinates. The display pass samples integer escape counts with nearest-neighbor lookup and uses the original palettes.
