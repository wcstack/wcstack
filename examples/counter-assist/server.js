/**
 * Demo server for counter-assist — みどり市 窓口支援コンソール: the 市民課 counters' internal tools, in Japanese.
 * The staff's console (問い合わせ `/`: an assistant's answer streamed in as Markdown through a sanitizer; 取り込み
 * `/import`: a CSV of up to 500,000 rows read and validated in a worker), a call display on @wcstack/signals and its
 * control page on @wcstack/state, both on one SSE stream — state + router + fetch + storage + worker + sse + signals.
 *
 *   node examples/counter-assist/server.js                http://localhost:3000/ (PORT=… to change)
 *   WCS_LOCAL=1 node examples/counter-assist/server.js    the repository's packages/*\/dist instead of esm.run
 *
 * Node built-ins only (and examples/shared/server.js): nothing to install to run it. The data is in memory and the
 * same on every start (and on every POST /api/_test/reset).
 *
 * API (the author's, as written):
 *   POST /api/ask { question, history }      → NDJSON: {type:"source"|"token"|"done"|"error", …} per line
 *   GET  /api/districts | /api/items        the masters for the import's rules
 *   POST /api/import/batches { key, rows }  → { accepted, duplicates } | { …, replayed: true } for a known key
 *   GET  /api/import/summary                → { registered, batches }
 *   GET  /api/queue/stream                  server-sent events: snapshot (on every connect), call, waiting, counters
 *   GET  /api/counters                      POST /api/counters/:id { name }
 *   POST /api/queue/take                    → { number }
 *   POST /api/queue/call { counter }        → { number } | 409 nobody waiting
 *   Every /api/* request may add ?delay=<ms> (answer later).
 *
 * Test hooks (used by e2e/tests/counter-assist.spec.ts):
 *   POST /api/_test/reset                   the data again; the log, the queued shapes and failures, the queue streams end
 *   GET  /api/_test/log                     every API request and stream open / close since the last reset
 *   GET  /api/_test/open                    → { ask, queue } streams open now
 *   POST /api/_test/stream { tokenMs?, length?, failAfter?, stallAfter?, closeAfter?, malformedAfter?, status?, times? }
 *                                           the shape of the next answers
 *   POST /api/_test/fail { path, status?, times? }   the next matching requests fail
 *   POST /api/_test/drop                    cuts every queue stream (the browsers reconnect)
 */
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createDemoServer } from "../shared/server.js";
import { DISTRICTS, ITEMS, COUNTERS } from "./server/data.js";
import { buildAnswer, rng } from "./server/answers.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC = join(__dirname, "public");
const REPO_ROOT = resolve(__dirname, "..", "..");
const PORT = Number(process.env.PORT || 3000);
const LOCAL = process.env.WCS_LOCAL === "1";

// The page's Content-Security-Policy: a second wall behind the sanitizer.
// - scripts only from this server, esm.run (the wcstack lines; it redirects to jsDelivr) and the pinned jsDelivr files
// - images only from this server (blob: for nothing; data: not allowed)
// - no frames, objects, forms posting anywhere, no inline styles from content
// - Trusted Types: every HTML sink must go through our sanitizing policy ("midori-answer");
//   "wcstack" signs the worker URL (docs/csp.md §7); "dompurify" is DOMPurify's own policy.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://esm.run https://cdn.jsdelivr.net",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'self'",
  "require-trusted-types-for 'script'",
  "trusted-types midori-answer wcstack dompurify",
].join("; ");

// ---------------------------------------------------------------- state
function freshState() {
  const waiting = [];
  for (let n = 1001; n <= 1005; n++) waiting.push(n);
  return {
    log: [],
    shapes: [], // queued /api/_test/stream shapes
    fails: [], // queued /api/_test/fail
    counters: COUNTERS.map((c) => ({ ...c })),
    queue: { current: Object.fromEntries(COUNTERS.map((c) => [c.id, null])), last: [], waiting, next: 1006 },
    registered: new Set(),
    batches: new Map(), // key -> { accepted, duplicates }
  };
}
let S = freshState();
const askStreams = new Map(); // id -> { client, close() }
const queueStreams = new Set(); // res

function log(entry) {
  S.log.push({ t: Date.now(), ...entry });
  if (S.log.length > 20000) S.log.splice(0, S.log.length - 20000);
}

