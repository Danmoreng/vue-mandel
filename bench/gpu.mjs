/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import { writeFileSync } from "node:fs";
const b = await launch();
try {
  const page = await harness(b);
  const data = await page.evaluate(async () => {
    const { createWebGPURenderer } = await import(
      "/src/renderers/webgpu/renderer.js"
    );
    const c = document.querySelector("canvas");
    const r = createWebGPURenderer();
    const w = 512,
      h = 256;
    c.width = w;
    c.height = h;
    await r.init(c);
    const s = {
      renderWidth: w,
      renderHeight: h,
      zoomCenter: [-0.75, 0.125],
      zoomSize: 0.125,
      colorMap: 0,
      maxIterations: 300,
    };
    const require = (v, m) => {
      if (!v) throw Error(m);
    };
    const results = [];
    async function compare(view) {
      const stats = await r.render(view);
      const a = await r.readback();
      await r.render({ ...view, full: true });
      const copy = await r.readback();
      const count = a.reduce((n, x, i) => n + (x !== copy[i]), 0);
      require(count === 0, "Cache mismatch: " + count);
      results.push([stats.mode, stats.reused, stats.computed, count]);
      return stats;
    }
    await r.render(s);
    for (const i of [1, 2, 3, 4, 5, 0]) {
      const info = await r.render({
        ...s,
        colorMap: i & ~1,
        invertColorMap: i % 2,
      });
      require(info.computed === 0, "unexpected palette compute");
    }
    await compare({
      ...s,
      zoomCenter: [
        -0.75 + (s.zoomSize * 100) / w,
        0.125 + (s.zoomSize * 15) / h,
      ],
    });
    await compare(s);
    await compare({
      ...s,
      zoomCenter: [-0.75 + (s.zoomSize * 0.25) / w, 0.125],
    });
    await compare({ ...s, maxIterations: 40 });
    await compare({ ...s, maxIterations: 12001 });
    const deep = {
      ...s,
      zoomCenter: [-0.743643887037151, 0.13182590420533 * 2],
      zoomSize: 1e-9,
      maxIterations: 4000,
      exact: { x: "-0.743643887037151", y: "0.26365180841066", s: "1e-9" },
    };
    await r.render(deep);
    const moved = await compare({
      ...deep,
      zoomCenter: [deep.zoomCenter[0] + 1e-9 / 512, deep.zoomCenter[1]],
      exact: { ...deep.exact, x: "-0.743643887035197875" },
    });
    require(moved.computed === h, "deep pan cache miss");
    const obsolete = r.render({ ...s, maxIterations: 100000 });
    await new Promise((resolve) => setTimeout(resolve, 2));
    await Promise.all([
      r.render(deep),
      r.render({ ...s, zoomSize: 0.1125 }),
      r.render({ ...s, zoomSize: 0.10125 }),
      r.render(s),
    ]);
    require((await obsolete) === undefined, "stale reply");
    await compare(s);
    r.dispose();
    return results;
  });
  console.log(data);
  writeFileSync("bench/results/cache.json", JSON.stringify(data));
} finally {
  await b.close();
}
