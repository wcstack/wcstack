import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { compress } from "hono/compress";
import { createApp } from "./app.ts";

const root = join(import.meta.dirname, "public");
const port = Number(process.env.PORT ?? 3000);
const app = createApp({
  origin: process.env.ORIGIN ?? `http://localhost:${port}`,
  stateFile: (pathname) => join(root, pathname),
  files: serveStatic({ root }),
  before: [compress()],
});
serve({ fetch: app.fetch, port }, () => console.log(`http://localhost:${port}`));