// ---------------------------------------------------------------- helpers
function sendJson(res, status, body, extra = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra });
  res.end(JSON.stringify(body));
}
async function readBody(req, limit = 50 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("too large"), { status: 413 });
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("invalid JSON"), { status: 400 });
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function clientOf(req) {
  return req.headers["x-client-id"] || req.socket.remoteAddress || "?";
}

// ---------------------------------------------------------------- /api/ask
async function handleAsk(req, res) {
  const body = await readBody(req);
  const question = typeof body.question === "string" ? body.question : "";
  if (!question.trim()) return sendJson(res, 400, { error: "質問が空です" });
  const client = clientOf(req);
  const active = [...askStreams.values()].filter((s) => s.client === client).length;
  if (active >= 3) return sendJson(res, 429, { error: "同時に生成できる回答は3件までです" });

  let shape = {};
  if (S.shapes.length) {
    shape = S.shapes[0];
    shape.times = (shape.times ?? 1) - 1;
    if (shape.times <= 0) S.shapes.shift();
  }
  if (shape.status && shape.status !== 200) {
    return sendJson(res, shape.status, { error: `テスト用のステータス ${shape.status}` });
  }

  const { topic, tokens } = buildAnswer(question, shape.length);
  const id = randomUUID();
  const started = Date.now();
  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  let closed = false;
  const entry = { client, question: question.slice(0, 40) };
  askStreams.set(id, entry);
  log({ kind: "stream-open", stream: "ask", id, question: question.slice(0, 80), client });
  const finish = (reason) => {
    if (closed) return;
    closed = true;
    askStreams.delete(id);
    log({ kind: "stream-close", stream: "ask", id, reason });
  };
  res.on("close", () => finish(res.writableFinished ? "end" : "client-abort"));

  const write = (obj) => {
    if (!closed) res.write(JSON.stringify(obj) + "\n");
  };
  const r = rng(question.length * 31 + 7);
  const cited = new Set();
  let text = "";
  for (let i = 0; i < tokens.length; i++) {
    if (closed) return;
    if (shape.failAfter !== undefined && i === shape.failAfter) {
      write({ type: "error", message: "回答の生成中にエラーが発生しました（テスト）" });
      res.end();
      return;
    }
    if (shape.stallAfter !== undefined && i === shape.stallAfter) {
      return; // silence; the connection stays open until the client gives up
    }
    if (shape.closeAfter !== undefined && i === shape.closeAfter) {
      res.end();
      return;
    }
    if (shape.malformedAfter !== undefined && i === shape.malformedAfter) {
      if (!closed) res.write("this is not json\n");
      await sleep(30);
      res.end();
      return;
    }
    const tok = tokens[i];
    text += tok;
    for (const m of text.slice(-12).matchAll(/\[(\d+)\]/g)) {
      const n = Number(m[1]);
      const src = topic.sources[n - 1];
      if (src && !cited.has(n)) {
        cited.add(n);
        write({ type: "source", n, id: src.id, title: src.title, url: src.url });
      }
    }
    write({ type: "token", text: tok });
    const wait = shape.tokenMs !== undefined ? shape.tokenMs : 20 + Math.floor(r() * 40);
    if (wait > 0) await sleep(wait);
  }
  write({ type: "done", tokens: tokens.length, ms: Date.now() - started });
  res.end();
}

// ---------------------------------------------------------------- queue (SSE)
function snapshot() {
  return {
    current: S.counters.map((c) => ({ counter: c.id, number: S.queue.current[c.id] })),
    last: S.queue.last.slice(0, 5),
    waiting: S.queue.waiting.length,
  };
}
let eventId = 0;
function broadcast(event, data) {
  eventId++;
  const payload = `id: ${eventId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of queueStreams) res.write(payload);
}
function handleQueueStream(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const id = randomUUID();
  queueStreams.add(res);
  log({ kind: "stream-open", stream: "queue", id });
  res.write(`retry: 1000\n`);
  eventId++;
  res.write(`id: ${eventId}\nevent: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);
  const ping = setInterval(() => res.write(`: ping\n\n`), 15000);
  res.on("close", () => {
    clearInterval(ping);
    queueStreams.delete(res);
    log({ kind: "stream-close", stream: "queue", id });
  });
}

