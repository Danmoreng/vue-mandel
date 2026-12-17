/* eslint-env node */
import { chromium } from "playwright";
export async function launch() {
  return chromium.launch({
    executablePath: process.env.CHROME || chromium.executablePath(),
    args: [
      "--enable-unsafe-webgpu",
      "--enable-features=Vulkan",
      "--use-angle=vulkan",
      "--ignore-gpu-blocklist",
    ],
  });
}
export async function harness(browser) {
  const page = await browser.newPage();
  page.on("console", (m) => {
    if (["warning", "error"].includes(m.type())) console.error(m.text());
  });
  page.on("pageerror", console.error);
  await page.route("**/bench/blank*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<canvas></canvas>" })
  );
  await page.goto(
    (process.env.BASE || "http://localhost:5183/") +
      "bench/blank?" +
      (process.env.FLAGS || "")
  );
  return page;
}
