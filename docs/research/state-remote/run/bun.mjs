// Research prototype: Bun: Bun.serve, which has the sockets too.
import { Socket } from "../app.mjs";
import { BEAT, HOST, openApp, PORT, untilEnd } from "./disk.mjs";

export async function run(dir) {
  const app = await openApp(dir), beats = new Set();
  const server = Bun.serve({
    port: PORT, hostname: HOST, idleTimeout: 120, maxRequestBodySize: 1 << 30,
    fetch(req, server) {
      if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return app.serve(req);
      if (!app.sameSite(req)) return new Response(null, { status: 401 });
      // (what is looked at again later: without the socket of the request)
      if (server.upgrade(req, { data: { req: new Request(req.url, { headers: [...req.headers] }) } })) return undefined;
      return new Response(null, { status: 400 });
    },
    websocket: {
      maxPayloadLength: 1 << 20, idleTimeout: Math.ceil((BEAT * 4) / 1000), sendPings: true,
      open(ws) { app.connect(ws.data.req, (ws.data.socket = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.getBufferedAmount() }))); beats.add(ws); },
      message(ws, d) { ws.data.socket.received(d); },
      close(ws) { beats.delete(ws); ws.data.socket.closed(); },
    },
  });
  // (Bun's own pings go out only shortly before its limit: a load balancer may be sooner)
  const beat = setInterval(() => { for (const ws of beats) ws.ping(); }, BEAT);
  beat.unref();
  untilEnd(async () => { const over = server.stop(); await app.end(); await Promise.race([over, new Promise((ok) => setTimeout(ok, 500))]); });
}