// ---------------------------------------------------------------- import
const BATCH_MAX = 1000;
async function handleBatch(req, res) {
  const body = await readBody(req);
  if (typeof body.key !== "string" || !body.key || !Array.isArray(body.rows) || body.rows.length > BATCH_MAX) {
    return sendJson(res, 400, { error: "key と rows（1,000行まで）が必要です" });
  }
  const prev = S.batches.get(body.key);
  if (prev) {
    log({ kind: "batch-replayed", key: body.key });
    return sendJson(res, 200, { accepted: 0, duplicates: prev.accepted + prev.duplicates, replayed: true });
  }
  let accepted = 0;
  let duplicates = 0;
  for (const row of body.rows) {
    const no = row && row["受付番号"];
    if (typeof no !== "string" || S.registered.has(no)) {
      duplicates++;
      continue;
    }
    S.registered.add(no);
    accepted++;
  }
  S.batches.set(body.key, { accepted, duplicates });
  log({ kind: "batch", key: body.key, accepted, duplicates, year: body.year });
  sendJson(res, 200, { accepted, duplicates });
}

// ---------------------------------------------------------------- router
async function handleApi(req, res, url) {
  const path = url.pathname;
  const delay = Number(url.searchParams.get("delay") || 0);
  if (delay > 0) await sleep(Math.min(delay, 120000));

  // test hooks
  if (path.startsWith("/api/_test/")) {
    if (path === "/api/_test/reset" && req.method === "POST") {
      for (const r of queueStreams) r.end();
      S = freshState();
      return sendJson(res, 200, { ok: true });
    }
    if (path === "/api/_test/log") return sendJson(res, 200, S.log);
    if (path === "/api/_test/open") {
      return sendJson(res, 200, { ask: askStreams.size, queue: queueStreams.size });
    }
    if (path === "/api/_test/stream" && req.method === "POST") {
      const shape = await readBody(req);
      S.shapes.push({ times: 1, ...shape });
      return sendJson(res, 200, { ok: true, queued: S.shapes.length });
    }
    if (path === "/api/_test/fail" && req.method === "POST") {
      const f = await readBody(req);
      S.fails.push({ times: 1, status: 500, ...f });
      return sendJson(res, 200, { ok: true });
    }
    if (path === "/api/_test/drop" && req.method === "POST") {
      const n = queueStreams.size;
      for (const r of [...queueStreams]) r.destroy();
      return sendJson(res, 200, { dropped: n });
    }
    return sendJson(res, 404, { error: "unknown test hook" });
  }

  log({ kind: "request", method: req.method, path: path + (url.search || "") });

  const fail = S.fails.find((f) => f.path === path && f.times > 0);
  if (fail) {
    fail.times--;
    if (fail.times <= 0) S.fails = S.fails.filter((f) => f !== fail);
    log({ kind: "forced-fail", path, status: fail.status });
    return sendJson(res, fail.status, { error: `テスト用の失敗 ${fail.status}` });
  }

  if (path === "/api/ask" && req.method === "POST") return handleAsk(req, res);
  if (path === "/api/districts" && req.method === "GET") return sendJson(res, 200, DISTRICTS);
  if (path === "/api/items" && req.method === "GET") return sendJson(res, 200, ITEMS);
  if (path === "/api/import/batches" && req.method === "POST") return handleBatch(req, res);
  if (path === "/api/import/summary" && req.method === "GET") {
    return sendJson(res, 200, { registered: S.registered.size, batches: S.batches.size });
  }
  if (path === "/api/queue/stream" && req.method === "GET") return handleQueueStream(req, res);
  if (path === "/api/counters" && req.method === "GET") return sendJson(res, 200, S.counters);
  if (path === "/api/queue/take" && req.method === "POST") {
    const number = S.queue.next++;
    S.queue.waiting.push(number);
    broadcast("waiting", { count: S.queue.waiting.length });
    return sendJson(res, 200, { number });
  }
  if (path === "/api/queue/call" && req.method === "POST") {
    const body = await readBody(req);
    const counter = Number(body.counter);
    if (!S.counters.some((c) => c.id === counter)) return sendJson(res, 400, { error: "窓口が不明です" });
    if (!S.queue.waiting.length) return sendJson(res, 409, { error: "待っている人がいません" });
    const number = S.queue.waiting.shift();
    S.queue.current[counter] = number;
    const at = new Date().toISOString();
    S.queue.last.unshift({ counter, number, at });
    S.queue.last = S.queue.last.slice(0, 5);
    broadcast("call", { counter, number, at });
    broadcast("waiting", { count: S.queue.waiting.length });
    return sendJson(res, 200, { number });
  }
  const m = path.match(/^\/api\/counters\/(\d+)$/);
  if (m && req.method === "POST") {
    const body = await readBody(req);
    const c = S.counters.find((x) => x.id === Number(m[1]));
    if (!c) return sendJson(res, 404, { error: "窓口が不明です" });
    if (typeof body.name !== "string" || !body.name.trim()) return sendJson(res, 400, { error: "name が必要です" });
    c.name = body.name.trim().slice(0, 20);
    broadcast("counters", {});
    return sendJson(res, 200, c);
  }
  return sendJson(res, 404, { error: "not found" });
}

