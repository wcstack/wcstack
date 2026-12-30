// Research prototype: Deno: Deno.serve, which has the sockets too.
import { Socket } from "../app.mjs";
import { BEAT, HOST, openApp, PORT, untilEnd } from "./disk.mjs";

export async function run(dir) {
  const app = await openApp(dir);
  const server = Deno.serve({ port: PORT, hostname: HOST, onListen() {}, onError(e) { console.error(e); return new Response(null, { status: 500 }); } }, (req) => {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return app.serve(req);
    if (!app.sameSite(req)) return new Response(null, { status: 401 });
    const kept = new Request(req.url, { headers: [...req.headers] }), { socket: ws, response } = Deno.upgradeWebSocket(req, { idleTimeout: BEAT / 1000 });
    ws.binaryType = "arraybuffer";
    const s = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.bufferedAmount });
    ws.onopen = () => app.connect(kept, s);
    ws.onmessage = (e) => { if ((typeof e.data === "string" ? e.data.length : e.data.byteLength) > 1 << 20) s.close(1009); else s.received(e.data); };
    ws.onclose = () => s.closed();
    ws.onerror = () => s.closed();
    return response;
  });
  untilEnd(async () => { const over = server.shutdown(); await app.end(); await Promise.race([over, new Promise((ok) => setTimeout(ok, 500))]); });
}
