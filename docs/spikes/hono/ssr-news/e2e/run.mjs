// Runs wcstack's own Playwright spec for examples/ssr-news (e2e/tests/ssr-news.spec.ts of this repository) against
// this server: the spec is the check that the Hono server behaves as the node:http original does.
// The spec is read from the repository on every run and only the file it starts is replaced — no copy of it is
// kept here, so none can drift from the spec.
//
//   npm run test:e2e                 (extra arguments go to `playwright test`)
//   LOOPBACK=1 npm run test:e2e      (the render's requests over HTTP, as the original)
//   RUNTIME=bun npm run test:e2e     the server on Bun (server.bun.ts), Deno (RUNTIME=deno, server.deno.ts) or
//                                    workerd (RUNTIME=workers, server.workers.ts: wrangler dev);
//                                    ../runtimes/command.mjs says where the binary is looked for
//
// Needs: `npm ci --omit=dev` in this repository's packages/server (the spec runs with WCS_LOCAL=1, and the
// repository's server build imports happy-dom), and Playwright's Chromium (`npx playwright install chromium`).
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RUNTIME, serverCommand } from "../../runtimes/command.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const appDir = resolve(here, "..");
// The checkout this app is in (docs/spikes/hono/ssr-news: four folders up).
// WCSTACK=<a wcstack checkout> reads the spec from there instead (another branch's spec, say).
const upstream = resolve(process.env.WCSTACK ?? resolve(appDir, "..", "..", "..", ".."), "e2e", "tests");
const generated = join(here, ".generated");

const original = `process.execPath, ["examples/ssr-news/server.js"]`;
const spec = await readFile(join(upstream, "ssr-news.spec.ts"), "utf8");
if (!spec.includes(original)) {
  throw new Error(`the upstream spec no longer starts ${original}: update e2e/run.mjs`);
}
const [command, args] = serverCommand(appDir);
console.log(`the server on ${RUNTIME}: ${command} ${args.join(" ")}`);

await rm(generated, { recursive: true, force: true });
await mkdir(generated, { recursive: true });
await writeFile(join(generated, "ssr-news.spec.ts"), spec.replace(original, `${JSON.stringify(command)}, ${JSON.stringify(args)}`));
await copyFile(join(upstream, "helpers.ts"), join(generated, "helpers.ts"));

const cli = join(appDir, "node_modules", "@playwright", "test", "cli.js");
const run = spawnSync(process.execPath, [cli, "test", "-c", join(here, "playwright.config.ts"), ...process.argv.slice(2)], {
  cwd: appDir,
  stdio: "inherit",
});
process.exit(run.status ?? 1);
