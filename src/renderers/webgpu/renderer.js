/* global GPUBufferUsage, GPUTextureUsage, GPUMapMode, BigUint64Array, globalThis */
import { history } from "./history";
import common from "./mandelbrot.wgsl?raw";
import { referenceWorker } from "../../deepzoom/client";
import { precision, MAX_STEPS } from "../../deepzoom/math";
import perturb from "./perturb.wgsl?raw";
import compute from "./compute.wgsl?raw";
import display from "./display.wgsl?raw";
import { getColorCode } from "../types";
import { batches, regions, shift, transform } from "./grid";
import { createWebGPURenderer as direct } from "./direct";

const CHUNK = 4096;
const ACTIVE = 512 * 512;
const params = new URLSearchParams(globalThis.location?.search);
export function createWebGPURenderer() {
  if (params.has("direct")) return direct();
  let device, context, kernel, palette, uniform, screen, states;
  const worker = referenceWorker();
  let orbit, exponents, faults, report, scaledKernel, reference, activeKernel;
  const faultsSize = 4 * 1025;
  let tiles, idle;
  let field, spare, cache, preview, stamp, resolve, read;
  let generation = 0,
    dead = false,
    gpuName = "",
    tail = Promise.resolve();
  let gesture = 0,
    motionScale = 1,
    lastMotion = false,
    orbitView = null;
  const tile = params.get("tile") === "128" ? 128 : 64;
  const interior = !params.has("noInterior");
  // Experimental continuation is restricted to a single scratch batch.
  const retain = params.has("retain") && !params.has("history");
  let saved = null;
  function buffer(size, usage) {
    return device.createBuffer({ size, usage });
  }
  async function init(canvas, onError = console.error) {
    const adapter = await navigator.gpu?.requestAdapter({
      powerPreference: "high-performance",
    });
    if (!adapter) throw Error("No WebGPU adapter");
    const timed =
      params.has("timing") && adapter.features.has("timestamp-query");
    device = await adapter.requestDevice({
      requiredFeatures: timed ? ["timestamp-query"] : [],
    });
    device.lost.then((info) => {
      if (!dead) onError(Error(info.message || "GPU device lost"));
    });
    device.onuncapturederror = (e) => {
      if (!dead) onError(e.error);
    };
    const format = navigator.gpu.getPreferredCanvasFormat();
    context = canvas.getContext("webgpu");
    context.configure({ device, format, alphaMode: "premultiplied" });
    if (
      device.limits.maxStorageBufferBindingSize < ACTIVE * 16 ||
      device.limits.maxStorageBuffersPerShaderStage < 4
    )
      throw Error("Insufficient WebGPU storage limits");
    const U = GPUBufferUsage;
    uniform = buffer(112, U.UNIFORM | U.COPY_DST);
    screen = buffer(32, U.UNIFORM | U.COPY_DST);
    states = buffer(ACTIVE * 16, U.STORAGE);
    exponents = buffer(ACTIVE * 4, U.STORAGE);
    orbit = buffer(8 * (MAX_STEPS + 1), U.STORAGE | U.COPY_DST);
    faults = buffer(faultsSize, U.STORAGE | U.COPY_SRC | U.COPY_DST);
    report = buffer(faultsSize, U.COPY_DST | U.MAP_READ);
    if (timed) {
      stamp = device.createQuerySet({ type: "timestamp", count: 2 });
      resolve = buffer(256, U.QUERY_RESOLVE | U.COPY_SRC);
      read = buffer(16, U.COPY_DST | U.MAP_READ);
    }
    const module = device.createShaderModule({ code: common + display });
    palette = await device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vertexMain" },
      fragment: { module, entryPoint: "display", targets: [{ format }] },
    });
    const shader = device.createShaderModule({ code: compute + perturb });
    const pipeline = (scaled) =>
      device.createComputePipelineAsync({
        layout: "auto",
        compute: {
          module: shader,
          entryPoint: "compute",
          constants: { scaled },
        },
      });
    kernel = await pipeline(false);
    scaledKernel = () => pipeline(true);
    gpuName =
      adapter.info.description ||
      [adapter.info.vendor, adapter.info.architecture].join(" ");
    return { gpuName };
  }
  function texture(w, h) {
    const T = GPUTextureUsage;
    return device.createTexture({
      size: [w, h],
      format: "r32uint",
      usage: T.STORAGE_BINDING | T.COPY_DST | T.COPY_SRC | T.TEXTURE_BINDING,
    });
  }
  function allocate(w, h) {
    if (field?.width === w && field.height === h) return;
    const budget = Math.min(device.limits.maxBufferSize, 384 * 1024 ** 2);
    const base = w * h * 10 + ACTIVE * 20 + orbit.size + 2 * faultsSize + 1024;
    tiles?.destroy();
    tiles = null;
    if (
      params.has("history") &&
      base + 65 * 1024 ** 2 < budget &&
      device.limits.maxTextureDimension2D >= 4096
    )
      tiles = history(
        device,
        texture,
        params.get("history") === "128" ? 128 : 256
      );
    if (Math.max(w, h) > device.limits.maxTextureDimension2D || base > budget)
      throw Error("WebGPU viewport exceeds memory budget");
    field?.destroy();
    spare?.destroy();
    preview?.destroy();
    preview = null;
    cache = null;
    field = texture(w, h);
    spare = texture(w, h);
  }
  function bind(pipe, resources) {
    return device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: resources.map((resource, binding) => ({ binding, resource })),
    });
  }
  async function present(s, image, [dx, dy, k] = [0, 0, 1]) {
    const w = s.renderWidth,
      h = s.renderHeight;
    device.queue.writeBuffer(
      screen,
      0,
      new Float32Array([
        w,
        h,
        dx / w,
        dy / h,
        k,
        s.maxIterations,
        getColorCode(s),
        0,
      ])
    );
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: [0, 0, 0, 1],
        },
      ],
    });
    pass.setPipeline(palette);
    pass.setBindGroup(
      0,
      bind(palette, [{ buffer: screen }, image.createView()])
    );
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
  }
  async function checkFaults(s, stats, current, retry = true) {
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(faults, 0, report, 0, faultsSize);
    device.queue.submit([enc.finish()]);
    await report.mapAsync(GPUMapMode.READ);
    const values = new Uint32Array(report.getMappedRange()).slice();
    report.unmap();
    if (!values[0] || !current()) return;
    // Concentrated faults often share a bad reference. Retry a small local
    // region once before paying for individual multiprecision evaluations.
    if (retry && values[0] >= 8 && values[0] <= 1024) {
      const bad = values.slice(1, 1 + values[0]);
      const xs = Array.from(bad, (v) => v % s.renderWidth),
        ys = Array.from(bad, (v) => Math.floor(v / s.renderWidth));
      const x = Math.min(...xs),
        y = Math.min(...ys),
        w = Math.max(...xs) - x + 1,
        h = Math.max(...ys) - y + 1;
      if (w * h <= 128 * 128) {
        const local = [
          (x + w / 2) / s.renderWidth - 0.5,
          (s.renderHeight / 2 - y - h / 2) / s.renderWidth,
        ];
        reference = await worker.request({ ...s, local, skip: false });
        if (!current()) return;
        stats.localArea = w * h;
        stats.workerMs += reference.workerMs;
        orbitView = null;
        device.queue.writeBuffer(orbit, 0, reference.data);
        device.queue.writeBuffer(faults, 0, new Uint32Array([0]));
        const anchor = {
          center: s.zoomCenter,
          offset: [0, 0],
          relative: reference.offset,
          series: reference.series,
        };
        for (let start = 0; start < s.maxIterations; start += CHUNK) {
          await dispatch(s, spare, anchor, [x, y, w, h], start, false, stats);
          if (!current()) return;
        }
        return checkFaults(s, stats, current, false);
      }
    }
    const indices = values.slice(
      1,
      1 +
        Math.min(values[0], Math.max(1, Math.floor(4000000 / s.maxIterations)))
    );
    const answer = await worker.request(s, indices);
    if (!answer || !current()) return;
    stats.repaired = indices.length;
    stats.incomplete = values[0] - indices.length;
    stats.workerMs += answer.workerMs;
    indices.forEach((v, i) =>
      device.queue.writeTexture(
        {
          texture: spare,
          origin: [v % s.renderWidth, Math.floor(v / s.renderWidth)],
        },
        new Uint32Array([answer.results[i]]),
        {},
        [1, 1]
      )
    );
  }
  async function dispatch(
    s,
    image,
    anchor,
    rect,
    start,
    extend,
    stats,
    border = false,
    finish = false,
    save = false
  ) {
    const [x, y, w, h] = rect;
    const end = Math.min(start + CHUNK, s.maxIterations);
    device.queue.writeBuffer(
      uniform,
      0,
      new Float32Array([
        s.renderWidth,
        s.renderHeight,
        ...anchor.center,
        reference?.size ?? s.zoomSize,
        s.maxIterations,
        start,
        end,
        x,
        y,
        w,
        h,
        ...anchor.offset,
        +extend,
        +interior,
        ...anchor.relative,
        reference ? reference.data.length / 2 : 0,
        reference?.power ?? 0,
        ...anchor.series,
        0,
        ...(reference?.tip ?? [0, 0]),
        +border,
        +save,
      ])
    );
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass(
      stamp
        ? {
            timestampWrites: {
              querySet: stamp,
              beginningOfPassWriteIndex: 0,
              endOfPassWriteIndex: 1,
            },
          }
        : {}
    );
    pass.setPipeline(activeKernel);
    pass.setBindGroup(
      0,
      bind(activeKernel, [
        { buffer: uniform },
        field.createView(),
        image.createView(),
        { buffer: states },
        { buffer: orbit },
        { buffer: faults },
        { buffer: exponents },
      ])
    );
    pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8));
    pass.end();
    if (stamp) {
      encoder.resolveQuerySet(stamp, 0, 2, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 16);
    }
    device.queue.submit([encoder.finish()]);
    if (stamp) {
      await read.mapAsync(GPUMapMode.READ);
      const t = new BigUint64Array(read.getMappedRange());
      stats.gpuMs += Number(t[1] - t[0]) / 1e6;
      read.unmap();
    } else if (!finish) await device.queue.onSubmittedWorkDone();
  }
  async function run(s, id, notify, moving) {
    if (dead || generation !== id) return;
    // Finish one in-flight gesture frame, drop superseded queued ones.
    // The serial queue prevents an older view from replacing a newer one.
    const epoch = gesture;
    const current = () =>
      !dead && (generation === id || (moving && epoch === gesture));
    const w = s.renderWidth,
      h = s.renderHeight,
      t = performance.now();
    if (
      !Number.isInteger(s.maxIterations) ||
      s.maxIterations < 1 ||
      s.maxIterations > MAX_STEPS
    )
      throw Error("Invalid WebGPU iteration limit");
    if (w < 1 || h < 1) return;
    allocate(w, h);
    const stats = {
      mode: precision(s, cache?.mode),
      computed: 0,
      reused: 0,
      bytes: 8 * w * h + ACTIVE * 20 + 144 + orbit.size + 2 * faultsSize,
      gpuMs: stamp ? 0 : null,
    };
    if (tiles) stats.bytes += 65 * 1024 ** 2;
    if (preview) stats.bytes += 4 * preview.width * preview.height;
    if (stamp) stats.bytes += 272;
    s.mode = stats.mode;
    s.skip = params.has("series");
    s.algorithm = interior;
    if (
      !moving &&
      !s.full &&
      cache &&
      s.mode === cache.mode &&
      s.maxIterations <= cache.limit &&
      s.zoomSize === cache.zoomSize &&
      s.zoomCenter.every((v, i) => v === cache.zoomCenter[i]) &&
      JSON.stringify(s.exact) === JSON.stringify(cache.exact)
    ) {
      await present(s, field);
      return current()
        ? {
            ...stats,
            bits: cache.bits,
            reused: w * h,
            elapsed: performance.now() - t,
          }
        : undefined;
    }
    // A translated or zoomed-out old image has holes. Only reuse it for
    // a fully covered zoom-in when no live gesture is in progress.
    if (!moving && !lastMotion && cache && !s.full && !s.afterMotion) {
      const tr = transform(cache, s);
      if (tr[2] >= 0.25 && tr[2] < 1 && tr[0] === 0 && tr[1] === 0) {
        await present(s, field, tr);
        notify?.();
        if (!current()) return;
      }
    }
    reference = null;
    activeKernel = kernel;
    if (s.mode !== "FP32") {
      const before = performance.now();
      const tr =
        moving &&
        orbitView &&
        orbitView.mode === s.mode &&
        orbitView.renderWidth === w &&
        orbitView.renderHeight === h &&
        orbitView.maxIterations >= s.maxIterations &&
        transform(orbitView, s);
      const live =
        tr &&
        tr[2] >= 0.5 &&
        tr[2] <= 2 &&
        Math.abs(tr[0]) < w &&
        Math.abs(tr[1]) < h;
      if (live) {
        const prev = orbitView.orbit;
        reference = {
          ...prev,
          hit: true,
          workerMs: 0,
          series: [0, 0, 0],
          size: prev.size * tr[2],
          offset: [
            prev.offset[0] + (tr[0] / w) * prev.size,
            prev.offset[1] - (tr[1] / w) * prev.size,
          ],
        };
      } else {
        reference = await worker.request(s);
      }
      if (!current()) return;
      if (reference.power) {
        if (typeof scaledKernel === "function")
          scaledKernel = await scaledKernel();
        activeKernel = scaledKernel;
        if (!current()) return;
      }
      s.bits = reference.bits;
      s.ref = reference.ref;
      Object.assign(stats, {
        bits: reference.bits,
        workerMs: reference.workerMs,
        orbitMs: performance.now() - before,
        orbitHit: reference.hit,
        packingError: reference.packingError,
        skipped: reference.series[2],
      });
      if (!live) {
        device.queue.writeBuffer(orbit, 0, reference.data);
        orbitView = { ...s, orbit: reference };
      }
    }
    let delta = shift(cache, s);
    if (
      delta &&
      ((cache.anchor.series[2] && delta.some((v) => v !== 0)) ||
        cache.anchor.offset.some(
          (v, i) => Math.abs(v + delta[i]) > 4 * Math.max(w, h)
        ))
    )
      delta = null;
    const same = !s.full && delta && delta.every((v) => v === 0);
    const extend = same && s.maxIterations > cache.limit;
    if (!moving && same && !extend) {
      await present(s, field);
      return current()
        ? { ...stats, reused: w * h, elapsed: performance.now() - t }
        : undefined;
    }
    const anchor = delta
      ? {
          ...cache.anchor,
          offset: delta.map((d, i) => d + cache.anchor.offset[i]),
        }
      : {
          center: s.zoomCenter,
          offset: [0, 0],
          relative: reference?.offset ?? [0, 0],
          series: reference?.series ?? [0, 0, 0],
        };
    const reuse = !s.full && delta && s.maxIterations <= cache.limit;
    if (moving) {
      // Keep exactly one full-coverage sampling grid throughout the gesture.
      // Scale only the temporary texture, never the camera or aspect ratio.
      const scale = motionScale;
      const pw = Math.ceil(w / scale),
        ph = Math.ceil(h / scale);
      if (preview?.width !== pw || preview.height !== ph) {
        preview?.destroy();
        preview = texture(pw, ph);
      }
      const view = { ...s, maxIterations: Math.min(s.maxIterations, CHUNK) };
      const liveAnchor = {
        center: s.zoomCenter,
        offset: [0, 0],
        relative: reference?.offset ?? [0, 0],
        series: reference?.series ?? [0, 0, 0],
      };
      await dispatch(
        view,
        preview,
        liveAnchor,
        [0, 0, pw, ph],
        0,
        false,
        stats,
        false,
        true
      );
      if (!current()) return;
      await present(view, preview);
      notify?.();
      const elapsed = performance.now() - t;
      if (elapsed > 25 && motionScale < 4) motionScale *= 2;
      return;
    }
    if (reference) device.queue.writeBuffer(faults, 0, new Uint32Array([0]));
    if (!reuse || cache.limit !== s.maxIterations) tiles?.clear();
    let { copy, dirty } = regions(w, h, reuse ? delta : null);
    if (copy) {
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToTexture(
        { texture: field, origin: copy.source },
        { texture: spare, origin: copy.target },
        copy.size
      );
      stats.reused = copy.size[0] * copy.size[1];
      if (tiles)
        dirty = tiles.restore(encoder, spare, anchor.offset, dirty, stats);
      device.queue.submit([encoder.finish()]);
    }
    // Only complete generations become cache sources. Partially filled targets are discarded.
    const budget =
      s.maxIterations > CHUNK
        ? ACTIVE
        : Math.max(
            ACTIVE,
            Math.floor((reference ? 5500000000 : 3600000000) / s.maxIterations)
          );
    const jobs = dirty.flatMap((region) =>
      Array.from(batches(region, tile, budget))
    );
    const save =
      retain &&
      !reference &&
      jobs.length === 1 &&
      w * h <= ACTIVE &&
      !reuse &&
      jobs[0][2] * jobs[0][3] === w * h;
    const begin = save && extend && saved === cache ? cache.limit : 0;
    saved = null;
    if (begin) stats.resumed = begin;
    for (const rect of jobs) {
      stats.computed += rect[2] * rect[3];
      for (let start = begin; start < s.maxIterations; start += CHUNK) {
        const finish = rect === jobs.at(-1) && start + CHUNK >= s.maxIterations;
        await dispatch(
          s,
          spare,
          anchor,
          rect,
          start,
          extend,
          stats,
          false,
          finish,
          save
        );
        if (!current()) return;
      }
    }
    if (reference) await checkFaults(s, stats, current);
    if (!current()) return;
    if (stats.incomplete) {
      await present(s, spare);
      return { ...stats, elapsed: performance.now() - t };
    }
    [field, spare] = [spare, field];
    cache = { ...s, anchor, limit: s.maxIterations };
    if (save) saved = cache;
    if (tiles && !reference) {
      tiles.capture(field, anchor.offset);
      if (params.has("prefetch") && s.maxIterations <= CHUNK) {
        idle = setTimeout(() => {
          if (!current()) return;
          tail = tail
            .then(() =>
              tiles.prefetch(field, anchor.offset, current, (image, offset) =>
                dispatch(
                  s,
                  image,
                  { ...anchor, offset },
                  [0, 0, image.width, image.height],
                  0,
                  false,
                  { gpuMs: 0 },
                  true
                )
              )
            )
            .catch(() => tiles?.clear());
        }, 150);
      }
    }
    await present(s, field);
    if (!current()) return;

    return { ...stats, elapsed: performance.now() - t };
  }
  function render(s, notify) {
    clearTimeout(idle);
    const moving = !!s.motion;
    const afterMotion = lastMotion && !moving;
    if (!moving || !lastMotion) {
      gesture++;
      worker.cancel();
    }
    if (moving && !lastMotion) {
      const samples = s.renderWidth * s.renderHeight;
      motionScale =
        samples * Math.min(4096, s.maxIterations) > 5e9
          ? 4
          : samples > 1500000 || s.maxIterations > 350
          ? 2
          : 1;
    }
    lastMotion = moving;
    const id = ++generation;
    const result = tail.then(() =>
      run({ ...s, afterMotion }, id, notify, moving)
    );
    tail = result.catch(() => {});
    return result;
  }
  async function readback() {
    const pitch = Math.ceil(field.width / 64) * 256;
    const out = buffer(
      pitch * field.height,
      GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
    );
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer(
      { texture: field },
      { buffer: out, bytesPerRow: pitch },
      [field.width, field.height]
    );
    device.queue.submit([enc.finish()]);
    await out.mapAsync(GPUMapMode.READ);
    const src = new Uint32Array(out.getMappedRange()),
      result = new Uint32Array(field.width * field.height);
    for (let y = 0; y < field.height; y++)
      result.set(
        src.subarray((y * pitch) / 4, (y * pitch) / 4 + field.width),
        y * field.width
      );
    out.destroy();
    return result;
  }
  function dispose() {
    dead = true;
    clearTimeout(idle);
    tiles?.destroy();
    generation++;

    worker.dispose();
    field?.destroy();
    spare?.destroy();
    preview?.destroy();
    context?.unconfigure();
    device?.destroy();
  }
  return {
    init,
    render,
    dispose,
    readback,
    resize() {
      lastMotion = false;
      gesture++;
      worker.cancel();
      generation++;
    },
    getInfo: () => ({ gpuName }),
  };
}
