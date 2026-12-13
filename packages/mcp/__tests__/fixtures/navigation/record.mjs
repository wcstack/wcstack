/**
 * Records what real browsers do in each scenario (scenarios.js): chromium.json and firefox.json, which
 * navigation.test.ts compares the host with. Run by hand, where Playwright and its browsers are:
 *
 *   node __tests__/fixtures/navigation/record.mjs [a directory with Playwright, default: the repository's e2e]
 */
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BODY, prelude, SCENARIOS } from "./scenarios.js";

const from = process.argv[2] ?? fileURLToPath(new URL("../../../../../e2e", import.meta.url));
const playwright = createRequire(resolve(from, "package.json"))("playwright");

const server = createServer((_request, response) => {
  response.setHeader("content-type", "text/html");
  response.end(`<!DOCTYPE html><html lang="en"><title>t</title><body>${BODY}</body></html>`);
}).listen(0);
const origin = `http://localhost:${server.address().port}`;

for (const name of ["chromium", "firefox"]) {
  const browser = await playwright[name].launch();
  const traces = { version: browser.version() };
  for (const [scenario, run] of Object.entries(SCENARIOS)) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${origin}/app/a`);
    await page.evaluate(() => {
      globalThis.said = [];
      globalThis.start = history.length;
      globalThis.say = (text) => { said.push(String(text)); };
    });
    await page.evaluate(prelude);
    const said = await page.evaluate(`(async () => { await ({ ${run.toString()} })[${JSON.stringify(run.name)}](); return said; })()`);
    traces[scenario] = said.map((line) => line.replaceAll(origin, "http://localhost"));
    await context.close();
  }
  await browser.close();
  writeFileSync(new URL(`./${name}.json`, import.meta.url), `${JSON.stringify(traces, null, 1)}\n`);
  console.log(name, traces.version);
}
server.close();
