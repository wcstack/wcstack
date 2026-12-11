// family-ledger on Deno:  deno run -A server.deno.ts   (the app is app.ts)
import { start } from "./app.ts";
import { deno } from "./runtime.deno.ts";

start(deno);
