// Research prototype: `node serve.mjs <dir>` runs <dir>/server.html and serves <dir>/index.html.
import http from "node:http";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseFragment } from "parse5";
import { WebSocketServer } from "ws";
import { compile } from "@wcstack/server-lite";
import { parseBindTextsForElement } from "@wcstack/state/parser";
import { RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
import { createStateHub } from "./dist/server.mjs";
import { components } from "./components.mjs";

const dir = resolve(process.argv[2] ?? ".");
const routes = new Map();
const tags = parseFragment(readFileSync(join(dir, "server.html"), "utf8")).childNodes.filter((n) => n.tagName);
const attrs = (n) => Object.fromEntries(n.attrs.map((a) => [a.name, a.value]));

// the state first, then the components in the order written
const states = tags.filter((n) => n.tagName === "wcs-state");
if (states.length !== 1) throw new Error("server.html: one <wcs-state src>");
const src = attrs(states[0]).src;
const hub = createStateHub((await import(pathToFileURL(join(dir, src)).href)).default);
for (const n of tags) {
  if (n.tagName === "wcs-state") continue;
  const C = components[n.tagName];
  if (!C) throw new Error(`server.html: <${n.tagName}> is not a server component`);
  const { "data-wcs": text = "", ...rest } = attrs(n);
  const map = {};
  for (const b of parseBindTextsForElement(text)) {
    if (b.inFilters.length || b.outFilters.length || b.propModifiers.length) throw new Error(`<${n.tagName}>: filters and modifiers are not read here`);
    map[b.propName] = b.statePathName;
  }
  hub.bind(new C(rest, { dir, routes }), map);
}

const html = readFileSync(join(dir, "index.html"), "utf8");
const [, head, body, tail] = html.match(/^([\s\S]*<body[^>]*>)([\s\S]*)(<\/body>[\s\S]*)$/);
const page = compile(body, { states: { [src]: hub.current() } });
const file = (res, type, path) => res.writeHead(200, { "content-type": type }).end(readFileSync(path));

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://x");
    if (routes.has(pathname)) return await routes.get(pathname)(req, res);
    if (pathname === "/") { hub.current(); return res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(head + (await page.render({})) + tail); }
    if (pathname === "/client.js") return file(res, "text/javascript", new URL("./dist/client.js", import.meta.url));
    if (pathname === new URL(src, "http://x/").pathname) return file(res, "text/javascript", join(dir, src));
    res.writeHead(404).end();
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); }
});
new WebSocketServer({ server, path: "/wcs-state", maxPayload: 1 << 20, verifyClient: ({ origin, req }) => { try { return new URL(origin).host === req.headers.host; } catch { return false; } } })
  .on("connection", (ws) => { const s = hub.session(); new RemoteShellProxy(s, new WebSocketServerTransport(ws)); ws.on("close", () => s.close()); });
server.listen(process.env.PORT ?? 3000, () => console.log("ready"));
