/**
 * Demo server for org-planner — みどり市 組織再編プランナー: 人事課's planner for a reorganization of the city office, in
 * Japanese. One page with a router: the organization as a tree you open, search and edit by keyboard or by dragging,
 * the same plan as an SVG chart you pan, zoom, fold and drag in, a 差分 and a 比較 against 現行, undo, and saving with
 * conflict detection — state ($recursion, a self-referential component) + router + fetch + storage + raf + debounce +
 * network.
 *
 *   node examples/org-planner/server.js                http://localhost:3000/ (PORT=… to change)
 *                                                      http://localhost:3000/?size=large  about 10,000 職員
 *   WCS_LOCAL=1 node examples/org-planner/server.js    the repository's packages/*\/dist instead of esm.run
 *
 * Node built-ins only (and examples/shared/server.js): nothing to install to run it. The organization is generated
 * the same on every start (server/data.js); the plans are in memory (and gone on POST /api/_test/reset).
 *
 * API (the author's, as written):
 *   GET    /api/org?size=normal|large        → { version, size, root } 現行
 *   GET    /api/plans                        → [{ id, name, basedOn, version, updatedAt }]
 *   POST   /api/plans { name, basedOn }      → 201 { id, version }  (a copy of 現行)
 *   GET    /api/plans/:id                    → { id, name, basedOn, version, root } | 404
 *   PUT    /api/plans/:id { version, name?, root? }  → { version } | 409 { error, version } | 400 (an invalid tree)
 *   DELETE /api/plans/:id                    → 204
 *   Every /api/* request may add ?delay=<ms> (answer later, up to 30 s). A body that is not JSON is 400.
 *
 * Test hooks (used by e2e/tests/org-planner.spec.ts):
 *   POST /api/_test/reset                    no plans, an empty log, no queued failures
 *   GET  /api/_test/log                      every API request since the last reset: { method, path, search, at }
 *   POST /api/_test/fail { path, status?, times? }   the next matching requests fail (a path ending in * is a prefix)
 */
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createDemoServer } from "../shared/server.js";
import { generateOrg, validateTree } from "./server/data.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC = join(__dirname, "public");
const REPO_ROOT = resolve(__dirname, "..", "..");
const PORT = Number(process.env.PORT || 3000);
const LOCAL = process.env.WCS_LOCAL === "1";

// ---------------------------------------------------------------- the author's API (server/server.js)
const ORG = { normal: generateOrg("normal"), large: generateOrg("large") };
const ORG_VERSION = "2026.04-genkou";

let plans;
let seq;
let log;
let failures;
function reset() {
  plans = new Map();
  seq = 0;
  log = [];
  failures = []; // { path, status, times }
}
reset();

function send(res, status, body) {
  if (status === 204) { res.writeHead(204); res.end(); return; }
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(text);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString("utf8");
  if (!s) return undefined;
  try { return JSON.parse(s); } catch { return Symbol.for("bad-json"); }
}

function planSummary(p) {
  return { id: p.id, name: p.name, basedOn: p.basedOn, version: p.version, updatedAt: p.updatedAt };
}

async function api(req, res, url) {
  const path = url.pathname;
  const method = req.method;
  const body = method === "GET" || method === "DELETE" ? undefined : await readBody(req);
  if (!path.startsWith("/api/_test/")) log.push({ method, path, search: url.search, at: Date.now() });

  const delay = Number(url.searchParams.get("delay") || 0);
  if (delay > 0) await new Promise((r) => setTimeout(r, Math.min(delay, 30000)));

  // test hooks
  if (path === "/api/_test/reset" && method === "POST") { reset(); return send(res, 200, { ok: true }); }
  if (path === "/api/_test/log" && method === "GET") return send(res, 200, log);
  if (path === "/api/_test/fail" && method === "POST") {
    if (!body || typeof body.path !== "string") return send(res, 400, { error: "path required" });
    failures.push({ path: body.path, status: Number(body.status || 500), times: Number(body.times || 1) });
    return send(res, 200, { ok: true });
  }

  const f = failures.find((x) => x.times > 0 && (x.path.endsWith("*") ? path.startsWith(x.path.slice(0, -1)) : path === x.path));
  if (f) { f.times--; return send(res, f.status, { error: `injected failure ${f.status}` }); }

  if (body === Symbol.for("bad-json")) return send(res, 400, { error: "invalid JSON" });

  if (path === "/api/org" && method === "GET") {
    const size = url.searchParams.get("size") === "large" ? "large" : "normal";
    return send(res, 200, { version: ORG_VERSION, size, root: ORG[size] });
  }
  if (path === "/api/plans" && method === "GET") {
    return send(res, 200, [...plans.values()].map(planSummary));
  }
  if (path === "/api/plans" && method === "POST") {
    const name = String(body?.name || "").trim() || "新しい案";
    const basedOn = body?.basedOn === "large" ? "large" : "normal";
    const id = `plan-${++seq}`;
    const plan = { id, name, basedOn, version: 1, updatedAt: new Date().toISOString(), root: structuredClone(ORG[basedOn]) };
    plans.set(id, plan);
    return send(res, 201, { id, version: plan.version });
  }
  const m = path.match(/^\/api\/plans\/([^/]+)$/);
  if (m) {
    const plan = plans.get(decodeURIComponent(m[1]));
    if (!plan) return send(res, 404, { error: "no such plan" });
    if (method === "GET") return send(res, 200, { id: plan.id, name: plan.name, basedOn: plan.basedOn, version: plan.version, root: plan.root });
    if (method === "DELETE") { plans.delete(plan.id); return send(res, 204); }
    if (method === "PUT") {
      if (!body || typeof body !== "object") return send(res, 400, { error: "body required" });
      if (body.version !== plan.version) return send(res, 409, { error: "version conflict", version: plan.version });
      if (body.root !== undefined) {
        const err = validateTree(body.root);
        if (err) return send(res, 400, { error: err });
        plan.root = body.root;
      }
      if (typeof body.name === "string" && body.name.trim()) plan.name = body.name.trim();
      plan.version++;
      plan.updatedAt = new Date().toISOString();
      return send(res, 200, { version: plan.version });
    }
  }
  return send(res, 404, { error: "not found" });
}

