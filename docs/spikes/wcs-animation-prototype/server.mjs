// Static server: public/ at the root, and this repository's committed dists at /vendor/<package>/
// (/vendor/state/auto.min.js is packages/state/dist/auto.min.js).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const publicRoot = fileURLToPath(new URL("./public/", import.meta.url));
const packages = fileURLToPath(new URL("../../../packages/", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function resolve(pathname) {
  const vendor = /^\/vendor\/([a-z-]+)\/(.+)$/.exec(pathname);
  const [root, rest] = vendor
    ? [join(packages, vendor[1], "dist") + sep, vendor[2]]
    : [publicRoot, pathname === "/" ? "index.html" : pathname.slice(1)];
  const path = normalize(join(root, rest));
  return path.startsWith(root) ? path : null;
}

export function start(port = 0) {
  const server = createServer(async (req, res) => {
    const path = resolve(decodeURIComponent(new URL(req.url, "http://localhost").pathname));
    if (!path) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) {
  const server = await start(Number(process.env.PORT ?? 8791));
  console.log(`http://127.0.0.1:${server.address().port}/`);
}
