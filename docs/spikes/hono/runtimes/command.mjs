// How the e2e runs start an app's server: RUNTIME=node (default) | bun | deno | workers, read by the apps'
// e2e/run.mjs and their own specs. Only Node's built-ins here, so any app can import it by its relative path.
//
// The binary: $BUN / $DENO when set, else one installed in this folder (`npm install` here), else the one on PATH.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const exe = process.platform === "win32" ? ".exe" : "";

export const RUNTIME = process.env.RUNTIME || "node";

const CANDIDATES = {
  bun: ["node_modules/bun/bin/bun", "node_modules/@oven/bun-windows-x64/bin/bun", "node_modules/@oven/bun-linux-x64/bin/bun"],
  deno: ["node_modules/deno/deno", "node_modules/@deno/win32-x64/deno", "node_modules/@deno/linux-x64/deno"],
};

export function binary(name) {
  const fromEnv = process.env[name.toUpperCase()];
  if (fromEnv) return fromEnv;
  for (const candidate of CANDIDATES[name] ?? []) {
    const path = join(here, candidate + exe);
    if (existsSync(path)) return path;
  }
  return name;
}

/**
 * wrangler's CLI, run by Node: $WRANGLER, else the one installed in this folder. Its inner cli.js, started as
 * bin/wrangler.js starts it — with an IPC channel, it exits when the process that started it goes away, and workerd
 * with it (a launcher killed on Windows gets no signal to pass on).
 */
export function wranglerCli() {
  return process.env.WRANGLER ?? join(here, "node_modules", "wrangler", "wrangler-dist", "cli.js");
}

/**
 * The command and its arguments that start an app's server on RUNTIME: server.ts on Node, server.bun.ts on Bun,
 * server.deno.ts on Deno — the three entries every app folder has — and server.workers.ts, which starts
 * `wrangler dev`, on workerd (only the apps that have one). `extra` goes after the entry.
 * @returns {[string, string[]]}
 */
export function serverCommand(appDir, extra = []) {
  switch (RUNTIME) {
    case "node": return [process.execPath, [join(appDir, "server.ts"), ...extra]];
    case "bun": return [binary("bun"), ["run", join(appDir, "server.bun.ts"), ...extra]];
    case "deno": return [binary("deno"), ["run", "-A", join(appDir, "server.deno.ts"), ...extra]];
    case "workers": {
      const launcher = join(appDir, "server.workers.ts");
      if (!existsSync(launcher)) throw new Error(`RUNTIME=workers: ${appDir} has no server.workers.ts`);
      return [process.execPath, [launcher, ...extra]];
    }
    default: throw new Error(`RUNTIME=${RUNTIME}: node, bun, deno or workers`);
  }
}