// ---------------------------------------------------------------- the pages
// WCS_LOCAL=1: the esm.run URLs become the repository's bundles (served below from packages/), each resolved through
// the package's own `exports` map (`https://esm.run/@wcstack/<pkg>/auto` → its `./auto` entry). The URLs are on the
// pages only (index.html and experiments/flat-tree.html); the modules import nothing from a CDN.
const exportsCache = new Map();

function localEntry(pkg, subpath) {
  if (!exportsCache.has(pkg)) {
    let map = null;
    try {
      map = JSON.parse(readFileSync(join(REPO_ROOT, "packages", pkg, "package.json"), "utf8")).exports ?? null;
    } catch {
      // not a package of this repository
    }
    exportsCache.set(pkg, map);
  }
  const target = exportsCache.get(pkg)?.["." + subpath];
  const file = typeof target === "string" ? target : target?.import ?? target?.default;
  return typeof file === "string" ? `/packages/${pkg}/${file.replace(/^\.\//, "")}` : null;
}

function localize(text) {
  if (!LOCAL) return text;
  return text.replace(
    /https:\/\/esm\.run\/@wcstack\/([\w-]+)((?:\/[\w-]+)*)(?=["'\s])/g,
    (match, pkg, subpath) => localEntry(pkg, subpath) ?? match,
  );
}

/** a page of public/ (the author's server sent the pages with `cache-control: no-cache`) */
async function sendPage(res, file) {
  const text = await readFile(file, "utf8").catch(() => null);
  if (text === null) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
  res.end(localize(text));
}

const server = createDemoServer({
  port: PORT,
  root: PUBLIC,
  async api(req, res, url) {
    const pathname = url.pathname;
    if (pathname.startsWith("/api/")) {
      try {
        await api(req, res, url);
      } catch (e) {
        console.error(e);
        if (!res.headersSent) send(res, 500, { error: String(e?.message || e) });
      }
      return true;
    }

    // ---- WCS_LOCAL=1: the bundles the pages name instead of esm.run ----
    if (LOCAL && pathname.startsWith("/packages/")) {
      const file = resolve(REPO_ROOT, "." + pathname);
      if (!file.startsWith(join(REPO_ROOT, "packages") + sep)) { res.writeHead(403); res.end("Forbidden"); return true; }
      const content = await readFile(file).catch(() => null);
      if (!content) { res.writeHead(404); res.end("Not found"); return true; }
      res.writeHead(200, { "Content-Type": file.endsWith(".map") ? "application/json" : "text/javascript; charset=utf-8" });
      res.end(content);
      return true;
    }

    // SPA fallback: every extensionless GET is the page (/, /node/<id>, /chart, /chart/node/<id>, /diff, /compare, …)
    if (extname(pathname) === "") {
      await sendPage(res, join(PUBLIC, "index.html"));
      return true;
    }
    if (extname(pathname) === ".html") {
      const file = resolve(PUBLIC, "." + decodeURIComponent(pathname));
      if (!file.startsWith(PUBLIC + sep)) { res.writeHead(403); res.end(); return true; }
      await sendPage(res, file);
      return true;
    }
    return false; // css/ and js/: the shared server serves the file
  },
  notes: [
    ...(LOCAL ? ["WCS_LOCAL=1: esm.run URLs rewritten to the local packages/*/dist"] : []),
    "組織ツリー: /   組織図: /chart   差分: /diff   比較: /compare   大きいデータ: /?size=large",
  ],
});
server.keepAliveTimeout = 5000;

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
