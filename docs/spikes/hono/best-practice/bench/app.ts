// What a page costs, by who draws it and where its data comes from. One query parameter each:
//   /<way>?n=<rows>&wait=<ms>
//   html    Hono's html helper writes the rows; no <wcs-state>. The floor
//   client  the seed only: the browser draws the rows
//   jsx     Hono's JSX; react: react-dom/server's renderToString (both with the data as JSON beside the HTML)
//   lite    seed, @wcstack/server-lite            auto / dom / domc   seed, @wcstack/server ("auto", "dom", "dom" + concurrent)
//   lite-api / dom-api / domc-api                 no seed: the state asks /api/orders while it is rendered
// `wait` is how long the data takes (a database, an API). `bodies()` says every way writes the same rows.
import { Hono } from "hono";
import { html, raw } from "hono/html";
import { jsx } from "hono/jsx";
import { createElement } from "react";
import { renderToString as reactToString } from "react-dom/server";
import { components } from "./jsx.ts";
import type { renderToString as Full } from "@wcstack/server";
import type { renderToString as Lite } from "@wcstack/server-lite";

export type Loaders = { full: () => Promise<{ renderToString: typeof Full }>; lite: () => Promise<{ renderToString: typeof Lite }>; file: (path: string) => string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const orders = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Name ${i}`, summary: "2 × Ethiopia", total: 2760, collected: i % 2 === 0 }));
// `v`: no two requests have the same data. server-lite keeps what it read of a page by the page's whole HTML, the seed
// included, so a bench whose data stays the same measures only the pages it has kept. SAME=1 does that
let requests = 0;
const SAME = typeof process !== "undefined" && process.env.SAME === "1";
const load = async (n: number, wait: number) => { if (wait) await sleep(wait); return { v: SAME ? 0 : ++requests, orders: orders(n) }; };
const seed = (data: unknown) => `<script type="application/json" id="seed">${JSON.stringify(data).replace(/</g, "\\u003c")}</script><wcs-state mount="page" state="seed"></wcs-state>`;
const list = (src: string) => `<wcs-state enable-ssr src="${src}"></wcs-state><p><b data-wcs="textContent: waiting"></b> waiting</p>
<table><tbody><template data-wcs="for: page.orders"><tr data-wcs="class.collected: .collected"><td data-wcs="textContent: .id"></td><td data-wcs="textContent: .name"></td><td data-wcs="textContent: .summary"></td><td data-wcs="textContent: .total|locale(en-US)"></td><td><button type="button" data-wcs="textContent: .action; onclick: toggle"></button></td></tr></template></tbody></table>`;
const layout = (body: unknown) => html`<!doctype html><html lang="en"><head><title>Bench</title></head><body>${body}</body></html>`;

const jsxList = components(jsx as never, "class"), reactList = components(createElement as never, "className");
const json = (data: unknown) => `<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;

export function benchApp({ file, ...given }: Loaders) {
  // once: an import() for each request is not free, even of a module that is loaded
  const kept: Partial<{ full: ReturnType<Loaders["full"]>; lite: ReturnType<Loaders["lite"]> }> = {};
  const loaders = { file, full: () => (kept.full ??= given.full()), lite: () => (kept.lite ??= given.lite()) };
  const app = new Hono();
  app.onError((e, c) => c.text(`ERR ${e.stack}`, 500));
  app.get("/api/orders", async (c) => c.json(await load(Number(c.req.query("n")), Number(c.req.query("wait") ?? 0))));
  app.get("/mem", (c) => { (globalThis as { gc?: () => void }).gc?.(); return c.json(typeof process.memoryUsage === "function" ? process.memoryUsage() : {}); });
  app.get("/:way", async (c) => {
    const way = c.req.param("way"), n = Number(c.req.query("n") ?? 20), wait = Number(c.req.query("wait") ?? 0);
    if (way === "html") {
      const data = await load(n, wait);
      return c.html(layout(html`<p><b>${data.orders.filter((o) => !o.collected).length}</b> waiting</p><table><tbody>${data.orders.map((o) => html`<tr class="${o.collected ? "collected" : ""}"><td>${o.id}</td><td>${o.name}</td><td>${o.summary}</td><td>${o.total.toLocaleString("en-US")}</td><td><button type="button">${o.collected ? "Mark as waiting" : "Mark as collected"}</button></td></tr>`)}</tbody></table>`));
    }
    if (way === "jsx" || way === "react") {
      const data = await load(n, wait);
      return c.html(layout(raw(json(data) + (way === "jsx" ? String(jsxList(data.orders)) : reactToString(reactList(data.orders))))));
    }
    const [kind, api] = way.split("-");
    const markup = api ? list("/bench-fetch.js") : seed(await load(n, wait)) + list("/bench.js");
    if (kind === "client") return c.html(layout(raw(markup)));
    const url = `http://127.0.0.1:${new URL(c.req.url).port}/x?n=${n}&wait=${wait}`;
    const common = { url, resolveModule: (u: URL) => loaders.file(u.pathname) };
    if (kind === "lite") return c.html(layout(raw(await (await loaders.lite()).renderToString(markup, common))));
    if (kind !== "auto" && kind !== "dom" && kind !== "domc") return c.notFound();
    return c.html(layout(raw(await (await loaders.full()).renderToString(markup, { ...common, renderer: kind === "auto" ? "auto" : "dom", concurrent: kind === "domc" }))));
  });
  return app;
}
