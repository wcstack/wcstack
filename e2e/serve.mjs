import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Serves the repository root so example pages load the locally built bundles
// (packages/*/dist) instead of the published CDN packages. Zero dependencies.
const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const PORT = Number(process.env.PORT || 4173);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

// Rewrite CDN references in HTML to the local dist bundles, so the tests verify
// the current working tree rather than whatever esm.run last published. Covers
// both <script src="https://esm.run/..."> and import-map entries (the regex runs
// over the whole HTML text, inline import maps included). An optional @version
// pin is dropped.
//
// The entry and any subpath (`/auto`, signals' `/dom`) resolve through the
// package's own `exports` map, so the page gets the file a bundler or the CDN
// would: `.` is index.esm.js, `./auto` is auto.min.js. A subpath the map does
// not name is left untouched.
//
// A package of another repository that an example loads from the CDN
// (@wc-bindable/core, websocket-chat's vanilla page) is served the same way
// from e2e/node_modules, when e2e/package.json lists it: the version is the one
// e2e/package-lock.json holds, and no test waits on the network. (The CDN once
// answered that page's import with an error: the page never connected, and the
// test passed only on its retry.) The examples' own servers still load it from
// the CDN.
const exportsCache = new Map();

/** The URL of the file `subpath` names in the `exports` of the package in `dir` (a folder of the repository). */
function entryOf(dir, subpath) {
  if (!exportsCache.has(dir)) {
    let map = null;
    try {
      map = JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf-8")).exports ?? null;
    } catch {
      // not there: leave its URLs alone
    }
    exportsCache.set(dir, map);
  }
  const target = exportsCache.get(dir)?.["." + subpath];
  const file = typeof target === "string" ? target : target?.import ?? target?.default;
  return typeof file === "string" ? `/${dir}/${file.replace(/^\.\//, "")}` : null;
}

const PINNED = Object.keys(JSON.parse(readFileSync(join(ROOT, "e2e", "package.json"), "utf-8")).devDependencies ?? {});
const PINNED_CDN = new RegExp(
  `https://esm\\.run/(${PINNED.map((name) => name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")})(?:@[^/"'\\s]+)?((?:/[\\w-]+)*)(?=["'\\s])`,
  "g",
);

function rewriteCdn(html) {
  return html
    .replace(
      /https:\/\/esm\.run\/@wcstack\/([\w-]+)(?:@[^/"'\s]+)?((?:\/[\w-]+)*)(?=["'\s])/g,
      (match, pkg, subpath) => entryOf(`packages/${pkg}`, subpath) ?? match,
    )
    .replace(PINNED_CDN, (match, name, subpath) => entryOf(`e2e/node_modules/${name}`, subpath) ?? match);
}

// ---------------------------------------------------------------------------
// API mocks. The example pages fetch root-relative /api/* URLs, and each
// example's own server.js hardcodes port 3000 (they cannot run side by side),
// so this server answers those routes itself. Response shapes mirror the
// corresponding examples/*/server.js; fixtures are minimal, with no artificial
// latency.
// ---------------------------------------------------------------------------

// examples/state-search — matched by name or category, empty query returns all.
const products = [
  { id: 1, name: "Mechanical Keyboard", category: "peripherals", price: 12800 },
  { id: 2, name: "Wireless Mouse", category: "peripherals", price: 5400 },
  { id: 3, name: '27" 4K Monitor', category: "displays", price: 48000 },
  { id: 4, name: "Noise-Cancelling Headphones", category: "audio", price: 32000 },
  { id: 5, name: "Portable SSD 1TB", category: "storage", price: 13800 },
];

// packages/fetch/examples/users-crud — list / detail / create.
const users = [
  { id: 1, name: "Alice Johnson", email: "alice@example.com", role: "admin" },
  { id: 2, name: "Bob Smith", email: "bob@example.com", role: "editor" },
  { id: 3, name: "Charlie Davis", email: "charlie@example.com", role: "viewer" },
  { id: 4, name: "Diana Miller", email: "diana@example.com", role: "editor" },
  { id: 5, name: "Ethan Wilson", email: "ethan@example.com", role: "viewer" },
];
let nextUserId = users.length + 1;
const ROLES = ["viewer", "editor", "admin"];

function json(res, data, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

// examples/state-sse-dashboard — a named "metric" SSE event every 300ms with a
// host-specific profile (?host=a|b), plus an occasional "deploy". Mirrors
// examples/state-sse-dashboard/server.js with a faster interval for tests.
// The active-connection counter is exposed at /api/metrics-connections so the
// spec can assert that a host switch really closes the superseded streams
// (ReadableStream cancel() → EventSource.close() propagation).
const SSE_HOSTS = {
  a: { cpuBase: 32, rpsBase: 120 },
  b: { cpuBase: 68, rpsBase: 480 },
};
let activeMetricsStreams = 0;

function handleMetrics(req, res, url) {
  const host = url.searchParams.get("host") === "b" ? "b" : "a";
  const profile = SSE_HOSTS[host];
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "Connection": "keep-alive",
  });
  res.write("retry: 3000\n\n");
  activeMetricsStreams++;
  let n = 0;
  const timer = setInterval(() => {
    if (res.destroyed || res.writableEnded) return; // close handler clears the timer
    n++;
    const cpu = profile.cpuBase + (n % 5);
    res.write(`event: metric\ndata: ${JSON.stringify({ host, cpu, rps: profile.rpsBase + n })}\n\n`);
    if (n % 8 === 0) {
      res.write(`event: deploy\ndata: ${JSON.stringify({ host, version: `v1.${n}.0` })}\n\n`);
    }
  }, 300);
  req.on("close", () => {
    activeMetricsStreams--;
    clearInterval(timer);
  });
}

async function handleApi(req, res, url) {
  const path = url.pathname;

  if (path === "/api/metrics" && req.method === "GET") {
    handleMetrics(req, res, url);
    return true; // streaming — res stays open, never res.end() here
  }

  if (path === "/api/metrics-connections" && req.method === "GET") {
    return json(res, { active: activeMetricsStreams });
  }

  if (path === "/api/search" && req.method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const hits = q
      ? products.filter(
          (p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q),
        )
      : products;
    return json(res, hits);
  }

  if (path === "/api/users" && req.method === "GET") {
    const role = url.searchParams.get("role");
    return json(res, role ? users.filter((u) => u.role === role) : users);
  }

  if (/^\/api\/users\/\d+$/.test(path) && req.method === "GET") {
    const id = Number(path.split("/").pop());
    const user = users.find((u) => u.id === id);
    if (user) return json(res, user);
    return json(res, { error: "User not found" }, 404);
  }

  if (path === "/api/users" && req.method === "POST") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return json(res, { error: "Name is required" }, 400);
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const role = ROLES.includes(body.role) ? body.role : "viewer";
    const newUser = { id: nextUserId++, name, email, role };
    users.push(newUser);
    return json(res, newUser, 201);
  }

  return false;
}

