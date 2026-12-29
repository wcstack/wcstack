// Prototype (docs/server-languages-study.md): @wcstack/server-lite as one script for a JavaScript engine that is not Node.
// Copy this directory into one with esbuild and @wcstack/server-lite installed, then:  node renderer/build.mjs  ->  wcs-render.js
import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const outfile = "wcs-render.js";
await build({
  entryPoints: [here("entry.js")], outfile, bundle: true, minify: true, format: "iife", target: "es2022", logLevel: "error",
  alias: Object.fromEntries(["fs/promises", "url", "buffer", "path", "vm", "async_hooks"].map((name) => ["node:" + name, here("shims.js")])),
});
// goja does not parse `import()`, and no engine here could load a file with it.
const code = await readFile(outfile, "utf8");
const without = code.replace(/\bimport\(([\w.]+)(?:,\w+)?\)/g, 'Promise.reject(new Error("a state file cannot import another here: "+$1))');
if (without === code) throw new Error("no import() was found: has the bundle changed?");
await writeFile(outfile, without);