// ---------------------------------------------------------------- the pages
// WCS_LOCAL=1: the esm.run URLs become the repository's bundles (served below from packages/), each resolved through
// the package's own `exports` map (`https://esm.run/@wcstack/<pkg>/auto` → its `./auto` entry). The URLs are in the
// pages and in three modules (the states import `@wcstack/state/define`, the display `@wcstack/signals/dom` and
// `@wcstack/sse/auto`), so the HTML and the JavaScript of public/ are both rewritten.
const exportsCache = new Map();

function localEntry(pkg, subpath) {
  if (!exportsCache.has(pkg)) {
    let map = null;
    try {
      map = JSON.parse(readFileSync(join(REPO_ROOT, "packages", pkg, "package.json"), "utf8")).exports ?? null;
    } catch {
      // not a package of this repository
    }
    exportsCache.set(pkg, map);
  }
  const target = exportsCache.get(pkg)?.["." + subpath];
  const file = typeof target === "string" ? target : target?.import ?? target?.default;
  return typeof file === "string" ? `/packages/${pkg}/${file.replace(/^\.\//, "")}` : null;
}

function localize(text) {
  if (!LOCAL) return text;
  return text.replace(
    /https:\/\/esm\.run\/@wcstack\/([\w-]+)((?:\/[\w-]+)*)(?=["'\s])/g,
    (match, pkg, subpath) => localEntry(pkg, subpath) ?? match,
  );
}

/** a page or a module of public/, with the author's headers (the CSP on the pages) */
async function sendPublic(res, file) {
  const text = await readFile(file, "utf8").catch(() => null);
  if (text === null) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  const isHtml = extname(file) === ".html";
  const headers = {
    "Content-Type": isHtml ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  };
  if (isHtml) headers["Content-Security-Policy"] = CSP;
  res.writeHead(200, headers);
  res.end(localize(text));
}

const server = createDemoServer({
  port: PORT,
  root: PUBLIC,
  async api(req, res, url) {
    const pathname = url.pathname;
    try {
      if (pathname.startsWith("/api/")) {
        await handleApi(req, res, url);
        return true;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405);
        res.end();
        return true;
      }

      // ---- WCS_LOCAL=1: the bundles the pages and modules name instead of esm.run ----
      if (LOCAL && pathname.startsWith("/packages/")) {
        const file = resolve(REPO_ROOT, "." + pathname);
        if (!file.startsWith(join(REPO_ROOT, "packages") + sep)) { res.writeHead(403); res.end("Forbidden"); return true; }
        const content = await readFile(file).catch(() => null);
        if (!content) { res.writeHead(404); res.end("Not found"); return true; }
        res.writeHead(200, { "Content-Type": file.endsWith(".map") ? "application/json" : "text/javascript; charset=utf-8" });
        res.end(content);
        return true;
      }

      // SPA fallback: every extensionless GET outside /api is the console page (/, /import)
      if (extname(pathname) === "") {
        await sendPublic(res, join(PUBLIC, "index.html"));
        return true;
      }
      const ext = extname(pathname);
      if (ext === ".html" || ext === ".js" || ext === ".png") {
        const file = resolve(PUBLIC, "." + decodeURIComponent(pathname));
        if (!file.startsWith(PUBLIC + sep)) { res.writeHead(403); res.end(); return true; }
        if (ext === ".png") {
          const content = await readFile(file).catch(() => null);
          if (!content) { res.writeHead(404); res.end("not found"); return true; }
          res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
          res.end(content);
          return true;
        }
        await sendPublic(res, file);
        return true;
      }
    } catch (e) {
      if (!res.headersSent) sendJson(res, e.status || 500, { error: e.message });
      else res.destroy();
      return true;
    }
    return false; // css/: the shared server serves the file
  },
  notes: [
    ...(LOCAL ? ["WCS_LOCAL=1: esm.run URLs rewritten to the local packages/*/dist"] : []),
    "問い合わせ / 取り込み: /   呼び出し表示: /display.html   呼び出し操作: /control.html",
  ],
});
server.keepAliveTimeout = 5000;

const shutdown = () => {
  for (const r of queueStreams) r.destroy();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