// ---------------------------------------------------------------------------
// SSR router demo (docs/ssr-router-design.md Phase 4). Renders the fixture body
// through @wcstack/server's renderToString per request, so the real-browser
// suite exercises SSR → client adoption end to end against the local dists
// (the e2e workflow rebuilds any dist whose src outpaces it).
//
// The state / router bundles are imported through *async* bootstrap loaders,
// not at module scope: their classes extend HTMLElement at module evaluation,
// which only exists after renderToString installs the DOM globals. The server
// bundle itself has no such dependency and can load eagerly.
// ---------------------------------------------------------------------------
const SSR_PAGES = { "/ssr-router": "ssr-router-body.html", "/ssr-router-index": "ssr-router-index-body.html" };
let ssrDeps = null;

async function loadSsrDeps() {
  if (!ssrDeps) {
    const dist = (pkg) =>
      pathToFileURL(join(ROOT, "packages", pkg, "dist", "index.esm.js")).href;
    const { renderToString } = await import(dist("server"));
    ssrDeps = {
      renderToString,
      bootstraps: [
        async () => (await import(dist("state"))).bootstrapState(),
        async () => (await import(dist("router"))).bootstrapRouter(),
      ],
    };
  }
  return ssrDeps;
}

async function handleSsrRouter(req, res, url) {
  const prefix = Object.keys(SSR_PAGES).find((p) => url.pathname === p || url.pathname.startsWith(p + "/"));
  if (prefix === undefined) {
    return false;
  }
  if (url.pathname === prefix) {
    res.writeHead(301, { Location: prefix + "/" + url.search });
    res.end();
    return true;
  }
  const { renderToString, bootstraps } = await loadSsrDeps();
  const template = await readFile(join(ROOT, "e2e", "fixtures", SSR_PAGES[prefix]), "utf-8");
  const body = await renderToString(template, {
    url: `http://127.0.0.1:${PORT}${url.pathname}${url.search}`,
    baseHref: `${prefix}/`,
    bootstraps,
  });
  const page = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>fixture: SSR router</title>
  <base href="${prefix}/">
  <script type="module" src="/packages/state/dist/auto.min.js"></script>
  <script type="module" src="/packages/router/dist/auto.min.js"></script>
</head>
<body>${body}
<script>
  // (runs while the page parses, before the deferred client modules: the nodes the server rendered,
  // which the spec checks are the ones still in the page after the client adopted it)
  window.__ssrNodes = Array.from(document.querySelectorAll("#product-links a, #product-links span, .kept"));
</script>
</body>
</html>`;
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(page);
  return true;
}

async function serveStatic(res, url) {
  // Path traversal guard: the resolved path must stay inside the repo root.
  let filePath = resolve(join(ROOT, decodeURIComponent(url.pathname)));
  if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  let stats;
  try {
    stats = await stat(filePath);
  } catch {
    res.writeHead(404);
    return res.end("Not Found");
  }

  if (stats.isDirectory()) {
    // Redirect to the trailing-slash form so relative URLs in the page resolve.
    if (!url.pathname.endsWith("/")) {
      res.writeHead(301, { Location: url.pathname + "/" + url.search });
      return res.end();
    }
    filePath = join(filePath, "index.html");
  }

  const ext = extname(filePath);
  let content;
  try {
    content = await readFile(filePath);
  } catch {
    res.writeHead(404);
    return res.end("Not Found");
  }
  if (ext === ".html") {
    content = rewriteCdn(content.toString("utf-8"));
  }
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  res.end(content);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    // No favicon in the examples; 204 keeps a 404 out of the console-error assert.
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204);
      return res.end();
    }

    if ((await handleApi(req, res, url)) !== false) return;

    if ((await handleSsrRouter(req, res, url)) !== false) return;

    return await serveStatic(res, url);
  } catch {
    res.writeHead(400);
    res.end("Bad Request");
  }
});

server.listen(PORT, () => {
  console.log(`e2e static server running at http://127.0.0.1:${PORT} (root: ${ROOT})`);
});
