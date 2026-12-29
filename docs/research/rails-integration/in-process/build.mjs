// Prototype (docs/rails-integration-study.md §6): @wcstack/server-lite as one script for a JavaScript engine that is
// not Node. Needs esbuild and @wcstack/server-lite where it is run:  node build.mjs  ->  wcs.js
//
// The host gives `ORIGIN`, `host.file(pathname)` (the file of a `<wcs-state src>`, or null) and `host.read(path)`.
import { build } from "esbuild";

const node = {
  // (one render at a time: nothing to keep apart)
  "async_hooks": `export class AsyncLocalStorage { getStore() {} run(_, f) { return f(); } }`,
  "buffer": `export const Buffer = {};`,
  "path": `export const dirname = (p) => p.replace(/\\/[^/]*$/, "") || "/";`,
  "url": `export const fileURLToPath = (u) => decodeURIComponent(new URL(u).pathname); export const pathToFileURL = (p) => new URL("file://" + encodeURI(p));`,
  "vm": `export const constants = {}; export const compileFunction = (body, names, { filename }) => (0, eval)("(function (" + names + ") { " + body + " })\\n//# sourceURL=" + filename);`,
  "fs/promises": `export const readFile = async (path) => host.read(path);`,
};

await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import ${JSON.stringify(new URL("./shims.mjs", import.meta.url).pathname)};
      import { renderToString } from "@wcstack/server-lite";
      globalThis.start = (html, path) => {
        globalThis.done = undefined;
        const resolveModule = (url) => (url.origin === ORIGIN ? host.file(url.pathname) : null);
        renderToString(html, { url: ORIGIN + path, timeoutMs: 0, resolveModule })
          .then((html) => { done = { html }; }, (error) => { done = { error: String(error.message) }; });
      };`,
  },
  bundle: true, format: "iife", minify: true, outfile: "wcs.js", logOverride: { "direct-eval": "silent" },
  plugins: [{
    name: "node",
    setup(b) {
      b.onResolve({ filter: /^node:/ }, ({ path }) => ({ path: path.slice(5), namespace: "node" }));
      b.onLoad({ filter: /.*/, namespace: "node" }, ({ path }) => ({ contents: node[path] }));
    },
  }],
});
