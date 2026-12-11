// Bun: Bun.serve() with @hono/bun (Hono v5 moved the Bun adapter out of hono/bun into this package).
import { serveStatic } from "@hono/bun";
import type { Runtime } from "./runtime.ts";

declare const Bun: {
  version: string;
  serve(options: { port: number; idleTimeout?: number; fetch: (request: Request, server: unknown) => Response | Promise<Response> }): unknown;
};

export const bun: Runtime = {
  name: `Bun ${Bun.version}`,
  serveStatic: (options) => serveStatic(options),
  drainByDefault: false,
  serve(app, port, ready) {
    // idleTimeout: Bun.serve() closes a connection nothing went over for that many seconds — 10 unless set (9 to
    // 12 s, as measured), which is before the event stream's first heartbeat (15 s): the stream was cut, the page
    // said so and opened it again 3 s later, every 12 s. 0 is no such limit, as on Node and Deno, where a response
    // may stay quiet for as long as it likes.
    Bun.serve({ port, idleTimeout: 0, fetch: app.fetch });
    ready();
  },
};
