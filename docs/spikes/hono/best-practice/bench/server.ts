// The bench's server on Node, Bun and Deno (LITE=<file>: another build of server-lite): PORT=… <runtime> bench/server.ts
import { fileURLToPath } from "node:url";
import { benchApp } from "./app.ts";
const here = fileURLToPath(new URL(".", import.meta.url));
const app = benchApp({ full: () => import("@wcstack/server"), lite: () => import(process.env.LITE ?? "@wcstack/server-lite"), file: (p) => here + p.slice(1) });
const port = Number(process.env.PORT ?? 5400);
const g = globalThis as any;
if (g.Bun) g.Bun.serve({ port, hostname: "127.0.0.1", fetch: app.fetch });
else if (g.Deno) g.Deno.serve({ port, hostname: "127.0.0.1" }, app.fetch);
else (await import("@hono/node-server")).serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
