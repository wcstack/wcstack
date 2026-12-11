// Deno: Deno.serve() with @hono/deno (Hono v5 moved the Deno adapter out of hono/deno into this package).
import { serveStatic, upgradeWebSocket } from "@hono/deno";
import type { Runtime } from "./runtime.ts";

declare const Deno: {
  version: { deno: string };
  serve(options: { port: number; onListen?: () => void }, handler: (request: Request) => Response | Promise<Response>): unknown;
};

export const deno: Runtime = {
  name: `Deno ${Deno.version.deno}`,
  serveStatic: (options) => serveStatic(options),
  upgradeWebSocket,
  // Deno's server-side socket is a WebSocket of the web platform: there is no end without a close frame. Its
  // close() takes any code, even 1006, which a close frame must not carry (Chromium then reports 1006 and
  // wasClean false, as after a crash); 4000 is a code a frame may carry, and <wcs-ws> reconnects after anything
  // but 1000.
  cutSocket: (ws) => ws.close(4000, "dropped"),
  serve(app, port, ready) {
    Deno.serve({ port, onListen: ready }, app.fetch);
  },
};
