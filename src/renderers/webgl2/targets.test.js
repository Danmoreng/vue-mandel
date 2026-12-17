import { it, expect } from "vitest";
import { decodeFaults } from "./targets";
import { initialMotionScale, liveReference } from "../../deepzoom/motion";

it("decodes high mask bits and bottom-up rows with odd edge sizes", () => {
  expect(
    decodeFaults([0x80000001, 0xffffffff, 0xffffffff, 0xffffffff], 9, 5)
  ).toEqual({
    count: 15,
    indices: [16, 36, 17, 26, 35, 44, 7, 6, 5, 4, 3, 2, 1, 0, 8],
  });
  const full = decodeFaults(new Uint32Array(64).fill(0xffffffff), 64, 32);
  expect(full.count).toBe(2048);
  expect(full.indices.length).toBe(1024);
});
it("reuses orbits only for nearby motion in the same precision mode", () => {
  const a = {
    mode: "Multi",
    zoomCenter: [-0.75, 0.2],
    renderWidth: 1920,
    renderHeight: 1080,
    zoomSize: 1e-12,
    maxIterations: 4000,
    exact: { x: "-.75", y: ".2", s: "1e-12" },
    orbit: { size: 1e-12, offset: [0, 0] },
  };
  const next = {
    ...a,
    motion: true,
    exact: { x: "-.7499999999999", y: ".1999999999999", s: "9e-13" },
  };
  expect(initialMotionScale(a)).toBe(4);
  const r = liveReference(a, next);
  expect(r.offset[0]).toBeCloseTo(1e-13, 24);
  expect(r.offset[1]).toBeCloseTo((-1e-13 * 1080) / 1920, 24);
  expect(r.size).toBeCloseTo(9e-13, 24);
  for (const diff of [
    { mode: "FP64" },
    { motion: false },
    { renderWidth: 1921 },
    { maxIterations: 5000 },
    { exact: { ...a.exact, s: "1e-14" } },
  ])
    expect(liveReference(a, { ...next, ...diff })).toBeNull();
});
