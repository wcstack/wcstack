// family-ledger on Bun:  bun run server.bun.ts   (the app is app.ts)
import { start } from "./app.ts";
import { bun } from "./runtime.bun.ts";

start(bun);
