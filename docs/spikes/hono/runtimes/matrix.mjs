// Runs the apps' e2e over the whole matrix — app × runtime × mode — one cell after another, and prints a line per
// cell. A cell is the app's own `node e2e/run.mjs` with RUNTIME set (and LOOPBACK=1 or CSP=1, for ssr-news).
//
//   node matrix.mjs                       every cell: ssr-news on node, bun, deno, workers × default, LOOPBACK, CSP;
//                                         shift-desk and family-ledger on node, bun, deno (18 cells, about 5 minutes)
//   node matrix.mjs --only=ssr-news --runtimes=bun,deno --modes=default
//   node matrix.mjs --label=after-4.35    the logs go to .matrix/<label>/, one per cell (default: the time)
//   node matrix.mjs -- --workers=4        what follows -- goes to `playwright test` in every cell
//
// One cell at a time: an app's specs take fixed ports, and some tests are sensitive to load (shift-desk's README).
// The exit status is 0 when every cell's is — family-ledger on Bun has one test that fails (its README), so a run
// of everything ends with 1.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(here, "..");
const CELL_TIMEOUT_MS = 12 * 60_000;

const MODES = { default: {}, LOOPBACK: { LOOPBACK: "1" }, CSP: { CSP: "1" } };
const PLAN = {
  "ssr-news": { runtimes: ["node", "bun", "deno", "workers"], modes: ["default", "LOOPBACK", "CSP"] },
  "shift-desk": { runtimes: ["node", "bun", "deno"], modes: ["default"] },
  "family-ledger": { runtimes: ["node", "bun", "deno"], modes: ["default"] },
};

const argv = process.argv.slice(2);
const split = argv.indexOf("--");
const flags = split < 0 ? argv : argv.slice(0, split);
const passed = split < 0 ? [] : argv.slice(split + 1);
const flag = (name) => flags.find((f) => f.startsWith(`--${name}=`))?.slice(name.length + 3);
const list = (name) => flag(name)?.split(",");
const [only, runtimes, modes] = [list("only"), list("runtimes"), list("modes")];
const label = flag("label") ?? new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

const cells = Object.entries(PLAN)
  .filter(([app]) => !only || only.includes(app))
  .flatMap(([app, plan]) =>
    plan.runtimes
      .filter((runtime) => !runtimes || runtimes.includes(runtime))
      .flatMap((runtime) => plan.modes.filter((mode) => !modes || modes.includes(mode)).map((mode) => ({ app, runtime, mode }))));
if (cells.length === 0) {
  console.error("no cell matches: --only=ssr-news,shift-desk,family-ledger --runtimes=node,bun,deno,workers --modes=default,LOOPBACK,CSP");
  process.exit(2);
}

const logDir = join(here, ".matrix", label);
mkdirSync(logDir, { recursive: true });
const plain = (text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

function runCell({ app, runtime, mode }) {
  return new Promise((done) => {
    const log = join(logDir, `${app}-${runtime}-${mode}.log`);
    const out = createWriteStream(log);
    const env = { ...process.env, ...MODES[mode], RUNTIME: runtime };
    delete env.FORCE_COLOR;
    const started = Date.now();
    const child = spawn(process.execPath, ["e2e/run.mjs", ...passed], { cwd: join(ROOT, app), env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // the tree this cell started: the playwright run, its workers, the servers they spawned
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      else child.kill("SIGKILL");
    }, CELL_TIMEOUT_MS);
    child.on("close", (exit) => {
      clearTimeout(timer);
      out.end(() => {
        const text = plain(readFileSync(log, "utf8"));
        const counts = {};
        for (const m of text.matchAll(/^\s+(\d+) (passed|failed|flaky|skipped|did not run|interrupted)\b/gm)) counts[m[2]] = Number(m[1]);
        // playwright's summary lists the titles under "N failed" / "N flaky"
        const failing = [];
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const head = /^\s+\d+ (failed|flaky|interrupted)\s*$/.exec(lines[i]);
          if (!head) continue;
          for (let j = i + 1; j < lines.length && /^\s+\[/.test(lines[j]); j++) failing.push(`${head[1]}: ${lines[j].trim().replace(/\s*─+$/, "")}`);
        }
        done({ app, runtime, mode, exit, timedOut, seconds: Math.round((Date.now() - started) / 1000), counts, failing, log });
      });
    });
  });
}

console.log(`${cells.length} cells; logs in ${logDir}`);
const results = [];
for (const cell of cells) {
  const r = await runCell(cell);
  results.push(r);
  const tally = ["passed", "failed", "flaky", "skipped", "did not run", "interrupted"]
    .filter((k) => r.counts[k] !== undefined).map((k) => `${r.counts[k]} ${k}`).join(", ");
  console.log(`${r.app.padEnd(14)} ${r.runtime.padEnd(8)} ${r.mode.padEnd(9)} ${tally || "(no summary — see the log)"}${r.timedOut ? "  TIMED OUT" : ""}  ${r.seconds}s`);
  for (const title of r.failing) console.log(`    ${title}`);
}
writeFileSync(join(logDir, "results.json"), JSON.stringify(results, null, 1));
const bad = results.filter((r) => r.exit !== 0);
console.log(`\n${results.length - bad.length} of ${results.length} cells ended with 0.`);
process.exit(bad.length ? 1 : 0);
