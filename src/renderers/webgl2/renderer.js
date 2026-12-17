import vertex from "@/webgl/VertexShader.vert?raw";
import fallback from "@/webgl/FragmentShader.frag?raw";
import palettes from "@/webgl/Palettes.glsl?raw";
import escapeSource from "@/webgl/Escape.frag?raw";
import displaySource from "@/webgl/Display.frag?raw";
import faultSource from "@/webgl/Faults.frag?raw";
import { createProgram } from "./program";
import {
  decodeFaults,
  readWords,
  release,
  target,
  texture,
  waitForGPU,
} from "./targets";
import { getColorCode } from "../types";
import { referenceWorker } from "../../deepzoom/client";
import { MAX_STEPS, precision } from "../../deepzoom/math";
import { initialMotionScale, liveReference } from "../../deepzoom/motion";

const CHUNK = 4096;
const ORBIT_WIDTH = 1024;
const BATCH = 262144;

function program(gl, source) {
  const handle = createProgram(
    gl,
    vertex,
    source.replace("// PALETTES", palettes)
  );
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(handle, i);
    u[name.slice(2)] = gl.getUniformLocation(handle, name);
  }
  return { handle, u };
}

export function createWebGL2Renderer() {
  let gl, canvas, vertices, escape, display, faults, legacy, worker;
  let field, orbit, mask, dummy, orbitView, reason;
  const scratch = [];
  let generation = 0,
    gesture = 0,
    moving = false,
    scale = 1,
    previousMode;
  let tail = Promise.resolve(),
    dead = false,
    lost = false,
    gpuName = "";
  let fail;
  const flags = new URLSearchParams(
    typeof window === "undefined" ? "" : window.location.search
  );
  function cancel() {
    generation++;
    gesture++;
    moving = false;
    worker?.cancel();
  }
  function onLost(event) {
    event.preventDefault();
    lost = true;
    cancel();
    fail(Error("WebGL2 context lost. Waiting for recovery."));
  }
  function onRestored() {
    if (dead) return;
    lost = false;
    // A restored context invalidates every program, buffer and texture.
    fail(Error("WebGL2 restored"), true);
  }
  function init(element, onError = console.error) {
    canvas = element;
    fail = onError;
    gl = canvas.getContext("webgl2", {
      powerPreference: "high-performance",
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) throw Error("WebGL2 is not supported in this browser.");
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    gpuName = gl.getParameter(gl.RENDERER) || "WebGL2";
    vertices = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    worker = referenceWorker();
    try {
      escape = program(gl, escapeSource);
      display = program(gl, displaySource);
      faults = program(gl, faultSource);
      dummy = texture(gl, gl.R32UI, 1, 1, 4);
      orbit = texture(
        gl,
        gl.RG32F,
        ORBIT_WIDTH,
        Math.ceil((MAX_STEPS + 1) / ORBIT_WIDTH),
        8
      );
    } catch (error) {
      reason = error.message;
    }
    return { gpuName };
  }
  function use(p) {
    gl.useProgram(p.handle);
    return p.u;
  }
  function bind(unit, t) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t.handle);
  }
  function draw(fb, x, y, w, h) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(x, y, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function legacyDraw(s, error) {
    legacy ??= program(gl, fallback);
    const u = use(legacy);
    gl.uniform1f(u.width, s.renderWidth);
    gl.uniform1f(u.height, s.renderHeight);
    gl.uniform2fv(u.zoomCenter, s.zoomCenter);
    gl.uniform1f(u.zoomSize, s.zoomSize);
    gl.uniform1i(u.maxIterations, Math.min(10000, s.maxIterations));
    gl.uniform1i(u.colorMap, getColorCode(s));
    draw(null, 0, 0, s.renderWidth, s.renderHeight);
    return {
      mode: "FP32",
      warning: error + " Using baseline FP32 (10,000 steps maximum).",
      bytes: 0,
      elapsed: 0,
    };
  }
  function allocate(w, h, n, deep) {
    if (!field || field.width !== w || field.height !== h) {
      for (const t of [field, mask, ...scratch]) release(gl, t);
      field = mask = null;
      scratch.length = 0;
      if (
        Math.max(w, h) > gl.getParameter(gl.MAX_TEXTURE_SIZE) ||
        w * h * 4 > 256 * 1024 ** 2
      )
        throw Error("WebGL2 viewport exceeds texture budget.");
      field = target(gl, w, h);
    }
    if (deep && !mask) mask = target(gl, Math.ceil(w / 8), Math.ceil(h / 4));
    if (n > CHUNK && !scratch.length) {
      const rows = Math.min(h, Math.max(1, Math.floor(BATCH / w)));
      scratch.push(target(gl, w, rows, true));
      if (n > CHUNK * 2) scratch.push(target(gl, w, rows, true));
    } else if (n > CHUNK * 2 && scratch.length === 1)
      scratch.push(target(gl, w, scratch[0].height, true));
  }
  function upload(r) {
    bind(0, orbit);
    const n = r.data.length / 2,
      rows = Math.floor(n / ORBIT_WIDTH);
    if (rows)
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        0,
        ORBIT_WIDTH,
        rows,
        gl.RG,
        gl.FLOAT,
        r.data
      );
    const left = n % ORBIT_WIDTH;
    if (left)
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        0,
        rows,
        left,
        1,
        gl.RG,
        gl.FLOAT,
        r.data,
        rows * ORBIT_WIDTH * 2
      );
  }
  async function calculate(s, r, w, h, current, area = [0, 0, w, h]) {
    const u = use(escape);
    bind(0, orbit);
    gl.uniform1i(u.orbit, 0);
    gl.uniform1i(u.previous, 1);
    gl.uniform2f(u.size, s.renderWidth, s.renderHeight);
    gl.uniform2f(u.raster, w, h);
    gl.uniform2fv(u.center, s.zoomCenter);
    gl.uniform1f(u.zoom, r?.size ?? s.zoomSize);
    gl.uniform1f(u.power, r?.power ?? 0);
    gl.uniform2fv(u.offset, r?.offset ?? [0, 0]);
    gl.uniform2fv(u.tip, r?.tip ?? [0, 0]);
    gl.uniform3fv(u.series, r?.series ?? [0, 0, 0]);
    gl.uniform1i(u.length, r ? r.data.length / 2 : 0);
    gl.uniform1i(u.limit, s.maxIterations);
    const [x, y, width, height] = area;
    const rows =
      s.maxIterations > CHUNK
        ? scratch[0].height
        : s.motion
        ? height
        : Math.max(1, Math.floor(3500000000 / s.maxIterations / width));
    for (let row = y; row < y + height; row += rows) {
      const count = Math.min(rows, y + height - row);
      gl.uniform1i(u.row, row);
      let prev = dummy;
      for (let start = 0; start < s.maxIterations; start += CHUNK) {
        const end = Math.min(start + CHUNK, s.maxIterations);
        const final = end === s.maxIterations;
        const output = final ? field : scratch[(start / CHUNK) % 2];
        bind(1, prev);
        gl.uniform1i(u.start, start);
        gl.uniform1i(u.end, end);
        gl.uniform1i(u.final, +final);
        draw(output.fb, x, final ? row : 0, width, count);
        prev = output;
        if (
          (!final || row + count < y + height) &&
          !(await waitForGPU(gl, current))
        )
          return;
      }
    }
  }
  function present(s, w, h) {
    const u = use(display);
    bind(0, field);
    gl.uniform1i(u.field, 0);
    gl.uniform2f(u.size, s.renderWidth, s.renderHeight);
    gl.uniform2f(u.raster, w, h);
    gl.uniform1i(u.limit, s.maxIterations);
    gl.uniform1i(u.colorMap, getColorCode(s));
    draw(null, 0, 0, s.renderWidth, s.renderHeight);
  }
  async function findFaults(w, h, current) {
    const u = use(faults);
    bind(0, field);
    gl.uniform1i(u.field, 0);
    gl.uniform2i(u.size, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, mask.fb);
    gl.clearBufferuiv(gl.COLOR, 0, new Uint32Array(4));
    const query = gl.createQuery();
    if (!query) throw Error("WebGL2 fault query unavailable");
    try {
      gl.beginQuery(gl.ANY_SAMPLES_PASSED, query);
      draw(mask.fb, 0, 0, mask.width, mask.height);
      gl.endQuery(gl.ANY_SAMPLES_PASSED);
      if (!(await waitForGPU(gl, current))) return null;
      const deadline = performance.now() + 10000;
      while (
        current() &&
        !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)
      ) {
        if (performance.now() > deadline)
          throw Error("WebGL2 fault query timed out");
        await new Promise((done) => setTimeout(done, 1));
      }
      if (!current() || !gl.getQueryParameter(query, gl.QUERY_RESULT))
        return null;
      return decodeFaults(readWords(gl, mask), w, h);
    } finally {
      gl.deleteQuery(query);
    }
  }
  async function repair(s, current, stats) {
    const { renderWidth: w, renderHeight: h } = s;
    let bad = await findFaults(w, h, current);
    if (!bad || !current()) return;
    if (bad.count >= 8 && bad.count <= 1024) {
      const xs = bad.indices.map((i) => i % w),
        ys = bad.indices.map((i) => Math.floor(i / w));
      const x = Math.min(...xs),
        y = Math.min(...ys),
        rw = Math.max(...xs) - x + 1,
        rh = Math.max(...ys) - y + 1;
      if (rw * rh <= 128 * 128) {
        const local = [(x + rw / 2 - w / 2) / w, (h / 2 - y - rh / 2) / w];
        const ref = await worker.request({ ...s, local, skip: false });
        if (!current()) return;
        stats.workerMs += ref.workerMs;
        orbitView = null;
        upload(ref);
        await calculate(s, ref, w, h, current, [x, h - y - rh, rw, rh]);
        if (!current()) return;
        bad = await findFaults(w, h, current);
        if (!bad || !current()) return;
      }
    }
    const list = bad.indices.slice(0, Math.floor(4000000 / s.maxIterations));
    const response = await worker.request(s, list);
    if (!current()) return;
    stats.workerMs += response.workerMs;
    stats.repaired = list.length;
    stats.incomplete = bad.count - list.length;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    bind(0, field);
    const values = new Uint32Array(response.results);
    list.forEach((v, i) =>
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        v % w,
        h - 1 - Math.floor(v / w),
        1,
        1,
        gl.RED_INTEGER,
        gl.UNSIGNED_INT,
        values,
        i
      )
    );
  }
  async function run(state, id, epoch, notify) {
    if (dead || lost || id !== generation) return;
    const current = () =>
      !dead &&
      !lost &&
      (generation === id || (state.motion && epoch === gesture));
    const t = performance.now();
    const { renderWidth: width, renderHeight: height } = state;
    if (width < 1 || height < 1) return;
    if (reason) return legacyDraw(state, reason);
    const divisor = state.motion ? scale : 1;
    const w = Math.ceil(width / divisor),
      h = Math.ceil(height / divisor);
    const mode = precision(state, previousMode);
    const s = {
      ...state,
      mode,
      skip: flags.has("series"),
      maxIterations: Math.min(
        state.maxIterations,
        state.motion ? CHUNK : MAX_STEPS
      ),
    };
    const stats = { mode, computed: w * h, reused: 0 };
    let r = null;
    if (mode !== "FP32") {
      const live = liveReference(orbitView, s);
      r = live ?? (await worker.request(s));
      if (!current()) return;
      if (!live) {
        upload(r);
        orbitView = { ...s, orbit: r };
      }
      Object.assign(stats, {
        bits: r.bits,
        orbitHit: r.hit,
        workerMs: r.workerMs,
        packingError: r.packingError,
        skipped: r.series[2],
      });
    }
    allocate(width, height, s.maxIterations, !!r && !state.motion);
    await calculate(s, r, w, h, current);
    if (!current()) return;
    if (r && !s.motion) await repair(s, current, stats);
    if (!current()) return;
    present(s, w, h);
    notify?.();
    if (!(await waitForGPU(gl, current))) return;
    previousMode = mode;
    stats.elapsed = performance.now() - t;
    stats.bytes = [field, mask, orbit, dummy, ...scratch].reduce(
      (sum, a) => sum + (a?.bytes ?? 0),
      0
    );
    if (state.motion) {
      if (stats.elapsed > 25 && scale < 4) scale *= 2;
      return;
    }
    return stats;
  }
  function render(s, notify) {
    if (!s.motion || !moving) cancel();
    if (s.motion && !moving) scale = initialMotionScale(s);
    moving = !!s.motion;
    const id = ++generation,
      epoch = gesture;
    const task = tail
      .then(() => run(s, id, epoch, notify))
      .catch((error) => {
        if (dead || lost || id !== generation) return;
        if (reason) throw error;
        return legacyDraw(s, error.message);
      });
    tail = task.catch(() => {});
    return task;
  }
  function readback() {
    const raw = readWords(gl, field),
      out = new Uint32Array(raw.length),
      w = field.width;
    for (let y = 0; y < field.height; y++)
      out.set(raw.subarray(y * w, y * w + w), (field.height - 1 - y) * w);
    return out;
  }
  function dispose() {
    dead = true;
    cancel();
    worker?.dispose();
    canvas?.removeEventListener("webglcontextlost", onLost);
    canvas?.removeEventListener("webglcontextrestored", onRestored);
    for (const p of [escape, display, faults, legacy])
      if (p) gl.deleteProgram(p.handle);
    for (const t of [field, mask, dummy, orbit, ...scratch]) release(gl, t);
    if (vertices) gl.deleteBuffer(vertices);
  }
  return {
    init,
    render,
    readback,
    resize: cancel,
    dispose,
    getInfo: () => ({ gpuName }),
  };
}
