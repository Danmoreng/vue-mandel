import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { kernel } from "./kernel";
import { camera, precision, prefix } from "./math";
import { referenceWorker } from "./client";
import { useStore } from "../store/store";
import { setActivePinia, createPinia } from "pinia";
import { pan, step, logScale } from "./navigation";
import { snapshot } from "../renderers/frame";
import { shift } from "../renderers/webgpu/grid";
async function create() {
  const bytes = readFileSync(new URL("./mandel.wasm", import.meta.url));
  return kernel((await WebAssembly.instantiate(bytes)).instance.exports);
}
const s = {
  renderWidth: 512,
  renderHeight: 256,
  zoomCenter: [-1, 0],
  zoomSize: 1e-8,
  maxIterations: 20,
  mode: "FP64",
};
const tick = async () => {};
it("retains a prefix and separates local references from navigation", async () => {
  const k = await create(),
    a = await k.orbit(s, tick);
  expect([...a.data.slice(0, 6)]).toEqual([0, 0, -1, 0, 0, 0]);
  const b = await k.orbit(
    { ...s, zoomCenter: [-1 + 1e-9, 0], maxIterations: 4200 },
    tick
  );
  expect(b.hit).toBe(true);
  expect(b.ref).toBe(a.ref);
  expect(b.offset[0]).toBeCloseTo(1e-9, 16);
  expect(b.data.length).toBe(8402);
  const c = await k.orbit({ ...s, local: [0.2, 0] }, tick);
  expect(c.ref).not.toBe(a.ref);
  expect((await k.orbit(s, tick)).ref).toBe(a.ref);
  const d = await k.orbit({ ...s, zoomCenter: [2, 0] }, tick);
  expect(d.escaped).toBe(true);
  expect(d.data.length).toBe(6);
});
it("checks fixed-point answers again with more guard bits", async () => {
  const k = await create();
  for (const scale of ["1e-12", "1e-50", "1e-400", "1e-1000"]) {
    const state = {
      ...s,
      mode: "Multi",
      exact: { x: "-2", y: "0", s: scale },
      maxIterations: 3000,
    };
    const a = await k.repair(state, [0, 511], tick);
    const b = await k.repair({ ...state, guard: 64 }, [0, 511], tick);
    expect(a).toEqual(b);
    expect(a[0]).toBe(1);
    expect(a[1]).toBeGreaterThan(2);
    expect((await k.orbit(state, tick)).bits).toBe(camera(state).bits);
  }
});
it("keeps subnormal pans and steps in the camera without snapping", () => {
  setActivePinia(createPinia());
  const a = useStore();
  Object.assign(a, {
    renderWidth: 1024,
    renderHeight: 512,
    clientWidth: 1024,
    clientHeight: 512,
  });
  a.setZoomCenter(0, "-0.12345678901234567890123456789");
  a.setZoomSizeInverted("1e400");
  const before = snapshot(a);
  pan(a, 1, 1);
  expect(shift(before, snapshot(a))).toEqual([1, -1]);
  expect(a.zoomCenter[0]).toBe(before.zoomCenter[0]);
  expect(a.exact.x).not.toBe(before.exact.x);
  step(a, 1);
  step(a, -1);
  expect(a.exact.s).toBe("9.9e-401");
  expect(logScale(a.exact.s)).toBeCloseTo(Math.log(0.99) - 400 * Math.LN10, 9);
  a.setZoomSizeInverted("1e1000");
  step(a, 1);
  expect(a.inputMessage).toContain("1e1000");
  expect(a.maxIterations).toBe(92103);
  a.resetView();
  expect(a.exact).toBeNull();
});
it("switches with hysteresis and only skips safe series terms", () => {
  expect(precision({ ...s, zoomSize: 0.0007 }, "FP32")).toBe("FP32");
  expect(precision({ ...s, zoomSize: 0.0007 }, "FP64")).toBe("FP64");
  expect(precision({ ...s, zoomSize: 1e-12 })).toBe("Multi");
  const data = new Float64Array(200);
  expect(prefix(data, 1e-12)[2]).toBeGreaterThan(0);
  data[4] = 2;
  expect(prefix(data, 1e-12)[2]).toBe(0);
});
it("drops canceled worker replies", async () => {
  let instance;
  vi.stubGlobal(
    "Worker",
    class {
      constructor() {
        instance = this;
      }
      postMessage() {}
      terminate() {}
    }
  );
  const c = referenceWorker();
  const one = c.request(s),
    two = c.request(s);
  instance.onmessage({ data: { id: 1 } });
  instance.onmessage({ data: { id: 3, hit: true } });
  expect(await one).toBe(null);
  expect((await two).hit).toBe(true);
  c.dispose();
  vi.unstubAllGlobals();
});
