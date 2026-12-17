/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import { writeFileSync } from "node:fs";
const b = await launch(),
  runs = [];
try {
  for (const flags of ["noInterior", "noInterior&retain"]) {
    process.env.FLAGS = flags;
    const page = await harness(b);
    const data = await page.evaluate(async () => {
      const r = (
        await import("/src/renderers/webgpu/renderer.js")
      ).createWebGPURenderer();
      const c = document.querySelector("canvas");
      c.width = 512;
      c.height = 512;
      await r.init(c);
      const out = [];
      for (let i = 0; i < 6; i++) {
        const s = {
          renderWidth: 512,
          renderHeight: 512,
          zoomCenter: [-0.75 + i * 0.00001, 0.1],
          zoomSize: 0.25,
          colorMap: 0,
          maxIterations: 4096,
        };
        const a = await r.render(s);
        const m = await r.render({ ...s, maxIterations: 5000 });
        const values = await r.readback();
        out.push([
          a.elapsed,
          m.elapsed,
          m.resumed ?? 0,
          values.reduce((sum, v) => sum + v, 0),
        ]);
      }
      r.dispose();
      return out;
    });
    runs.push(data);
    console.log(flags, data.at(-1));
    await page.close();
  }
  if (runs[0].some((row, i) => row[3] !== runs[1][i][3]))
    throw Error("extension mismatch");
  writeFileSync("bench/results/continuation.json", JSON.stringify(runs));
} finally {
  await b.close();
}
