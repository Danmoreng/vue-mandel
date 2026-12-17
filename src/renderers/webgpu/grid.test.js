import { expect, it } from "vitest";
import { shift, regions, batches } from "./grid";
const a = {
  zoomCenter: [-0.75, 0.1],
  zoomSize: 0.125,
  renderWidth: 3840,
  renderHeight: 2160,
};
it("rejects fractional and incompatible grids", () => {
  for (const patch of [
    { zoomCenter: [-0.75 + (1.5 * 0.125) / 3840, 0.1] },
    { renderWidth: 123 },
    { mode: "high" },
    { ref: 1 },
    { zoomSize: 0.5 },
    { zoomCenter: [1, 0.1] },
  ])
    expect(shift(a, { ...a, ...patch })).toBeNull();
  expect(
    shift(a, { ...a, zoomCenter: [-0.75 + (100 * 0.125) / 3840, 0.1] })
  ).toEqual([100, 0]);
  expect(regions(3840, 2160, [100, 0]).dirty).toEqual([[3740, 0, 100, 2160]]);
});
it("covers diagonal moves once with clipped tiles", () => {
  for (const x of [-120, 0, 120])
    for (const y of [-20, 0, 20]) {
      const { copy, dirty } = regions(243, 151, [x, y]);
      const mask = new Uint8Array(243 * 151);
      for (const rect of [
        [copy.target.x, copy.target.y, ...copy.size],
        ...dirty,
      ]) {
        for (const [l, t, w, h] of batches(rect, 64, 4096)) {
          for (let i = 0; i < w; i++)
            for (let j = 0; j < h; j++) mask[(t + j) * 243 + l + i]++;
        }
      }
      expect(mask.every((v) => v === 1)).toBe(true);
    }
});
