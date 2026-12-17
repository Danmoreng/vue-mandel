/* eslint-env node */
import { launch } from "./browser.mjs";
import assert from "node:assert/strict";
const browser = await launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1080, height: 840 },
    hasTouch: true,
  });
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text());
  });
  const url = process.env.BASE || "http://localhost:5183/";
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const ready = async () =>
    page.locator(".inputGroup").filter({ hasText: "Ready" }).waitFor();
  const summary = page.locator("summary");
  const pause = () => page.waitForTimeout(170);
  await page.addInitScript(() => {
    const orig = window.GPUAdapter.prototype.requestDevice;
    window.GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await orig.apply(this, args);
      window.lastDevice = device;
      return device;
    };
  });
  await page.goto(url);
  await ready();
  await pause();
  assert.match(await page.locator("button.active").textContent(), /WebGL2/);
  await btn("WebGPU").click();
  await summary.waitFor();
  await btn("Explore at 10⁹×").click();
  await page.waitForFunction(() =>
    document.querySelector("summary")?.textContent.includes("bits")
  );
  console.log("Deep", await summary.textContent());
  await btn("Show/Hide Controls").click();
  await pause();
  await page.screenshot({ path: "/tmp/mandel-example.png" });
  await btn("Show/Hide Controls").click();
  await btn("Inferno").click();
  await page.locator("#checkboxInvert").check();
  await pause();
  const x = page.getByLabel("Center X"),
    zoom = page.getByLabel("Zoom size");
  const center = await x.inputValue();
  await page.mouse.move(170, 200);
  await page.mouse.wheel(0, -100);
  await pause();
  assert.equal(await x.inputValue(), center);
  assert.ok(Number(await zoom.inputValue()) > 1e9);
  await page.mouse.down();
  await page.mouse.move(180, 240, { steps: 5 });
  await page.mouse.up();
  await pause();
  assert.notEqual(await x.inputValue(), center);
  const prev = await x.inputValue();
  await page.locator("canvas").evaluate((c) => {
    for (const [type, clientX] of [
      ["touchstart", 50],
      ["touchmove", 70],
      ["touchend", 70],
    ]) {
      const touches =
        type === "touchend"
          ? []
          : [new Touch({ identifier: 1, target: c, clientX, clientY: 100 })];
      c.dispatchEvent(new TouchEvent(type, { touches }));
    }
  });
  await pause();
  assert.notEqual(await x.inputValue(), prev);
  await page.setViewportSize({ width: 937, height: 739 });
  await pause();
  assert.equal(await page.locator("canvas").getAttribute("width"), "937");
  await btn("Reset").click();
  await pause();
  assert.equal(await zoom.inputValue(), "0.2");
  await x.fill("-2");
  await x.press("Enter");
  await x.blur();
  await zoom.fill("1e400");
  await zoom.blur();
  await page.waitForFunction(() =>
    document.querySelector("summary")?.textContent.includes("Multi")
  );
  console.log("Extreme", await summary.textContent());
  await page.evaluate(() => {
    for (let i = 0; i < 6; i++)
      document.querySelectorAll(".renderer-button")[i % 2].click();
  });
  await pause();
  await pause();
  await btn("Reset").click();
  await pause();
  assert.equal(await page.locator("canvas").count(), 1);
  await page.locator('input[type="number"]').fill("150000");
  await page.locator('input[type="number"]').blur();
  await page.waitForTimeout(22);
  await page.evaluate(() => window.lastDevice.destroy());
  await page.waitForFunction(() =>
    document.querySelector("button.active")?.textContent.includes("WebGL2")
  );
  await page.reload();
  await ready();
  await btn("WebGPU").click();
  await summary.waitFor();
  await page.route("**/*.wasm*", (r) => r.abort());
  await btn("Explore at 10⁹×").click();
  await page.locator(".errorMessage").first().waitFor();
  await pause();
  assert.match(await page.locator("button.active").textContent(), /WebGL2/);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "gpu", { value: undefined })
  );
  await page.reload();
  await ready();
  assert.equal(await btn("WebGPU").isDisabled(), true);
  assert.deepEqual(failures, []);
  console.log("Passed", url);
} finally {
  await browser.close();
}
