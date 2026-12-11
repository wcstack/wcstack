// ssr-news on Node:  node server.ts [--prod]   (the app is app.ts; Bun: server.bun.ts, Deno: server.deno.ts)
import { start } from "./app.ts";
import { node } from "./runtime.node.ts";

start(node);
