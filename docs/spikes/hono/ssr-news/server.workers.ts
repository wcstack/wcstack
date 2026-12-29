// ssr-news on workerd (Cloudflare Workers' runtime), locally:  node server.workers.ts [--prod]
// The Worker is worker.ts; this starts `wrangler dev` on it (../runtimes: npm install there), the way the other
// entries start a server:
// - the switches of config.ts come from this process's environment and go to the worker as --var (workerd has no
//   environment of its own); --prod is SRI=1 and CSP=1, as config.ts reads it on the other runtimes
// - WCS_LOCAL=1 picks wrangler.local.jsonc (this repository's builds); otherwise wrangler.jsonc (the npm install).
//   WRANGLER_CONFIG=<a config in this folder> picks that one instead (another build of @wcstack/server, say)
// - state.js and template.html (and seed-check's two) go into .workers/modules first, the config's base_dir (the bundle's /bundle), and
//   what the app serves as files into .workers/assets (Workers static assets), at its URL path
// - "ssr-news: <origin>" once the worker answers, as start() in app.ts says it — what the e2e specs wait for
// Killed, it takes wrangler and workerd with it (../runtimes/command.mjs, wranglerCli).
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { wranglerCli } from "../runtimes/command.mjs";

const APP_DIR = fileURLToPath(new URL(".", import.meta.url));
// The wcstack checkout this app is in, four folders up — the one wrangler.local.jsonc's aliases name (a config has
// no way to take WCSTACK=<another checkout>, so this does not either).
const WCSTACK_ROOT = resolve(APP_DIR, "..", "..", "..", "..");
const env = { ...process.env };
if (process.argv.includes("--prod")) {
  env.SRI ??= "1";
  env.CSP ??= "1";
}
const PORT = Number(env.PORT || 3000);
const LOCAL = env.WCS_LOCAL === "1";

// ---- the worker's own modules and the static files. Several launchers may run at once (the e2e workers): a file
// is written only when it differs, and then whole (a rename), so that no worker reads one half written and no
// running wrangler sees a change.
const MODULES = join(APP_DIR, ".workers", "modules");
const ASSETS = join(APP_DIR, ".workers", "assets");
function place(from: string, to: string): void {
  const bytes = readFileSync(from);
  try {
    if (readFileSync(to).equals(bytes)) return;
  } catch { /* not there yet */ }
  mkdirSync(dirname(to), { recursive: true });
  const part = `${to}.${process.pid}.part`;
  writeFileSync(part, bytes);
  renameSync(part, to);
}
place(join(APP_DIR, "state.js"), join(MODULES, "state.js"));
place(join(APP_DIR, "template.html"), join(MODULES, "template.html"));
place(join(APP_DIR, "state.js"), join(ASSETS, "state.js"));
// /seed-check (seed-check.ts): its page and its state, the same way
place(join(APP_DIR, "seed-check.js"), join(MODULES, "seed-check.js"));
place(join(APP_DIR, "seed-check.html"), join(MODULES, "seed-check.html"));
place(join(APP_DIR, "seed-check.js"), join(ASSETS, "seed-check.js"));
if (LOCAL) {
  for (const pkg of ["fetch", "storage", "router", "state"]) {
    for (const file of ["auto.min.js", "auto.min.js.map"]) {
      place(join(WCSTACK_ROOT, "packages", pkg, "dist", file), join(ASSETS, "packages", pkg, "dist", file));
    }
  }
}

// ---- wrangler dev
const SWITCHES = ["WCS_LOCAL", "RENDERER", "DELAY", "CACHE_TTL", "CLIENT", "SRI", "CSP", "LOOPBACK", "PORT", "QUIET"];
const vars = SWITCHES.filter((name) => env[name]).flatMap((name) => ["--var", `${name}:${env[name]}`]);
const args = [
  "--no-warnings", wranglerCli(), "dev",
  "--config", env.WRANGLER_CONFIG || (LOCAL ? "wrangler.local.jsonc" : "wrangler.jsonc"),
  "--ip", "127.0.0.1", "--port", String(PORT), "--inspector-port", "0",
  // a local store of its own (SQLite underneath): wranglers started together in one folder (the e2e workers) took the
  // shared .wrangler/state in turn, and one now and then stopped with "database is locked: SQLITE_BUSY"
  "--persist-to", join(APP_DIR, ".wrangler", `state-${PORT}`),
  "--show-interactive-dev-session=false",
  // QUIET: the worker logs nothing itself; this keeps wrangler's own lines (a line per request) out too
  ...(env.QUIET ? ["--log-level", "warn"] : []),
  ...vars,
];
const wrangler = spawn(process.execPath, args, {
  cwd: APP_DIR,
  env: { ...env, WRANGLER_SEND_METRICS: "false" },
  stdio: ["ignore", "pipe", "pipe", "ipc"],
});

// Until the worker answers, wrangler's output is kept, and shown only if it stops; then it is passed through.
let ready = false;
let early = "";
wrangler.stdout!.on("data", (chunk: Buffer) => (ready ? process.stdout.write(chunk) : (early += chunk)));
wrangler.stderr!.on("data", (chunk: Buffer) => (ready ? process.stderr.write(chunk) : (early += chunk)));
wrangler.on("exit", (code) => {
  if (!ready) {
    process.stderr.write(early);
    // the e2e specs do not show a server's stderr: keep what wrangler said where it can be read
    writeFileSync(join(APP_DIR, ".workers", `failed-${PORT}.log`), early);
  }
  process.exit(code ?? 1);
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => wrangler.kill(signal));

// The app answers /favicon.ico with 204 itself: a 204 there means the worker is up, not only wrangler's proxy.
for (const deadline = Date.now() + 120_000; ;) {
  const res = await fetch(`http://127.0.0.1:${PORT}/favicon.ico`).catch(() => null);
  if (res?.status === 204) break;
  if (Date.now() > deadline) {
    process.stderr.write(early + "\nssr-news (workers): the worker did not answer in 120 s\n");
    wrangler.kill();
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 300));
}
ready = true;
const version = JSON.parse(readFileSync(join(dirname(wranglerCli()), "..", "package.json"), "utf8")).version;
console.log(`ssr-news: http://localhost:${PORT}${LOCAL ? " (WCS_LOCAL: repository builds)" : ""}${env.LOOPBACK === "1" ? " (LOOPBACK)" : ""} — workerd (wrangler ${version})`);
