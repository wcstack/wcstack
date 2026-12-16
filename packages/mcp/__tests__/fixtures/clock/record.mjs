/**
 * Records what a page sees of its timers and dates in Chromium, scenario by scenario (scenarios.js):
 * chromium.json, which clock.test.ts compares the host with. Run by hand, where Playwright and its browsers are:
 *
 *   node __tests__/fixtures/clock/record.mjs [a directory with Playwright, default: the repository's e2e]
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HELPERS, LASTS, SCENARIOS } from "./scenarios.js";

const from = process.argv[2] ?? fileURLToPath(new URL("../../../../../e2e", import.meta.url));
const { chromium } = createRequire(resolve(from, "package.json"))("playwright");

const browser = await chromium.launch();
const traces = { version: browser.version() };
for (const [name, code] of Object.entries(SCENARIOS)) {
  const page = await browser.newPage();
  // (an address of its own: what a page at about:blank throws is hidden from its "error" listeners)
  await page.route("http://localhost/**", (route) => route.fulfill({ contentType: "text/html", body: `<!DOCTYPE html><script>${HELPERS}</script><script>{ ${code} }</script>` }));
  await page.goto("http://localhost/page");
  await page.waitForTimeout(LASTS + 100);
  traces[name] = await page.evaluate(() => logged);
  await page.close();
}
await browser.close();
writeFileSync(new URL("./chromium.json", import.meta.url), `${JSON.stringify(traces, null, 1)}\n`);
console.log(traces.version, Object.keys(SCENARIOS).length);
