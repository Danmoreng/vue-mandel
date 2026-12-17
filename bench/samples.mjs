/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
const b = await launch();
try {
  const page = await harness(b);
  const data = await page.evaluate(
    async ([software, webgl]) => {
      const { createWebGPURenderer } = await import(
        "/src/renderers/webgpu/renderer.js"
      );
      const c = document.querySelector("canvas");
      const r = webgl
        ? (
            await import("/src/renderers/webgl2/renderer.js")
          ).createWebGL2Renderer()
        : createWebGPURenderer();
      await r.init(c);
      const cases = [];
      for (const [w, h, x, y, z, n] of [
        [320, 180, -0.743643887037151, 0.13182590420533, 1e-9, 4000],
        [1920, 1080, -0.743643887037151, 0.13182590420533, 1e-9, 4000],
        [256, 192, -0.743643887037151, 0.13182590420533, 1e-12, 4500],
        [257, 257, -2, 0, 1e-50, 500],
        [259, 259, -2, 0, "1e-400", 1500],
        [65, 65, -0.1, 0.2, 1e-10, 12000],
        [131, 129, 0.45, 0.6, 1e-7, 400],
      ]) {
        if (software && w > 300) continue;
        c.width = w;
        c.height = h;
        const s = {
          renderWidth: w,
          renderHeight: h,
          zoomCenter: [x, (y * w) / h],
          zoomSize: Number(z),
          maxIterations: n,
          colorMap: 0,
          exact: { x: String(x), y: String((y * w) / h), s: String(z) },
        };
        const m = await r.render(s);
        if (m.warning || m.incomplete) throw Error(JSON.stringify(m));
        const a = await r.readback();
        const samples = [];
        for (let j = 0; j < 9; j++)
          for (let i = 0; i < 13; i++) {
            const l = Math.floor(((i + 0.5) * w) / 13),
              t = Math.floor(((j + 0.5) * h) / 9);
            samples.push([l, t, a[t * w + l]]);
          }
        cases.push({ s, m, samples, unique: new Set(a).size });
      }
      r.dispose();
      return cases;
    },
    [!!process.env.SOFTWARE, !!process.env.WEBGL]
  );
  console.log(
    data.map(({ m, unique }) => [m.mode, m.bits, m.skipped, m.repaired, unique])
  );
  const dir = process.env.RESULTS || "bench/results";
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + "/samples.json", JSON.stringify(data));
} finally {
  await b.close();
}
