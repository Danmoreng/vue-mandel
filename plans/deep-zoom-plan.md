# Mandelbrot performance and deep zoom plan

Status — implemented and tested locally on 2026-12-17. See the [validation report](../bench/README.md) for measurements, limits and optional experiments. The [renderer migration](renderer-backends-plan.md) remains the baseline. WebGL2 still starts by default.

## Goals and constraints

Make panning cheaper, respond immediately during zoom and resolve detail beyond the current FP32 limit. Start with a detailed view at displayed zoom 10⁹. Probe 10¹⁰–10¹¹ only where precision checks pass. Reserve the 10¹² milestone for the high-precision camera in phase 9. Treat 60 Hz interaction as a measurement target. Final image latency and maximum usable depth depend on hardware, location and iteration budget.

**Preserve navigation exactly.** Keep the wheel and pinch steps, center-based zoom, drag directions, touch behavior, reset, manual inputs, viewport sizing, aspect ratio and device pixel ratio (DPR). Never snap the camera to the cache or anchor zoom to a pointer. Use the existing mapping as the contract for all rendering paths, including the CPU oracle.

For a backing buffer W × H, zoom size s, stored center (X,Y) and pixel centers (u,v) normalized with v increasing upward, the current mapping is

```text
real      = X + (u - 0.5) * s
imaginary = (Y + (v - 0.5) * s) * H / W
camera center = (X, Y * H / W)
pixel pitch = s / W on both axes
```

The aspect correction includes Y. WebGPU flips the vertical coordinate. Preserve the existing operation order where rounding matters. The displayed zoom is derived from 1/s and rounded down for display. Never use that display value as a cache key. The current steps multiply s by 0.9 or 1.1 in real arithmetic, so opposite steps do not cancel.

## Architecture

- Vue and Pinia retain the navigation contract. A scheduler in the canvas container captures immutable render requests, coalesces updates and tracks work by generation.
- WebGPU computes escape data into a persistent GPU texture. A separate display pass applies palettes and presents the latest valid data. Keep the existing direct shader available for comparisons and rollback.
- A dedicated worker hosts a small Rust/WASM numeric kernel. It computes a high-precision reference orbit. The GPU evaluates per-pixel differences in FP32. Keep bulk data off the reactive store and avoid CPU readback during normal rendering.
- Keep preview data separate from validated results. Prioritize visible gaps, then refinement, then optional offscreen work. Bound queued GPU work and ignore obsolete asynchronous results. Release worker jobs, textures and buffers on disposal, backend switches and device loss.

## Implementation checklist

### 1. Establish correctness and timing baselines

- [x] Record camera and pixel-coordinate fixtures from `src/composables/useCanvasInteractions.js`, `src/store/store.js` and both shaders. Include portrait, landscape, odd sizes, fractional DPR, mouse, touch and resize at nonzero Y.
- [x] Replay a fixed trace at 1080p and 4K. Include overview, interior, boundary, slow and fast pans, diagonal reversals, repeated zoom, palette changes and idle. Start a deep fixture at complex coordinate (−0.743643887037151, 0.131825904205330), s = 10⁻⁹ and 4,000 iterations. Convert imaginary coordinates to stored Y for each aspect ratio.
- [x] Measure cold and warm runs. Record adapter, browser, viewport, DPR, iterations, p50/p95 input-to-preview and time to final detail, GPU time when available, worker time, cache hits, computed pixels and allocated bytes. Keep diagnostics optional and outside render-triggering state.
- [x] Coalesce redraws to one scheduled callback per frame. Exclude unrelated UI changes. Investigate the delayed resize redraw before removing it.

- [x] Define two comparisons before tuning. Require exact agreement for deterministic reuse on the same arithmetic grid. For comparisons across precision paths, use an independent multiprecision oracle, bracket sensitive samples with nearby points and predefine limits for classification changes, escape-step differences and connected error clusters. Keep raw disagreements visible.

**Exit** — store reproducible baseline results and reference frames. Separate CPU submission time from GPU completion. Compare later phases against the same trace.

### 2. Separate escape calculation from display

- [x] Dispatch small work tiles (try 64² and 128²) with clipped edges. Start with one or two batches in flight. Use queue completion for backpressure. Stop issuing obsolete work and isolate its writes by generation, since submitted GPU work can still finish. Read device limits before allocation.
- [x] Extend `src/renderers/webgpu/renderer.js` with a bounded compute dispatch and a fullscreen palette pass. Start with one 32-bit unsigned value per pixel (~31.6 MiB at 4K). Reserve distinct codes for invalid samples, repair requests and points still bounded at the limit. Store first escape step for escaped samples. Preserve the old shader's iteration indexing, bailout and six palette variants.
- [x] Recolor or invert without rerunning the Mandelbrot kernel. For lower iteration limits derive the earlier result from the first escape step. For higher limits recompute unresolved pixels. Benchmark optional saved orbit state against memory cost before enabling continuation.
- [x] Address the existing 10,000-step shader cap explicitly. First match current behavior, then test longer jobs in bounded chunks with consistent limit reporting. Resuming a chunk requires per-pixel state (z or δz, reference index and total step). Allocate it only for active tiles. Retaining state across later limit changes is optional. At 16 bytes per pixel a full 4K field costs 126.6 MiB before padding and 177.4 MiB with the proposed border. Evaluate conservative cardioid and period-2 bulb tests separately, with boundary checks and unchanged interior color.

