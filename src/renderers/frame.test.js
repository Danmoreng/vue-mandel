import { it, expect, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useStore } from "@/store/store";
import { useCanvasInteractions } from "@/composables/useCanvasInteractions";
import { point, scheduler, snapshot } from "./frame";

it.each([
  [801, 601, 1.25],
  [457, 917, 1.5],
  [1920, 1080, 2],
])("preserves mapping %i x %i DPR %f", (w, h, d) => {
  setActivePinia(createPinia());
  const s = useStore();
  Object.assign(s, {
    clientWidth: w,
    clientHeight: h,
    renderWidth: Math.floor(w * d),
    renderHeight: Math.floor(h * d),
    zoomCenter: [-0.75, 0.2],
  });
  const actions = useCanvasInteractions(s),
    prev = snapshot(s);
  actions.handleMouseDown({ x: 10, y: 15 });
  actions.handleMouseMove({ x: 17, y: 17 });
  expect(s.zoomCenter).toEqual([-0.75 - (7 / w) * 5, 0.2 + (2 / h) * 5]);
  const touch = (x, y) => ({ touches: [{ clientX: x, clientY: y }] });
  actions.handleTouchStart(touch(17, 17));
  actions.handleTouchMove(touch(10, 15));
  expect(s.zoomCenter[0]).toBeCloseTo(-0.75, 14);
  actions.handleWheel({ deltaY: -5 });
  expect(s.zoomSize).toBe(4.5);
  actions.handleTouchStart({
    touches: [...touch(0, 0).touches, ...touch(4, 0).touches],
  });
  actions.handleTouchMove({
    touches: [...touch(0, 0).touches, ...touch(3, 0).touches],
  });
  expect(s.zoomSize).toBe(4.95);
  expect(point(prev, 0, 0)[1]).toBeCloseTo(
    ((0.2 + (0.5 - 0.5 / prev.renderHeight) * 5) * prev.renderHeight) /
      prev.renderWidth,
    13
  );
  s.renderHeight += 100;
  expect(
    point(s, (s.renderWidth - 1) / 2, (s.renderHeight - 1) / 2)[1]
  ).toBeCloseTo((0.2 * s.renderHeight) / s.renderWidth, 14);
});
it("coalesces requests and cancels pending frames", () => {
  const raf = vi.fn(() => 42),
    cancel = vi.fn(),
    draw = vi.fn();
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const f = scheduler(draw);
  f.request();
  f.request();
  expect(raf).toHaveBeenCalledTimes(1);
  raf.mock.calls[0][0]();
  expect(draw).toHaveBeenCalledOnce();
  f.request();
  f.cancel();
  expect(cancel).toHaveBeenCalledWith(42);
  vi.unstubAllGlobals();
});
it("continues pan from the remaining finger when a pinch ends", () => {
  setActivePinia(createPinia());
  const s = useStore(),
    handler = useCanvasInteractions(s);
  const one = { clientX: 104, clientY: 120 };
  handler.handleTouchStart({ touches: [one, { clientX: 200, clientY: 200 }] });
  handler.handleTouchEnd({ touches: [one] });
  handler.handleTouchMove({ touches: [{ clientX: 106, clientY: 120 }] });
  expect(s.zoomCenter).toEqual([-0.05, 0]);
});
