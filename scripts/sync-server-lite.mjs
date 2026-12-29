#!/usr/bin/env node
// Copies what @wcstack/server and @wcstack/server-lite both run — reading a page and its state's code — from
// packages/server-lite/src into packages/server/src/lite/, as generated files (docs/server-lite-design.md §12).
//
// @wcstack/server draws a page as text with `renderer: "auto"`, by the same code. It carries a copy, as the packages do
// of io-core/, and does not depend on @wcstack/server-lite: a server install stays one package of ours and its state.
// A copy names @wcstack/server in what it says, and reads its version.
//
// Usage:
//   node scripts/sync-server-lite.mjs           # write the copies
//   node scripts/sync-server-lite.mjs --check   # fail if one is stale (packages/server/__tests__/lite.copies.test.ts)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const FROM = join(ROOT, "packages/server-lite/src");
const TO = join(ROOT, "packages/server/src/lite");
const FILES = ["budget.ts", "dataBlocks.ts", "loadState.ts", "location.ts", "page.ts", "plan.ts", "recent.ts", "stateModule.ts"];

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const copyOf = (file) =>
  "// ===========================================================================\n" +
  "// AUTO-GENERATED FILE - DO NOT EDIT.\n" +
  `// Generated from /packages/server-lite/src/${file} by scripts/sync-server-lite.mjs.\n` +
  "// Run `node scripts/sync-server-lite.mjs` after editing the source.\n" +
  "// ===========================================================================\n\n" +
  read(join(FROM, file))
    // (not the entries of other packages: @wcstack/fetch/server-lite)
    .replaceAll("@wcstack/server-lite", "@wcstack/server")
    .replaceAll("from './version'", "from '../version'");

mkdirSync(TO, { recursive: true });
const present = new Set(readdirSync(TO));
const unknown = [...present].filter((file) => !FILES.includes(file));
if (unknown.length > 0) {
  console.error(`packages/server/src/lite holds only generated copies; move out: ${unknown.join(", ")}`);
  process.exit(1);
}
const stale = FILES.filter((file) => !present.has(file) || read(join(TO, file)) !== copyOf(file));
if (process.argv.includes("--check")) {
  if (stale.length > 0) {
    console.error(`packages/server/src/lite is out of date: ${stale.join(", ")}\nRun \`node scripts/sync-server-lite.mjs\` and commit the result.`);
    process.exit(1);
  }
  console.log(`packages/server/src/lite is in sync (${FILES.length} files).`);
} else {
  for (const file of stale) writeFileSync(join(TO, file), copyOf(file));
  console.log(stale.length > 0 ? `synced ${stale.join(", ")}` : "nothing to do");
}
