/**
 * Records what Chromium does with each page (pages.js): chromium.json, which scripts.test.ts compares the
 * host with. Run by hand, where Playwright and its browsers are:
 *
 *   node __tests__/fixtures/scripts/record.mjs [a directory with Playwright, default: the repository's e2e]
 */
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PAGES } from "./pages.js";

const from = process.argv[2] ?? fileURLToPath(new URL("../../../../../e2e", import.meta.url));
const { chromium } = createRequire(resolve(from, "package.json"))("playwright");

const files = Object.assign({}, ...Object.values(PAGES).map((page) => page.files));
const server = createServer((request, response) => {
  const name = decodeURIComponent(request.url.split("?")[0].slice(1));
  if (Object.hasOwn(files, name)) {
    response.setHeader("content-type", "text/javascript");
    response.end(files[name]);
    return;
  }
  const page = PAGES[name];
  // (a script that is not there is a 404, not an empty one)
  if (page === undefined) response.statusCode = 404;
  response.setHeader("content-type", "text/html");
  response.end(page === undefined ? "" : page.document ?? `<!DOCTYPE html><html lang="en"><head>${page.head}</head><body${page.attributes ?? ""}>${page.body ?? ""}</body></html>`);
}).listen(0);
const origin = `http://localhost:${server.address().port}`;

const browser = await chromium.launch();
const traces = { version: browser.version() };
for (const [name, { after }] of Object.entries(PAGES)) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", ({ message }) => { errors.push(message); });
  await context.route(/^https:/, (route) => route.abort());
  await page.addInitScript(() => {
    globalThis.start = history.length;
    globalThis.tick = () => new Promise((done) => setTimeout(done, 50));
  });
  await page.goto(`${origin}/${name}`);
  await page.waitForTimeout(50);
  const value = await page.evaluate(`(async () => JSON.stringify(await (${after.toString().replace(/^(async )?after(?=\()/, "$1function after")})()))()`);
  traces[name] = { value: JSON.parse(value), errors };
  await context.close();
}
await browser.close();
server.close();
writeFileSync(new URL("./chromium.json", import.meta.url), `${JSON.stringify(traces, null, 1).replaceAll(origin, "http://localhost")}\n`);
console.log(traces.version, Object.keys(PAGES).length);
