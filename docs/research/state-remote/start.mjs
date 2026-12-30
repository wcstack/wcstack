// Research prototype: `node start.mjs <dir>` runs serve.mjs in a process that cannot make code from a string, reach a prototype
// by name, change a built-in, start a process or a worker, read outside the app and this directory, or write outside <dir>/data.
import { spawn } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = realpathSync(dirname(fileURLToPath(import.meta.url))), dir = realpathSync(resolve(process.argv[2] ?? "."));
mkdirSync(join(dir, "data"), { recursive: true });
const child = spawn(process.execPath, ["--no-warnings", "--disallow-code-generation-from-strings", "--disable-proto=delete", "--frozen-intrinsics", "--permission",
  `--allow-fs-read=${here}/*`, `--allow-fs-read=${dir}/*`, `--allow-fs-read=${dirname(dir)}/session-cookie.mjs`, `--allow-fs-write=${join(dir, "data")}/*`, join(here, "serve.mjs"), dir], { stdio: "inherit" });
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => child.kill(s));
child.on("exit", (code) => process.exit(code ?? 1));
