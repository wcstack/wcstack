// What differs between the runtimes the app runs on: the server, the WebSocket upgrade, static files, and a chat
// socket's end "as a crash does". The rest of the app is the same code on Node, Bun and Deno. The entry chooses:
// server.ts (runtime.node.ts), server.bun.ts (runtime.bun.ts), server.deno.ts (runtime.deno.ts).
import type { Hono, MiddlewareHandler } from "hono";
import type { UpgradeWebSocket, WSContext } from "hono/ws";

export type Runtime = {
  name: string;
  serveStatic(options: { root: string }): MiddlewareHandler;
  upgradeWebSocket: UpgradeWebSocket<any, any>;
  /** Ends a chat socket as a crash does where the runtime can (no close frame); elsewhere with a close code other
   *  than 1000, after which <wcs-ws auto-reconnect> reconnects as it does after a crash. */
  cutSocket(ws: WSContext): void;
  serve(app: Hono<any>, port: number, ready: () => void): void;
};

let current: Runtime | undefined;
export function useRuntime(runtime: Runtime): void {
  current = runtime;
}
export function runtime(): Runtime {
  if (!current) throw new Error("no runtime: start the app with server.ts, server.bun.ts or server.deno.ts");
  return current;
}
