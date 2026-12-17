/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import { writeFileSync } from "node:fs";
const b = await launch();
try {
  const page = await harness(b);
  const rows = await page.evaluate(async () => {
    const { referenceWorker } = await import("/src/deepzoom/client.js");
    const worker = referenceWorker();
    const result = [];
    for (let i = 0; i < 32; i++) {
      const a = -0.5 + i * 0.00001,
        b = 0.1,
        n = 4000;
      const start = performance.now();
      const o = await worker.request({
        mode: "FP64",
        renderWidth: 1920,
        renderHeight: 1080,
        zoomCenter: [a, (b * 16) / 9],
        zoomSize: 1e-8,
        maxIterations: n,
      });
      const end = performance.now();
      let x = 0,
        y = 0;
      const data = new Float32Array(2 * (n + 1));
      for (let j = 1; j <= n; j++) {
        const u = x * x - y * y + a;
        y = 2 * x * y + b;
        x = u;
        data[j * 2] = x;
        data[j * 2 + 1] = y;
      }
      const js = performance.now() - end;
      if (o.data.at(-1) !== data.at(-1)) throw Error("FP64 mismatch");
      result.push({
        workerTotal: end - start,
        worker: o.workerMs,
        compile: o.compileMs,
        js,
      });
    }
    worker.dispose();
    return result;
  });
  console.log(
    rows[0],
    rows.slice(1).reduce((a, r) => a + r.workerTotal, 0) / 31
  );
  writeFileSync("bench/results/worker.json", JSON.stringify(rows));
} finally {
  await b.close();
}
