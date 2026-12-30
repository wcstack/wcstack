// Research prototype: `node start.mjs <dir>` (or bun, or deno run -A) runs serve.mjs in a process that cannot make code from a string, reach
// a prototype by name, change a built-in, start a process or a worker, read outside the app and this directory, or write outside
// <dir>/data. RUNTIME=node|bun|deno: in another runtime than this one.
import { spawn } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = realpathSync(dirname(fileURLToPath(import.meta.url))), dir = realpathSync(resolve(process.argv[2] ?? ".")), data = join(dir, "data"), serve = join(here, "serve.mjs");
const mine = globalThis.Bun ? "bun" : globalThis.Deno ? "deno" : "node", runtime = process.env.RUNTIME ?? mine;
try { mkdirSync(data, { recursive: true }); } catch (e) { if (e.code !== "EROFS" && e.code !== "EACCES") throw e; }
const reads = [here, dir, `${dirname(dir)}/session-cookie.mjs`];
const args = {
  node: ["--no-warnings", "--disallow-code-generation-from-strings", "--disable-proto=delete", "--frozen-intrinsics", "--permission", ...reads.map((p) => `--allow-fs-read=${p}${p.endsWith(".mjs") ? "" : "/*"}`), `--allow-fs-write=${data}/*`],
  deno: ["run", "--quiet", "--no-prompt", "--no-remote", "--node-modules-dir=manual", "--v8-flags=--disallow-code-generation-from-strings", "--allow-net", "--allow-env", "--allow-sys", `--allow-read=${reads}`, `--allow-write=${data}`],
  bun: ["--no-install"],
}[runtime];
if (!args) throw new Error(`RUNTIME=${runtime}: node, bun or deno`);
const program = runtime === mine ? process.execPath : process.env[`${runtime.toUpperCase()}_PATH`] ?? runtime;
const child = spawn(program, [...args, serve, dir], { stdio: "inherit" });
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
child.on("exit", (code) => process.exit(code ?? 1));
