// ssr-news on Bun:  bun run server.bun.ts [--prod]   (the app is app.ts)
import { start } from "./app.ts";
import { bun } from "./runtime.bun.ts";

start(bun);
