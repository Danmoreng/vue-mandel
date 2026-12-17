/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
const browser = await launch();
try {
  const page = await harness(browser);
  const mode = process.argv[2] || "direct";
  const dir = "bench/results/" + mode;
  mkdirSync(dir, { recursive: true });
  const rows = [];
  for (const w of [1920, 3840]) {
    await page.setViewportSize({ width: w, height: (w * 9) / 16 });
    const run = await page.evaluate(
      async ({ w, mode }) => {
        const mod = await import(
          "/src/renderers/webgpu/" +
            (mode === "direct" ? "direct" : "renderer") +
            ".js"
        );
        const a = await navigator.gpu.requestAdapter();
        const h = (w * 9) / 16;
        const c = document.querySelector("canvas");
        document.body.style.margin = 0;
        c.width = w;
        c.height = h;
        const r = mod.createWebGPURenderer();
        const start = performance.now();
        await r.init(c);
        const init = performance.now() - start;
        const state = {
          renderWidth: w,
          renderHeight: h,
          zoomCenter: [0, 0],
          zoomSize: 5,
          colorMap: 0,
          maxIterations: 100,
        };
        r.resize(state);
        let q;
        const submit = window.GPUQueue.prototype.submit;
        window.GPUQueue.prototype.submit = function (...args) {
          q = this;
          return submit.apply(this, args);
        };
        const out = [];
        for (let pass = 0; pass < 3; pass++) {
          for (const [scene, x, y, s, n, cm = 0] of [
            ["overview", 0, 0, 5, 100],
            ["interior", 0, 0, 0.2, 300],
            ["boundary", -0.75, 0.1, 0.125, 400],
            ...[1, 101, 201, 101, 1, 1.5].map((i) => [
              "pan",
              -0.75 + (i * 0.125) / w,
              0.1 + (Math.max(0, i - 101) * 0.125) / h,
              0.125,
              400,
            ]),
            ["zoom", -0.75, 0.1, 0.1125, 400],
            ["zoom", -0.75, 0.1, 0.10125, 400],
            ["palette", -0.75, 0.1, 0.10125, 400, 2],
            ["idle", -0.75, 0.1, 0.10125, 400, 2],
            [
              "deep",
              -0.743643887037151,
              (0.13182590420533 * w) / h,
              1e-9,
              4000,
            ],
          ]) {
            Object.assign(state, {
              zoomCenter: [x, y],
              zoomSize: s,
              maxIterations: n,
              colorMap: cm,
            });
            const t = performance.now();
            let preview;
            const promise = r.render({ ...state }, () => {
              preview ??= performance.now() - t;
            });
            const cpu = performance.now() - t;
            const metrics = await promise;
            await q.onSubmittedWorkDone();
            const total = performance.now() - t;
            out.push({
              w,
              pass,
              scene,
              n,
              cpu,
              preview: preview ?? total,
              total,
              ...metrics,
            });
          }
        }
        window.finish = () => {
          r.dispose();
          window.GPUQueue.prototype.submit = submit;
        };
        return {
          adapter: [a.info.vendor, a.info.architecture],
          browser: navigator.userAgent,
          dpr: devicePixelRatio,
          init,
          out,
        };
      },
      { w, mode }
    );
    rows.push(run);
    await page.screenshot({ path: dir + "/" + w + ".png" });
    await page.evaluate(() => window.finish());
    writeFileSync(dir + "/trace.json", JSON.stringify(rows, null, 2));
    for (const key of ["preview", "total"]) {
      const times = run.out
        .filter((x) => x.pass)
        .map((x) => x[key])
        .sort((a, b) => a - b);
      console.log(
        w,
        key,
        times[Math.floor(times.length * 0.5)],
        times[Math.floor(times.length * 0.95)],
        run.out.at(-1)
      );
    }
  }
} finally {
  await browser.close();
}
