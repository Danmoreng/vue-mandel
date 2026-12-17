/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import assert from "node:assert/strict";
const b = await launch();
try {
  const page = await harness(b);
  const m = await page.evaluate(async () => {
    const r = (
      await import("/src/renderers/webgpu/renderer.js")
    ).createWebGPURenderer();
    const get = navigator.gpu.requestAdapter.bind(navigator.gpu);
    navigator.gpu.requestAdapter = async () => {
      const real = await get();
      return {
        features: new Set(),
        info: real.info,
        requestDevice: async (d) => {
          if (d.requiredFeatures.length)
            throw Error("Unavailable optional feature");
          const device = await real.requestDevice(d);
          Object.defineProperty(device, "limits", {
            value: {
              maxStorageBufferBindingSize: 1024,
              maxStorageBuffersPerShaderStage: 3,
            },
          });
          return device;
        },
      };
    };
    try {
      await r.init(document.querySelector("canvas"));
      return "unexpected success";
    } catch (e) {
      return e.message;
    } finally {
      r.dispose();
    }
  });
  assert.match(m, /storage limits/);
  console.log("Low limits rejected before allocation");
} finally {
  await b.close();
}
