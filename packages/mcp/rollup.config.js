// Hand-written (registered as a DEVIATION in scripts/sync-package-configs.mjs):
// a node MCP server — no src/auto bootstrap, one library entry, the `wcs-mcp` bin
// entry and the module a page's worker thread runs (both of the others name it
// beside themselves); the wcstack packages, happy-dom, the MCP SDK and node built-ins stay
// external (they are the package's dependencies, resolved at run time).
import typescript from "@rollup/plugin-typescript";
import json from "@rollup/plugin-json";
import dts from "rollup-plugin-dts";

const external = (id) =>
  id.startsWith("@wcstack/") || id.startsWith("@wc-bindable/") || id.startsWith("@modelcontextprotocol/") || id === "happy-dom" || id.startsWith("node:");

const tsPlugin = () => [
  json(),
  typescript({
    tsconfig: "./tsconfig.json",
    declaration: false,
    declarationMap: false,
  }),
];

export default [
  // Library entry
  {
    input: "src/exports.ts",
    output: {
      file: "dist/index.esm.js",
      format: "esm",
      sourcemap: true,
    },
    external,
    plugins: tsPlugin(),
  },
  // `wcs-mcp` bin
  {
    input: "src/cli.ts",
    output: {
      file: "dist/wcs-mcp.mjs",
      format: "esm",
      sourcemap: true,
      banner: "#!/usr/bin/env node",
    },
    external,
    plugins: tsPlugin(),
  },
  // The module of a page's thread (src/threads.ts)
  {
    input: "src/page-thread.ts",
    output: {
      file: "dist/page-thread.js",
      format: "esm",
      sourcemap: true,
    },
    external,
    plugins: tsPlugin(),
  },
  // Type declarations
  {
    input: "src/exports.ts",
    output: {
      file: "dist/index.d.ts",
      format: "esm",
    },
    external,
    plugins: [json(), dts()],
  },
];
