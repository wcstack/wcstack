// What @wcstack/server needs from workerd, asked one thing at a time. GET / answers a JSON report; run.mjs
// starts `wrangler dev` with each config and prints it. Nothing here is imported at the top level but the
// vm module, so that a failure while loading happy-dom is reported instead of stopping the worker.
import { AsyncLocalStorage } from "node:async_hooks";
import * as vm from "vm"; // vm-shim.js when the config aliases it

// The build under test, through the config's alias (run.mjs: SERVER=<a dist's index.esm.js> picks another). A
// literal, so that esbuild bundles it (an import() of a variable is left to the runtime).
const loadServer = () => import("probe-server");

/** Keeps esbuild from bundling a specifier: the import must reach workerd's module registry as written. */
const runtimeSpecifier = (s) => s;

async function attempt(fn) {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    const text = e instanceof Error ? `${e.name}: ${e.message} @ ${(e.stack ?? "").split("\n").slice(1, 3).map((l) => l.trim()).join(" < ")}` : String(e);
    return { ok: false, error: text };
  }
}

const als = new AsyncLocalStorage();
const realFetch = globalThis.fetch;
// hono-wcstack's in-process dispatch, reduced: a fetch made during a render is answered here
globalThis.fetch = (input, init) =>
  als.getStore() === "render"
    ? Promise.resolve(Response.json({ where: "in process (AsyncLocalStorage kept)" }))
    : realFetch(input, init);

const JSON_STATE = `<wcs-state enable-ssr json='{"items":["a","b"],"title":"T"}'></wcs-state>
<h1 data-wcs="textContent: title"></h1><ul><template data-wcs="for: items"><li data-wcs="textContent: ."></li></template></ul>`;
const COUNT_STATE = `<wcs-state enable-ssr src="/count.js"></wcs-state><p data-wcs="textContent: count"></p>`;
const WHERE_STATE = `<wcs-state enable-ssr src="/where.js"></wcs-state><p data-wcs="textContent: where"></p>`;
const INLINE_STATE = `<wcs-state enable-ssr><script type="module">export default { greeting: "inline. ok" };</script></wcs-state>
<p data-wcs="textContent: greeting"></p>`;
const text = (html, tag) => new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(html)?.[1];

async function report(request) {
  const origin = new URL(request.url).origin;
  const inNode = request.headers.get("x-probe-runtime") === "node";
  const out = {};
  out.importMetaUrl = import.meta.url;
  out.vm = vm.shim ? "vm-shim.js" : "the runtime's own";

  // ---- module loading, as @wcstack/state's <wcs-state src> does it: import() of a URL a resolver gave
  const modUrl = new URL("./mod/count.js", import.meta.url).href;
  out.import = {
    relative: await attempt(async () => typeof (await import(runtimeSpecifier("./mod/count.js"))).default),
    absolute: await attempt(async () => `${modUrl}: ${typeof (await import(runtimeSpecifier(modUrl))).default}`),
    bundlePath: await attempt(async () => typeof (await import(runtimeSpecifier("/bundle/mod/count.js"))).default),
    // what @wcstack/server 4.34 gives the state: the file URL with ?wcs-render=<n>, one per render
    query: await attempt(async () => {
      const a = await import(runtimeSpecifier(`${modUrl}?wcs-render=1`));
      const b = await import(runtimeSpecifier(`${modUrl}?wcs-render=2`));
      return a.default === b.default ? "loads, but one instance for both queries" : "loads, one instance per query";
    }),
    fragment: await attempt(async () => {
      const a = await import(runtimeSpecifier(`${modUrl}#1`));
      const b = await import(runtimeSpecifier(`${modUrl}#2`));
      return a.default === b.default ? "loads, but one instance for both fragments" : "loads, one instance per fragment";
    }),
    // what an inline <script type="module"> state becomes on the server (createObjectURL removed)
    dataUrl: await attempt(async () => (await import(runtimeSpecifier("data:text/javascript;base64," + btoa("export default 42")))).default),
  };

  // ---- AsyncLocalStorage across a timer (the render's continuations run on happy-dom's timers)
  out.asyncLocalStorage = await attempt(() =>
    als.run("render", async () => {
      await new Promise((r) => setTimeout(r, 1));
      await Promise.resolve();
      return als.getStore() ?? "lost";
    }));

  // ---- the renderer
  const loaded = await attempt(async () => Object.keys(await loadServer()).join(","));
  out.loadServer = loaded;
  if (!loaded.ok) return out;
  const { renderToString } = await loadServer();
  const render = (html, extra = {}) => renderToString(html, { url: "http://localhost/", timeoutMs: 5000, ...extra });
  out.render = {};
  out.render.jsonState = await attempt(async () => {
    const html = await render(JSON_STATE);
    return text(html, "h1") === "T" && /<li[^>]*>a<\/li>/.test(html) && /<li[^>]*>b<\/li>/.test(html) ? "ok" : html;
  });
  out.render.inlineState = await attempt(async () => text(await render(INLINE_STATE), "p") ?? "no <p>");
  for (const [name, resolveModule] of [
    ["srcStateByPath", (u) => "/bundle/mod" + u.pathname],
    ["srcStateByUrl", (u) => new URL("./mod" + u.pathname, import.meta.url)],
  ]) {
    // two renders of one module: 1 and 1 when each render has its own instance, 1 and 2 when they share it
    out.render[name] = await attempt(async () => {
      const first = text(await render(COUNT_STATE, { resolveModule }), "p");
      const second = text(await render(COUNT_STATE, { resolveModule }), "p");
      return `count ${first}, then ${second}`;
    });
  }
  out.render.fetchInRender = await attempt(async () =>
    als.run("render", async () => text(await render(WHERE_STATE, { resolveModule: (u) => new URL("./mod" + u.pathname, import.meta.url) }), "p")));
  // the same page with nothing in between: the state's fetch("/api/where") reaches the runtime's fetch as written,
  // and this worker answers it (an empty <p>: the relative URL failed; the console says how)
  out.render.relativeFetch = inNode ? { skipped: "needs the worker's own origin" } : await attempt(async () => {
    const html = await render(WHERE_STATE, { url: origin + "/", resolveModule: (u) => new URL("./mod" + u.pathname, import.meta.url) });
    return text(html, "p") || "(empty)";
  });
  return out;
}

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/where") return Response.json({ where: "over HTTP (the relative URL was resolved)" });
    if (pathname !== "/") return new Response("not found", { status: 404 });
    return Response.json(await report(request), { headers: { "cache-control": "no-store" } });
  },
};
