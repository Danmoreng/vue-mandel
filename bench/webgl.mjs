/* eslint-env node */
import assert from "node:assert/strict";
import { launch, harness } from "./browser.mjs";
const b = await launch();
try {
  const page = await harness(b);
  const checks = await page.evaluate(async () => {
    const { createWebGL2Renderer } = await import(
      "/src/renderers/webgl2/renderer.js"
    );
    const c = document.querySelector("canvas");
    const w = 129,
      h = 91;
    c.width = w;
    c.height = h;
    const gl = c.getContext("webgl2");
    const source = gl.shaderSource.bind(gl);
    // Simulate a persistent 3x3 numerical glitch and check the local retry
    // followed by exact per-point repair, including WebGL's bottom-up rows.
    gl.shaderSource = (shader, text) =>
      source(
        shader,
        text.replace(
          "outputState=uvec4(result,",
          "if (pixel.x<3.0 && pixel.y<3.0 && u_length>0) result=REPAIR; outputState=uvec4(result,"
        )
      );
    const r = createWebGL2Renderer();
    r.init(c);
    const s = {
      renderWidth: w,
      renderHeight: h,
      zoomCenter: [0.45, (0.6 * w) / h],
      zoomSize: 1e-8,
      colorMap: 0,
      maxIterations: 12000,
    };
    const repair = await r.render(s);
    const values = r.readback();
    const repaired = values.slice((h - 3) * w, (h - 3) * w + 3);
    if (
      repair.warning ||
      repair.repaired !== 9 ||
      repair.incomplete ||
      repaired.some((v) => v !== values[0])
    )
      throw Error("Repair failed " + JSON.stringify(repair));
    const canceled = r.render({
      ...s,
      maxIterations: 262144,
      zoomCenter: [-0.1, 0.2],
    });
    await new Promise((done) => setTimeout(done, 3));
    const latest = await r.render({
      ...s,
      zoomSize: 5,
      zoomCenter: [0, 0],
      maxIterations: 100,
    });
    if ((await canceled) !== undefined || latest.mode !== "FP32")
      throw Error("Superseded frame");
    r.dispose();
    gl.shaderSource = source;
    const renderer = createWebGL2Renderer();
    renderer.init(c);
    const max = await renderer.render({
      ...s,
      maxIterations: 262144,
      zoomCenter: [-0.1, 0],
    });
    if (max.warning || !renderer.readback().every((v) => v === 0xfffffffe))
      throw Error("Continuation limit: " + JSON.stringify(max));
    // The same deep view rendered with automatic and forced FP32 precision.
    const detail = {
      ...s,
      zoomCenter: [-0.743643887037151, (0.13182590420533 * w) / h],
      zoomSize: 1e-9,
      maxIterations: 4000,
    };
    const deep = await renderer.render(detail);
    const unique = new Set(renderer.readback()).size;
    const again = await renderer.render({ ...detail, colorMap: 2 });
    const direct = await renderer.render({ ...detail, precision: "direct" });
    const collapsed = new Set(renderer.readback()).size;
    const error = gl.getError();
    renderer.dispose();
    return { repair, max, deep, again, direct, unique, collapsed, error };
  });
  assert.equal(checks.error, 0);
  assert.equal(checks.collapsed, 1);
  assert.ok(checks.unique > 100);
  assert.ok(checks.again.orbitHit);
  assert.equal(checks.again.reused, 0);
  assert.equal(checks.again.computed, 129 * 91);
  console.log(
    "WebGL2",
    checks.unique,
    "escape counts,",
    checks.repair.repaired,
    "repaired, max steps",
    checks.max.elapsed
  );
  await page.close();
} finally {
  await b.close();
}