**Exit** — verify escape data against the direct path at the same precision. Palette-only changes dispatch zero Mandelbrot work. Measure the extra pass on low-cost views.

### 3. Reuse exact samples during pans

- [x] For unchanged scale and dimensions derive the new sample's old raster index by adding (ΔX × W/s, −ΔY × H/s) in top-down pixels. Use actual backing dimensions and unrounded state. Verify grid alignment with a numerical error bound. When ambiguous, recompute.
- [x] Preserve the overlap and dispatch only exposed, non-overlapping strips. Start with two textures and a GPU copy. Use separate input and output bindings. Track partially filled tiles with validity masks and invalid pixel codes. Consider wrapped addressing only if profiling shows copies dominate.
- [x] Key validity by precision, mapping including aspect ratio, sampling, bailout, interior tests, algorithm and iteration coverage. Exclude palette and inversion. Invalidate incompatible data on changes, including resize and DPR changes. A different reference orbit requires validation before mixing results. Never promote a filtered preview into the exact cache.
- [x] Test fractional pans, crossing zero, full-width jumps, reversals and interrupted fills. Compare settled output with a forced full redraw. Check for seams from FP32 rounding even on mathematically aligned grids.

**Exit** — a horizontal 100-pixel pan on an aligned, complete 3840 × 2160 grid requires 216,000 new samples. For any integer shift the reusable area is max(0,W−|dx|) × max(0,H−|dy|). Report time saved separately.

### 4. Preview zoom and fractional motion

- [x] Reproject the latest validated data directly to each requested view, including during continuous motion. Filter only valid color samples after palette lookup, or use nearest-neighbor integer loads before coloring. Never interpolate iteration counts or sentinel values. Clip invalid edges and prioritize uncovered regions. Avoid chained filtering. Zoom changes sample spacing, so assume no exact pixel reuse unless grid coincidence is proven.
- [x] Adapt preview resolution to measured frame time. Try half and quarter dimensions. Preserve the full camera mapping even when temporary dimensions are rounded. Refine at native resolution after input settles and cancel superseded work.

**Exit** — verify rapid zoom reversals, fractional drag and resize without stale frames or accumulated drift. Settled output matches a fresh native render. Report missed frame budgets at 60 Hz (16.7 ms) and optionally 144 Hz (6.9 ms).

### 5. Build the FP64 reference worker

- [x] Add a reproducible Rust-to-WASM build and Vite worker loading under both dev and /vue-mandel/. Measure startup, compilation, transfer and execution against a small JavaScript FP64 reference. Keep WASM as the intended production kernel.
- [x] Choose a stable reference C initially near the camera center. Prefer a long-lived orbit if the center escapes early. Keep C fixed across pans while error checks pass. Compute the complex camera center minus C in high precision before packing the offset. Test that changing C preserves camera coordinates and invalidates incompatible work.
- [x] Generate Z₀ = 0 and Zₙ₊₁ = Zₙ² + C in f64. Return valid length, escape status, precision and reference identity. Pack GPU samples as FP32 pairs with a measured error check. Transfer owned buffers in batches. Bound worker batches so new requests can supersede them.
- [x] Cache by actual complex reference, precision and recurrence. Reuse a sufficient prefix across centered zooms and extend from retained high-precision state where possible. Rebuild when precision is insufficient. A changed aspect ratio can move the reference.

**Exit** — verify orbit indexing, extension, early escape, cancellation, stale replies and WASM load failure. Keep the UI responsive and explain any fallback precision limit.

### 6. Introduce GPU perturbation

- [x] Select the direct or perturbation path from pixel pitch, representable spacing around each center component and observed errors. Add hysteresis and a diagnostic override. Keep renderer selection independent of precision.
- [x] Form δc from the worker-provided center offset and local pixel offsets without adding the large absolute center in FP32. Starting at δz₀ = 0, iterate δzₙ₊₁ = 2Zₙδzₙ + δzₙ² + δc. Test escape on Zₙ₊₁ + δzₙ₊₁. Guard orbit bounds and flag invalid, exhausted or unstable samples for repair.
- [x] Implement inline rebasing here. After the escape test, when the reconstructed magnitude is smaller than the difference magnitude or the reference ends, try restarting the reference index at zero with the reconstructed z as the new difference. Preserve the global iteration count. Flag unreliable reconstruction for repair.
- [x] Test FP32 subnormal flushing in intermediate products. Prototype normalized differences d = δz/s with dₙ₊₁ = 2Zₙdₙ + s dₙ² + δc/s. Guard overflow and loss of scale. Use explicit exponent tracking in phase 9 when normalization alone fails.
- [x] Compare escape counts and classifications against independent higher-precision CPU samples. Record error maps, disagreement counts, worst errors and transition behavior. FP64 reference plus FP32 differences does not guarantee FP64 accuracy per pixel.

