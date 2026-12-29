import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");

// Opt-in: WCS_LOCAL=1 renders with the repository's own builds instead of the
// npm install — packages/server/dist (which resolves @wcstack/state to
// packages/state through packages/server/node_modules) — serves /packages/<pkg>/dist
// from the repo, and points the client at /packages/state/dist/auto.min.js
// instead of the pinned esm.run URL. Server and client then come from the same
// working tree, so a change can be verified before it is published. The default
// (npm + CDN) is the documented way to run this demo; nothing changes without it.
const LOCAL = process.env.WCS_LOCAL === "1";

const { renderToString } = LOCAL
  ? await import(pathToFileURL(join(REPO_ROOT, "packages", "server", "dist", "index.esm.js")).href)
  : await import("@wcstack/server");

// Mock data
const users = [
  { name: "Alice Johnson", role: "admin" },
  { name: "Bob Smith", role: "editor" },
  { name: "Charlie Davis", role: "viewer" },
  { name: "Diana Miller", role: "editor" },
  { name: "Ethan Wilson", role: "viewer" },
];

function jsonResponse(res, data, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

// --- SSR cache ---
let cachedHtml = null;

// --- Page rendering ---

// The client only hydrates when its @wcstack/state agrees with the server's on
// major.minor (Ssr.verifyVersion); otherwise it throws the server output away
// and renders from scratch. The version used here is whatever npm resolved for
// the transitive @wcstack/state, so the CDN tag cannot be left floating on
// `latest`. The rendered markup already carries it in <wcs-ssr version="...">,
// which is why the pin is read back from the output instead of imported —
// importing @wcstack/state in Node fails (it touches HTMLElement at load).
function stateScriptUrl(ssrBody) {
  if (LOCAL) return "/packages/state/dist/auto.min.js";
  const version = ssrBody.match(/<wcs-ssr\b[^>]*\sversion="([^"]+)"/)?.[1];
  return version
    ? `https://esm.run/@wcstack/state@${version}/auto`
    : "https://esm.run/@wcstack/state/auto";
}

function wrapPage(ssrBody) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>wcstack SSR Demo</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: system-ui, sans-serif; max-width: 800px; margin: 0 auto; padding: 2rem; color: #1a1a2e; }
    h1 { font-size: 1.5rem; margin-bottom: 1.5rem; }
    h2 { font-size: 1.1rem; margin: 0.75rem 0; color: #16213e; }
    hr { border: none; border-top: 1px solid #e0e0e0; margin: 1.5rem 0; }
    button { padding: 0.375rem 0.75rem; border: 1px solid #ddd; border-radius: 4px; background: white; cursor: pointer; font-size: 0.875rem; margin-right: 0.5rem; }
    button:hover { background: #f0f0f0; }
    .user-list { list-style: none; margin-top: 0.75rem; }
    .user-item { display: flex; justify-content: space-between; align-items: center; padding: 0.5rem 0.75rem; border-bottom: 1px solid #f0f0f0; }
    .user-item:last-child { border-bottom: none; }
    .user-name { font-weight: 500; }
    .role-badge { font-size: 0.75rem; padding: 2px 8px; border-radius: 12px; background: #e8eaf6; color: #3949ab; }
    .info-box { padding: 0.75rem; border-radius: 6px; margin-top: 0.5rem; background: #e8f5e9; color: #2e7d32; }
    .info-box.hidden { background: #fce4ec; color: #c62828; }
    .ssr-info { margin-bottom: 1.5rem; padding: 0.75rem; background: #fff3e0; border-radius: 6px; font-size: 0.875rem; color: #e65100; }
  </style>
</head>
<body>

<h1>wcstack SSR Demo</h1>
<div class="ssr-info">
  This page was server-side rendered. View source to see the SSR output with <code>&lt;wcs-ssr&gt;</code> tags.
</div>

${ssrBody}

<script type="module" src="${stateScriptUrl(ssrBody)}"></script>
</body>
</html>`;
}

async function loadTemplate() {
  return readFile(join(__dirname, "template.html"), "utf-8");
}

const PORT = Number(process.env.PORT || 3001);

// WCS_LOCAL=1 only: the client bundles (/packages/<pkg>/dist/…) from the repo.
async function serveLocalPackage(res, path) {
  const file = resolve(REPO_ROOT, "." + decodeURIComponent(path));
  // Path traversal guard: the resolved path must stay inside packages/.
  if (!file.startsWith(join(REPO_ROOT, "packages") + sep)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not Found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;

  if (LOCAL && path.startsWith("/packages/")) {
    return serveLocalPackage(res, path);
  }

  // API
  if (path === "/api/users") {
    return jsonResponse(res, users);
  }

  // SSR page (cached)
  if (path === "/" || path === "/index.html") {
    try {
      if (!cachedHtml) {
        const template = await loadTemplate();
        console.time("SSR render");
        cachedHtml = await renderToString(template, { baseUrl: `http://localhost:${PORT}` });
        console.timeEnd("SSR render");
        console.log("SSR render complete (%d bytes)", cachedHtml.length);
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(wrapPage(cachedHtml));
    } catch (e) {
      console.error("SSR error:", e);
      res.writeHead(500);
      res.end("SSR Error: " + e.message);
    }
    return;
  }

  // SSR page (no cache, for benchmarking)
  if (path === "/nocache") {
    try {
      const template = await loadTemplate();
      console.time("SSR render");
      const html = await renderToString(template, { baseUrl: `http://localhost:${PORT}` });
      console.timeEnd("SSR render");
      console.log("SSR render complete (%d bytes)", html.length);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(wrapPage(html));
    } catch (e) {
      console.error("SSR error:", e);
      res.writeHead(500);
      res.end("SSR Error: " + e.message);
    }
    return;
  }

  res.writeHead(404);
  res.end("Not Found");
});

// WCS_HOST: the address to listen on, as in the repository's examples/shared/server.js (#891)
server.listen(PORT, process.env.WCS_HOST, () => {
  console.log(`SSR Demo: http://localhost:${PORT}${LOCAL ? " (WCS_LOCAL: repository builds)" : ""}`);
  console.log(`No cache:  http://localhost:${PORT}/nocache`);
});
