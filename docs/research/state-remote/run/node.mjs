// Research prototype: Node.js: node:http, and `ws` for the sockets.
import http from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { WebSocketServer } from "ws";
import { Socket } from "../app.mjs";
import { BEAT, HOST, openApp, PORT, untilEnd } from "./disk.mjs";

/** `req` as a `Request`; null when it is none (a Host that is not one). */
export function asRequest(req) {
  const headers = new Headers(), raw = req.rawHeaders;
  for (let i = 0; i < raw.length; i += 2) try { headers.append(raw[i], raw[i + 1]); } catch { return null; }
  const has = req.method !== "GET" && req.method !== "HEAD";
  try { return new Request(`http://${req.headers.host ?? "localhost"}${req.url.startsWith("/") ? req.url : "/"}`, { method: req.method, headers, ...(has ? { body: Readable.toWeb(req), duplex: "half" } : {}) }); } catch { return null; }
}
export async function answer(req, res, response) {
  // (what is still being sent is not wanted: the connection ends with the answer)
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...(req.complete || req.method === "GET" || req.method === "HEAD" ? {} : { connection: "close" }) });
  if (!response.body) return res.end();
  try { await pipeline(Readable.fromWeb(response.body), res); } catch { /* the reader left */ }
}
export async function run(dir) {
  const app = await openApp(dir);
  const server = http.createServer(async (req, res) => {
    const r = asRequest(req);
    if (!r) return res.writeHead(400, { connection: "close" }).end();
    try { await answer(req, res, await app.serve(r)); } catch (e) { console.error(e); res.destroy(); }
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  server.on("upgrade", (req, socket, start) => {
    socket.on("error", () => {});
    const r = asRequest(req);
    if (!r || !app.sameSite(r)) return socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    sockets.handleUpgrade(req, socket, start, (ws) => {
      const s = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.bufferedAmount });
      ws.alive = true;
      ws.on("pong", () => { ws.alive = true; });
      ws.on("message", (d) => s.received(d));
      ws.on("close", () => s.closed());
      ws.on("error", () => s.closed());
      app.connect(r, s);
    });
  });
  setInterval(() => { for (const ws of sockets.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, BEAT).unref();
  // (longer than any load balancer keeps one: it is the one that ends it)
  server.keepAliveTimeout = 650_000;
  untilEnd(async () => { server.close(); server.closeIdleConnections(); await app.end(); });
  await new Promise((ok, no) => { server.once("error", no); server.listen(PORT, HOST, ok); });
}
