// node bench/memory.mjs — RSS of the server after rounds of ROUND renders of the 20-row page (WAY, default lite)
import { execSync, spawn } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { RUNTIME, binary, wranglerCli } from "../../runtimes/command.mjs";
const dir = fileURLToPath(new URL(".", import.meta.url)), port = Number(process.env.PORT ?? 5450);
const [cmd, args] = {
  node: [process.execPath, ["--expose-gc", dir + "server.ts"]], bun: [binary("bun"), ["run", dir + "server.ts"]], deno: [binary("deno"), ["run", "-A", dir + "server.ts"]],
  workers: [process.execPath, [wranglerCli(), "dev", "--config", dir + "wrangler.jsonc", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0", "--log-level", "error", "--show-interactive-dev-session=false", "--persist-to", `/tmp/wr-${port}`]],
}[RUNTIME];
const child = spawn(cmd, args, { cwd: dir, env: { ...process.env, PORT: String(port), WRANGLER_SEND_METRICS: "false", NODE_NO_WARNINGS: "1" }, stdio: ["ignore", "ignore", "ignore", ...(RUNTIME === "workers" ? ["ipc"] : [])] });
process.on("exit", () => child.kill());
const agent = new http.Agent({ keepAlive: true });
const get = (path) => new Promise((ok, no) => http.get({ host: "127.0.0.1", port, path, agent }, (r) => { let b = ""; r.on("data", (d) => (b += d)); r.on("end", () => (r.statusCode === 200 ? ok(b) : no(new Error(b)))); }).on("error", no));
for (let i = 0; ; i++) try { await get("/html?n=1"); break; } catch (e) { if (i > 100) throw e; await new Promise((r) => setTimeout(r, 200)); }
// the runtime's own process: workerd is a grandchild
const tree = (pid) => [pid, ...execSync(`ps -o pid= --ppid ${pid} || true`).toString().split("\n").filter(Boolean).flatMap((p) => tree(Number(p)))];
const rss = () => { const all = tree(child.pid).map((p) => execSync(`ps -o rss=,comm= -p ${p} || true`).toString().trim()).filter((l) => RUNTIME !== "workers" || l.includes("workerd")); return Math.round(all.reduce((s, l) => s + parseInt(l), 0) / 1024); };
const way = process.env.WAY ?? "lite", round = Number(process.env.ROUND ?? 3000), out = [];
for (let r = 0; r < 6; r++) {
  let left = round; await Promise.all(Array.from({ length: 8 }, async () => { while (left-- > 0) await get(`/${way}?n=20`); }));
  if (RUNTIME !== "workers") await get("/mem");
  out.push(rss());
}
console.log(RUNTIME, way, `RSS MiB after each ${round} renders:`, out.join(" "));
process.exit(0);
