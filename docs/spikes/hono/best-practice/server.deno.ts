// Deno.serve compresses by itself
import { join } from "node:path";
import { serveStatic } from "@hono/deno";
import { createApp } from "./app.ts";

declare const Deno: { serve(options: object, handler: unknown): unknown };
const root = join(import.meta.dirname!, "public");
const port = Number(process.env.PORT ?? 3000);
const app = createApp({
  origin: process.env.ORIGIN ?? `http://localhost:${port}`,
  stateFile: (pathname) => join(root, pathname),
  files: serveStatic({ root }),
});
Deno.serve({ port }, app.fetch);
