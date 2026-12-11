// Bun: Bun.serve() with @hono/bun (Hono v5 moved the Bun adapter out of hono/bun into this package).
// Each render's own copy of state.js, which Bun needs, is ../hono-wcstack's (copyStateModulesOnBun).
import { serveStatic } from "@hono/bun";
import type { Runtime } from "./runtime.ts";

declare const Bun: {
  version: string;
  serve(options: { port: number; fetch: (request: Request, server: unknown) => Response | Promise<Response> }): unknown;
};

export const bun: Runtime = {
  name: `Bun ${Bun.version}`,
  serveStatic: (options) => serveStatic(options),
  serve(app, port, ready) {
    Bun.serve({ port, fetch: app.fetch });
    ready();
  },
};
