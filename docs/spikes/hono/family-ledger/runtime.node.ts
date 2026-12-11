// Node: @hono/node-server.
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Runtime } from "./runtime.ts";

export const node: Runtime = {
  name: `Node ${process.version}`,
  serveStatic: (options) => serveStatic(options),
  drainByDefault: true,
  serve(app, port, ready) {
    serve({ fetch: app.fetch, port }, ready);
  },
};
