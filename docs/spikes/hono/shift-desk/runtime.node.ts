// Node: @hono/node-server, with the ws package for the WebSocket upgrade.
import { serve, upgradeWebSocket } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { WebSocketServer } from "ws";
import type { WebSocket } from "ws";
import type { Runtime } from "./runtime.ts";

export const node: Runtime = {
  name: `Node ${process.version}`,
  serveStatic: (options) => serveStatic(options),
  upgradeWebSocket,
  cutSocket: (ws) => (ws.raw as WebSocket).terminate(),          // the ws package's socket: no close frame
  serve(app, port, ready) {
    serve({ fetch: app.fetch, port, websocket: { server: new WebSocketServer({ noServer: true }) } }, ready);
  },
};
