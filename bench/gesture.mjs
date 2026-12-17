/* eslint-env node */
import { launch } from "./browser.mjs";
import assert from "node:assert/strict";
const b = await launch();
try {
  const p = await b.newPage({
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  p.on("pageerror", console.error);
  await p.goto(
    (process.env.BASE || "http://localhost:5183/") +
      (process.env.WEBGL ? "?demo&renderer=webgl2" : "?demo")
  );
  await p.waitForFunction(() =>
    document.querySelector("summary")?.textContent.includes("bits")
  );
  const result = await p.evaluate(async () => {
    const c = document.querySelector("canvas"),
      frame = () => new Promise(requestAnimationFrame);
    const event = (type, points) =>
      c.dispatchEvent(
        new TouchEvent(type, {
          cancelable: true,
          touches: points.map(
            ([clientX, clientY], identifier) =>
              new Touch({ target: c, identifier, clientX, clientY })
          ),
        })
      );
    const times = [];
    if (c.getContext("webgl2")) {
      const proto = window.WebGL2RenderingContext.prototype,
        old = proto.drawArrays;
      proto.drawArrays = function (...args) {
        if (!this.getParameter(this.DRAW_FRAMEBUFFER_BINDING))
          times.push(performance.now());
        return old.apply(this, args);
      };
    } else {
      const proto = window.GPUCanvasContext.prototype,
        old = proto.getCurrentTexture;
      proto.getCurrentTexture = function () {
        times.push(performance.now());
        return old.call(this);
      };
    }
    const start = performance.now();
    event("touchstart", [[100, 180]]);
    for (let i = 1; i <= 30; i++) {
      event("touchmove", [[100 + i * 2.7, 180 + i * 0.2]]);
      await frame();
    }
    const pan = times.length;
    event("touchstart", [
      [181, 186],
      [500, 186],
    ]);
    for (let i = 1; i <= 20; i++) {
      event("touchmove", [
        [181, 186],
        [500 - i * 2, 186],
      ]);
      await frame();
    }
    const pinch = times.length - pan;
    const center = () =>
      document.querySelector('[aria-label="Center X"]').value;
    const before = Number(center());
    event("touchend", [[181, 186]]);
    for (let i = 1; i <= 10; i++) {
      event("touchmove", [[181 + i, 186]]);
      await frame();
    }
    event("touchend", []);
    const zoom = Number(
      document.querySelector('[aria-label="Zoom size"]').value
    );
    const dx = (before - Number(center())) * zoom * 1024;
    return {
      pan,
      pinch,
      dx,
      elapsed: performance.now() - start,
      zoom,
      inputs: 60,
      submitted: times.length,
      intervals: times.slice(1).map((t, i) => Math.round(t - times[i])),
    };
  });
  console.log(result);
  assert.ok(Math.abs(result.dx - 10) < 0.001);
  assert.ok(result.submitted > 0);
  await p.waitForTimeout(300);
  assert.match(await p.locator("summary").textContent(), /bits/);
} finally {
  await b.close();
}
