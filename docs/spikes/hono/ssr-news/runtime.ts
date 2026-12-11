// What differs between the runtimes the app runs on: the server and static files. The rest — renderToString(),
// the in-process answers to a render's own requests, the API — is the same code on Node, Bun and Deno. The entry
// chooses: server.ts (runtime.node.ts), server.bun.ts (runtime.bun.ts), server.deno.ts (runtime.deno.ts).
import type { Hono, MiddlewareHandler } from "hono";

export type Runtime = {
  name: string;
  /** root: a folder; path: one file in it (joined to root, as Hono's own serveStatic does). */
  serveStatic(options: { root: string; path?: string }): MiddlewareHandler;
  serve(app: Hono<any>, port: number, ready: () => void): void;
};
