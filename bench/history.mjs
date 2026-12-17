/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import { writeFileSync } from "node:fs";
const b = await launch(),
  results = [];
try {
  for (const flags of [
    "",
    "tile=128",
    "history=128",
    "history=256",
    "history=256&prefetch",
    "noInterior",
    "series",
  ]) {
    process.env.FLAGS = flags;
    const page = await harness(b);
    const data = await page.evaluate(async (flags) => {
      const { createWebGPURenderer } = await import(
        "/src/renderers/webgpu/renderer.js"
      );
      const c = document.querySelector("canvas");
      c.width = 1920;
      c.height = 1080;
      const r = createWebGPURenderer();
      await r.init(c);
      const state = {
        renderWidth: c.width,
        renderHeight: c.height,
        zoomSize: 0.125,
        colorMap: 0,
        maxIterations: 800,
      };
      const rows = [];
      for (const i of [0, 256, 512, 256, 0, 256, 512, 256, 0]) {
        if (flags.includes("prefetch"))
          await new Promise((done) => setTimeout(done, 450));
        const m = await r.render({
          ...state,
          zoomCenter: [-0.75 + (i * 0.125) / c.width, 0.1],
        });
        rows.push([i, m.computed, m.elapsed]);
      }
      const more = [];
      for (const scale of [0.2, 1e-12, 1e-12]) {
        const deep = scale < 0.01;
        const m = await r.render({
          ...state,
          zoomSize: scale,
          zoomCenter: deep
            ? [
                -0.743643887037151,
                (0.13182590420533 * 16) / 9 + ((more.length - 1) * scale) / 10,
              ]
            : [0, 0],
          maxIterations: deep ? 4000 : 1000,
        });
        more.push([m.skipped, m.elapsed]);
      }
      r.dispose();
      return { flags, rows, more };
    }, flags);
    results.push(data);
    console.log(
      flags,
      data.rows.slice(1).reduce((a, r) => a + r[2], 0) / 8,
      data.more
    );
    await page.close();
  }
  writeFileSync("bench/results/history.json", JSON.stringify(results, null, 2));
} finally {
  await b.close();
}
