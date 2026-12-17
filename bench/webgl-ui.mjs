/* eslint-env node */
import assert from "node:assert/strict";
import { launch } from "./browser.mjs";
const b = await launch();
try {
  const p = await b.newPage({
    viewport: { width: 821, height: 691 },
    deviceScaleFactor: 1.25,
    hasTouch: true,
  });
  const failures = [];
  p.on("pageerror", (err) => failures.push(err.message));
  await p.addInitScript(() =>
    Object.defineProperty(navigator, "gpu", { value: undefined })
  );
  const url = process.env.BASE || "http://localhost:5183/";
  const btn = (name) => p.getByRole("button", { name, exact: true });
  const deep = () =>
    p.waitForFunction(() =>
      document.querySelector("summary")?.textContent.includes("bits")
    );
  await p.goto(url + "?demo");
  await deep();
  await btn("Show/Hide Controls").click();
  assert.equal(await btn("WebGPU").isDisabled(), true);
  assert.match(await p.locator("button.active").textContent(), /WebGL2/);
  await p.locator("select").selectOption("direct");
  await p.waitForFunction(() =>
    document.querySelector("summary")?.textContent.includes("FP32")
  );
  await p.locator("select").selectOption("deep");
  await deep();
  await p.setViewportSize({ width: 714, height: 823 });
  await p.waitForTimeout(200);
  assert.equal(await p.locator("canvas").getAttribute("height"), "1028");
  await btn("Reset").click();
  await p.getByLabel("Center X").fill("-2");
  await p.getByLabel("Center X").blur();
  await p.getByLabel("Zoom size").fill("1e400");
  await p.getByLabel("Zoom size").blur();
  await p.waitForFunction(() =>
    /Multi.*1[4-5][0-9][0-9] bits/.test(
      document.querySelector("summary")?.textContent
    )
  );
  console.log("WebGL2 only", await p.locator("summary").textContent());
  const loss = await p.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const ext = canvas.getContext("webgl2").getExtension("WEBGL_lose_context");
    if (!ext) return false;
    canvas.addEventListener(
      "webglcontextlost",
      () => setTimeout(() => ext.restoreContext(), 50),
      { once: true }
    );
    window.previous = canvas;
    ext.loseContext();
    return true;
  });
  if (loss) {
    await p.waitForFunction(
      () => document.querySelector("canvas") !== window.previous
    );
    await deep();
  }
  await btn("Reset").click();
  await btn("Explore at 10⁹×").click();
  await p.waitForFunction(
    () =>
      /1[0-3][0-9] bits/.test(document.querySelector("summary")?.textContent) &&
      document.querySelector('[aria-label="Zoom size"]').value === "1000000000"
  );
  assert.deepEqual(failures, []);
  console.log(
    "Demo, reset, precision override, resize, context restoration:",
    loss
  );
} finally {
  await b.close();
}
