// Bun: Bun.serve() with @hono/bun (Hono v5 moved the Bun adapter out of hono/bun into this package).
// Bun.serve() hands app.fetch its server as the second argument, which is what upgradeWebSocket() upgrades with.
import { serveStatic, upgradeWebSocket, websocket } from "@hono/bun";
import type { Runtime } from "./runtime.ts";

declare const Bun: {
  version: string;
  serve(options: { port: number; idleTimeout?: number; fetch: (request: Request, server: unknown) => Response | Promise<Response>; websocket: unknown }): unknown;
};

export const bun: Runtime = {
  name: `Bun ${Bun.version}`,
  serveStatic: (options) => serveStatic(options),
  upgradeWebSocket,
  cutSocket(ws) {
    const raw = ws.raw as { terminate?: () => void } | undefined;   // Bun's ServerWebSocket
    if (typeof raw?.terminate === "function") raw.terminate();
    else ws.close(4000, "dropped");
  },
  serve(app, port, ready) {
    // idleTimeout: Bun.serve() closes a connection nothing went over for that many seconds — 10 unless set (9 to
    // 12 s, as measured). The event stream has no heartbeat and the desk makes a ticket every 20 s: the stream was
    // cut after every event, the page said so and opened it again. 0 is no such limit, as on Node and Deno, where
    // a response may stay quiet for as long as it likes. (The limit is not the chat's: a WebSocket nothing is said
    // over stays open — Bun pings it by itself.)
    Bun.serve({ port, idleTimeout: 0, fetch: app.fetch, websocket });
    ready();
  },
};
