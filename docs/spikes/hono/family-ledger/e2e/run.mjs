// Runs wcstack's own Playwright spec for examples/family-ledger (e2e/tests/family-ledger.spec.ts of this repository)
// against this server: the spec is the check that the Hono server behaves as the node:http original does.
// The spec is read from the repository on every run and only what names the original's files is replaced —
// no copy of it is kept here, so none can drift from the spec.
//
//   npm run test:e2e                 (extra arguments go to `playwright test`)
//   RUNTIME=bun npm run test:e2e     the server on Bun (server.bun.ts) or Deno (RUNTIME=deno, server.deno.ts);
//                                    ../runtimes/command.mjs says where the binary is looked for
//
// Needs Playwright's Chromium (`npx playwright install chromium`).
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RUNTIME, serverCommand } from "../../runtimes/command.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const appDir = resolve(here, "..");
// The checkout this app is in (docs/spikes/hono/family-ledger: four folders up).
// WCSTACK=<a wcstack checkout> reads the spec from there instead (another branch's spec, say).
const upstream = resolve(process.env.WCSTACK ?? resolve(appDir, "..", "..", "..", ".."), "e2e", "tests");
const generated = join(here, ".generated");

// In the generated spec REPO_ROOT (two folders up from the spec) is this app's folder.
const [command, args] = serverCommand(appDir);
console.log(`the server on ${RUNTIME}: ${command} ${args.join(" ")}`);
const replacements = [
  [`process.execPath, ["examples/family-ledger/server.js"]`, `${JSON.stringify(command)}, ${JSON.stringify(args)}`],
];
let spec = await readFile(join(upstream, "family-ledger.spec.ts"), "utf8");
for (const [original, replacement] of replacements) {
  if (!spec.includes(original)) throw new Error(`the upstream spec no longer holds ${original}: update e2e/run.mjs`);
  spec = spec.replace(original, replacement);
}

await rm(generated, { recursive: true, force: true });
await mkdir(generated, { recursive: true });
await writeFile(join(generated, "family-ledger.spec.ts"), spec);
await copyFile(join(upstream, "helpers.ts"), join(generated, "helpers.ts"));

const cli = join(appDir, "node_modules", "@playwright", "test", "cli.js");
const run = spawnSync(process.execPath, [cli, "test", "-c", join(here, "playwright.config.ts"), ...process.argv.slice(2)], {
  cwd: appDir,
  stdio: "inherit",
});
process.exit(run.status ?? 1);
