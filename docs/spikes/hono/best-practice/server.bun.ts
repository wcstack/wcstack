import { join } from "node:path";
import { serveStatic } from "@hono/bun";
import { compress } from "hono/compress";
import { createApp } from "./app.ts";

declare const Bun: { serve(options: object): unknown };
const root = join(import.meta.dirname, "public");
const port = Number(process.env.PORT ?? 3000);
const app = createApp({
  origin: process.env.ORIGIN ?? `http://localhost:${port}`,
  stateFile: (pathname) => join(root, pathname),
  files: serveStatic({ root }),
  before: [compress()],
});
Bun.serve({ port, fetch: app.fetch });
