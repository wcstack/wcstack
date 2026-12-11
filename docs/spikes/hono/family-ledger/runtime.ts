// What differs between the runtimes the app runs on: the server, static files, and whether an answer waits for
// the rest of the request body (app.ts). The rest of the app is the same code on Node, Bun and Deno. The entry
// chooses: server.ts (runtime.node.ts), server.bun.ts (runtime.bun.ts), server.deno.ts (runtime.deno.ts).
import type { Hono, MiddlewareHandler } from "hono";

export type Runtime = {
  name: string;
  serveStatic(options: { root: string }): MiddlewareHandler;
  /** Whether an answer waits for the rest of the request body unless DRAIN=0|1 says: on Node it has to
   *  (honojs/node-server#435); elsewhere the tests tell. */
  drainByDefault: boolean;
  serve(app: Hono<any>, port: number, ready: () => void): void;
};
