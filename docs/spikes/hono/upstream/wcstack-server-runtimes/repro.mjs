// @wcstack/server 4.34.0 on Node, Bun and Deno:
//   1. <wcs-state src>: is each render's state module its own? (renderToString adds ?wcs-render=<n> to the file URL)
//   2. a relative fetch() during a render ("/data.json"): is it resolved against the render's URL?
//   3. an inline <script type="module"> state whose source has a "." in it (a data: URL during a render)
//
//   npm install && node repro.mjs   |   bun run repro.mjs   |   deno run -A repro.mjs
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
// WCS_SERVER=<file URL of a dist/index.esm.js> renders with that build instead of the npm package
const { renderToString } = await import(process.env.WCS_SERVER ?? "@wcstack/server");

const runtime = globalThis.Bun ? `Bun ${globalThis.Bun.version}` : globalThis.Deno ? `Deno ${globalThis.Deno.version.deno}` : `Node ${process.version}`;
const text = (html, id) => html.match(new RegExp(`<p id="${id}"[^>]*>([^<]*)</p>`))?.[1] ?? "(not rendered)";
const errors = [];
console.error = (...args) => errors.push(String(args[0]).split("\n")[0]);
// On Bun the failure of check 3 also escapes the render as an uncaught error, which would end the process.
const escaped = (error) => errors.push(`escaped: ${String(error?.message ?? error).split("\n")[0]}`);
process.on("uncaughtException", escaped);
process.on("unhandledRejection", escaped);
const dir = await mkdtemp(join(tmpdir(), "wcs-ssr-"));

// ---- 1. the state module of <wcs-state src>, rendered three times: the module counts its own evaluations,
// the state its connections
const counter = join(dir, "counter.js");
await writeFile(counter, [
  "globalThis.evaluations = (globalThis.evaluations ?? 0) + 1;",
  "export default {",
  "  evaluation: globalThis.evaluations,",
  "  visits: 0,",
  "  $connectedCallback() { this.visits = this.visits + 1; },",
  "};",
  "",
].join("\n"));
const seen = [];
for (let i = 0; i < 3; i++) {
  const html = await renderToString(
    `<wcs-state src="./counter.js"></wcs-state><p id="evaluation" data-wcs="textContent: evaluation"></p><p id="visits" data-wcs="textContent: visits"></p>`,
    { url: "http://localhost/", resolveModule: (u) => (u.pathname === "/counter.js" ? counter : null) },
  );
  seen.push(`evaluation ${text(html, "evaluation")}, visits ${text(html, "visits")}`);
}
console.log(`${runtime.padEnd(14)} 1. three renders of <wcs-state src>: ${seen.join(" | ")}`);

// ---- 2. a relative fetch() in $connectedCallback (the state in a file, so that 3 does not get in the way)
const server = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ message: `hello from ${req.url}` }));
});
await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
const { port } = server.address();
const fetching = join(dir, "fetching.js");
await writeFile(fetching, [
  "export default {",
  "  message: '',",
  "  async $connectedCallback() {",
  "    try { this.message = (await (await fetch('/data.json')).json()).message; }",
  "    catch (e) { this.message = 'fetch failed: ' + e.message; }",
  "  },",
  "};",
  "",
].join("\n"));
const html2 = await renderToString(`<wcs-state src="./fetching.js"></wcs-state><p id="message" data-wcs="textContent: message"></p>`, {
  url: `http://127.0.0.1:${port}/page`,
  resolveModule: (u) => (u.pathname === "/fetching.js" ? fetching : null),
});
console.log(`${runtime.padEnd(14)} 2. fetch("/data.json") in a render of http://127.0.0.1:${port}/page: ${text(html2, "message")}`);
server.close();

// ---- 3. inline states: without and with a "." in the source
for (const [label, source] of [
  ['{ message: "no dot" }', 'export default { message: "no dot" };'],
  ['{ message: "a dot." }', 'export default { message: "a dot." };'],
]) {
  errors.length = 0;
  const keepAlive = setInterval(() => {}, 1000);   // as a server's process would be
  let outcome;
  try {
    const html = await renderToString(`<wcs-state><script type="module">${source}</script></wcs-state><p id="m" data-wcs="textContent: message"></p>`, { url: "http://localhost/" });
    outcome = text(html, "m") || "(empty)";
  } catch (error) {
    outcome = `the render rejected: ${String(error?.message ?? error).split("\n")[0]}`;
  }
  clearInterval(keepAlive);
  console.log(`${runtime.padEnd(14)} 3. inline ${label}: ${outcome}${errors.length ? ` — and: ${errors[0]}` : ""}`);
}

await rm(dir, { recursive: true, force: true });
process.exit(0);
