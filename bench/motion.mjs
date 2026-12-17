/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
const b = await launch();
try {
  const page = await harness(b);
  await page.setViewportSize({ width: 800, height: 500 });
  await page.evaluate(async (webgl) => {
    const r = webgl
      ? (
          await import("/src/renderers/webgl2/renderer.js")
        ).createWebGL2Renderer()
      : (
          await import("/src/renderers/webgpu/renderer.js")
        ).createWebGPURenderer();
    const c = document.querySelector("canvas");
    c.width = 800;
    c.height = 500;
    document.body.style.margin = 0;
    await r.init(c);
    const s = {
      renderWidth: 800,
      renderHeight: 500,
      zoomCenter: [-0.743643887037151, 0.13182590420533 * 1.6],
      zoomSize: 1e-9,
      maxIterations: 1300,
      colorMap: 0,
    };
    await r.render(s);
    window.moveView = async (dx, scale, motion) => {
      let frames = 0;
      const t = performance.now();
      await r.render(
        {
          ...s,
          zoomCenter: [
            s.zoomCenter[0] - (dx * s.zoomSize) / 800,
            s.zoomCenter[1],
          ],
          zoomSize: s.zoomSize * scale,
          motion,
        },
        () => {
          frames++;
        }
      );
      return { frames, elapsed: performance.now() - t };
    };
    window.decode = async (encoded) => {
      const image = await createImageBitmap(
        new Blob([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], {
          type: "image/png",
        })
      );
      const ctx = new OffscreenCanvas(800, 500).getContext("2d");
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, 800, 500).data;
      let holes = 0,
        shift = null;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] < 20 && data[i + 1] < 20 && data[i + 2] < 20) holes++;
      if (window.prev) {
        let min = Infinity;
        for (let dx = -16; dx <= 16; dx++) {
          let diff = 0;
          for (let y = 10; y < 490; y += 3)
            for (let x = 30; x < 770; x += 3) {
              const i = 4 * (y * 800 + x);
              diff += Math.abs(data[i + 1] - window.prev[i + 1 - 4 * dx]);
            }
          if (diff < min) {
            shift = dx;
            min = diff;
          }
        }
      }
      window.prev = data;
      return { holes, shift };
    };
    window.end = () => r.dispose();
  }, !!process.env.WEBGL);
  const rows = [];
  for (const [x, scale, live] of [
    ...[0, 6, 12, 18, 24, 30, 36].map((x) => [x, 1, true]),
    [36, 1, false],
    [36, 1.1, true],
    [36, 1.21, true],
    [36, 0.9, true],
    [36, 0.8, true],
    [36, 1.25, true],
    [36, 1.25, false],
  ]) {
    const sample = await page.evaluate(
      ([x, k, live]) => window.moveView(x, k, live),
      [x, scale, live]
    );
    const image = await page.screenshot();
    const pixels = await page.evaluate(
      (data) => window.decode(data),
      image.toString("base64")
    );
    rows.push({ x, scale, live, ...sample, ...pixels });
    assert.equal(pixels.holes, 0);
    if (live) assert.equal(sample.frames, 1);
    if (scale === 1 && x > 0)
      assert.ok(
        Math.abs(pixels.shift - (live ? 6 : 0)) <= 1,
        JSON.stringify(rows)
      );
  }
  const timing = await page.evaluate(async () => {
    const times = [];
    for (let i = 0; i < 50; i++) {
      const sample = await window.moveView(i * 2, 1.1 ** (i % 8), true);
      times.push(sample.elapsed);
    }
    window.end();
    return times.sort((a, b) => a - b);
  });
  console.log(
    rows.map((r) => [r.x, r.scale, r.shift, r.holes]),
    "p50/p95",
    timing[25],
    timing[47]
  );
  writeFileSync(
    (process.env.RESULTS || "bench/results") + "/motion.json",
    JSON.stringify({ rows, timing })
  );
} finally {
  await b.close();
}