**Exit** — demonstrate resolved detail at 10⁹ on the fixture. Keep this path experimental until the repair checks pass.

### 7. Repair unstable regions and accelerate long orbits

- [x] Detect cancellation near zero, non-finite arithmetic and early reference escape. After inline rebasing, try local references for affected regions. Bound retries and use a high-precision worker fallback for remaining samples. Surface incomplete regions if the budget is exhausted.
- [x] Test difficult boundary views, escaping centers and pans across reference changes. Apply the phase 1 numerical tolerances before enabling automatic selection.
- [x] Benchmark series approximation or bivariate linear approximation (BLA) for skipping validated iteration ranges. Fall back to individual steps outside validity bounds. Compare with skipping disabled.

**Exit** — no unresolved glitches silently enter the final cache. Document accuracy, repair cost and crossover points before enabling optimizations.

### 8. Evaluate tile caching and prefetch

- [x] Compare the strip cache with a persistent history of 128² and 256² tiles. Phase 2 work tiles are temporary scheduling units. Use stable grid origins and bounded eviction. Benchmark backtracking and repeated visits. Try an idle-only 256-pixel border (~44.4 MiB total for one 4K field with border).
- [x] Enforce a device-aware byte budget including live textures, previews, orbit buffers and optional continuation state. Stop prefetch on interaction or memory pressure.

**Exit** — enable only if measured latency improves within budget. Retain the simpler path otherwise.

### 9. Extend beyond FP64

- [x] Introduce arbitrary-precision coordinates and scale before JavaScript Number loses input or pan increments. Audit numeric inputs, inverse zoom display and calcIterations() for truncation, overflow and underflow. Preserve decimal input strings and the existing interaction formulas. Avoid deriving deep state from rounded display values.
- [x] Select WASM precision from pixel pitch plus guard bits and verify by repeating with higher precision. Evaluate a multiprecision library for size, licensing and speed.
- [x] Rescale GPU differences with separate exponents before FP32 underflow. Test extreme scales against an independent oracle. Bound iteration, memory and time costs and report practical limits.

**Exit** — demonstrate distinct adjacent samples beyond direct FP64 reach and stable navigation across precision transitions. Publish measured limits for tested scenes.

## Design review decisions

AGY reviewed the initial draft with Gemini 4 Neon (High) on 2026-12-17. This was a design review without hardware measurements.

- Adopt stable references, early work tiling, bounded submissions, explicit sample validity and inline rebasing. Keep persistent offscreen caching conditional on measurements.
- Keep Rust/WASM in phase 5 despite the suggestion to defer it. Use the same worker protocol for a JavaScript comparison. Measure performance before attributing a speedup to WASM.
- Use measured precision margins. At width 3840 and s = 10⁻¹² the pixel pitch near X = −0.74 spans only about 2.35 FP64 spacings. This leaves little room for rounding during navigation.

## Validation and release

- [x] Cover coordinate transforms, shift alignment, cache invalidation, scheduler generations and orbit messages in Vitest. Run browser GPU tests separately for storage limits, missing timestamp queries, subnormal handling, device loss mid-chunk and rapid backend switches during active jobs.
- [x] Run npm run lint and review its automatic edits, then npm run test and npm run build. Verify the production base path and generated WASM and worker assets.
- [x] In dev and preview verify initial render, switching, WebGL2 fallback, wheel, mouse, touch, palettes, inversion, resize, reset and manual inputs. Exercise unavailable WebGPU, worker failure and device loss.
- [x] Save the previous working build and configuration before local rollout. Verify the new build and rollback path. Rebuild docs/ only for release work. Never hand-edit generated assets.

Implementation notes — Incomplete tile batches are discarded as a generation instead of carrying their validity mask forward. Only a complete texture can become a reuse source. The direct path, tile history, idle prefetch, cross-frame continuation and linear series shortcut are available for comparison. The production defaults follow the benchmark results.

Technical background — [Deep zoom theory and practice](https://mathr.co.uk/blog/2021-05-14_deep_zoom_theory_and_practice.html).

### Post-review motion adjustment

On iPad the old-field preview could expose dark borders and alternate between sampling grids. Gesture frames now use one complete, current-camera preview per update. Native refinement follows 140 ms after the last input. A remaining finger continues from its actual position when a pinch ends. See [motion checks and the AGY review follow-up](../bench/README.md#motion-and-final-review).
