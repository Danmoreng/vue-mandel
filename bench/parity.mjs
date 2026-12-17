/* eslint-env node */
import { launch, harness } from "./browser.mjs";
import { writeFileSync } from "node:fs";
const b = await launch();
try {
  const page = await harness(b);
  const rows = await page.evaluate(async () => {
    const mod = await import("/src/renderers/webgpu/renderer.js");
    const original = (await import("/src/renderers/webgpu/mandelbrot.wgsl?raw"))
      .default;
    // Instrument the original fragment loop to output the first escape step.
    const code = original
      .replace("@location(0) vec4<f32>", "@location(0) u32")
      .replace(
        "if (dot(x, x) > 4.0) {\n      break;",
        "if (dot(x, x) > 4.0) { return i+1u;"
      )
      .replace(
        "return vec4<f32>(colorMap(value, i32(uniforms.color_map)), 1.0);",
        "return 0xfffffffeu;"
      );
    const adapter = await navigator.gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const module = device.createShaderModule({ code });
    const pipe = await device.createRenderPipelineAsync({
      layout: "auto",
      vertex: { module, entryPoint: "vertexMain" },
      fragment: {
        module,
        entryPoint: "fragmentMain",
        targets: [{ format: "r32uint" }],
      },
    });
    const U = window.GPUBufferUsage,
      T = window.GPUTextureUsage;
    const w = 512,
      h = 257;
    const uniform = device.createBuffer({
      size: 32,
      usage: U.UNIFORM | U.COPY_DST,
    });
    const read = device.createBuffer({
      size: w * h * 4,
      usage: U.MAP_READ | U.COPY_DST,
    });
    const image = device.createTexture({
      size: [w, h],
      format: "r32uint",
      usage: T.RENDER_ATTACHMENT | T.COPY_SRC,
    });
    const group = device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniform } }],
    });
    const r = mod.createWebGPURenderer();
    const c = document.querySelector("canvas");
    c.width = w;
    c.height = h;
    await r.init(c);
    const results = [];
    for (const [x, y, size, n] of [
      [0, 0, 5, 100],
      [-0.75, 0.125, 0.125, 400],
      [-1, 0, 0.4, 1000],
    ]) {
      device.queue.writeBuffer(
        uniform,
        0,
        new Float32Array([w, h, x, y, size, n, 0, 0])
      );
      const enc = device.createCommandEncoder();
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: image.createView(),
            loadOp: "clear",
            storeOp: "store",
            clearValue: [0, 0, 0, 0],
          },
        ],
      });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      enc.copyTextureToBuffer(
        { texture: image },
        { buffer: read, bytesPerRow: w * 4 },
        [w, h]
      );
      device.queue.submit([enc.finish()]);
      await read.mapAsync(window.GPUMapMode.READ);
      const expected = new Uint32Array(read.getMappedRange());
      await r.render({
        renderWidth: w,
        renderHeight: h,
        zoomCenter: [x, y],
        zoomSize: size,
        colorMap: 0,
        maxIterations: n,
      });
      const actual = await r.readback();
      results.push([
        x,
        y,
        size,
        n,
        actual.reduce((sum, v, i) => sum + (expected[i] !== v), 0),
      ]);
      read.unmap();
    }
    r.dispose();
    device.destroy();
    return results;
  });
  console.log(rows);
  writeFileSync("bench/results/parity.json", JSON.stringify(rows));
  if (rows.some((row) => row[4])) throw Error("Direct escape mismatch");
} finally {
  await b.close();
}
