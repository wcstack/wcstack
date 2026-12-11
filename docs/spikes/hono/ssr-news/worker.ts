// ssr-news on workerd — the Worker that `wrangler dev` runs (server.workers.ts starts it with the switches). The
// packages first (packages.workers.ts), then the app: the same app.ts as on Node, Bun and Deno.
import "./packages.workers.ts";
import { createApp } from "./app.ts";
import { workers } from "./runtime.workers.ts";

export default createApp(workers);
