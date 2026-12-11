// Deno: Deno.serve() with @hono/deno (Hono v5 moved the Deno adapter out of hono/deno into this package).
import { serveStatic } from "@hono/deno";
import type { Runtime } from "./runtime.ts";

declare const Deno: {
  version: { deno: string };
  serve(options: { port: number; onListen?: () => void }, handler: (request: Request) => Response | Promise<Response>): unknown;
};

export const deno: Runtime = {
  name: `Deno ${Deno.version.deno}`,
  serveStatic: (options) => serveStatic(options),
  drainByDefault: false,
  serve(app, port, ready) {
    Deno.serve({ port, onListen: ready }, app.fetch);
  },
};
