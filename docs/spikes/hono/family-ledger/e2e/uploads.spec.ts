import { test, expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { RUNTIME, serverCommand } from "../../runtimes/command.mjs";

// What wcstack's own spec for family-ledger does not reach about the receipt upload: a request body over the
// server's 12 MB, a body with no Content-Length, what is not a file, two files under one name, the event an
// upload puts on the stream — and an answer that is ready before the body has arrived (a token that expired, a
// body that is too large) on a slow line, in a browser. And one thing that is not about the upload: the stream
// while nothing is written to it, up to its first heartbeat.
//
// TARGET=original runs the same checks against the node:http original (examples/family-ledger of this repository):
// what both servers do alike is the page's or the browser's, not Hono's. RUNTIME=bun | deno runs this app's server
// on that runtime (../../runtimes/command.mjs). The last two tests are records of what @hono/node-server does by
// itself (e2e/early-answer.ts) and run for the Hono server on Node only.
const ORIGINAL = process.env.TARGET === "original";
const NODE_SERVER = !ORIGINAL && RUNTIME === "node";
const APP_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const [COMMAND, ARGS] = ORIGINAL
  ? [process.execPath, [resolve(APP_DIR, "..", "..", "..", "..", "examples", "family-ledger", "server.js")]]
  : serverCommand(APP_DIR);
const EARLY_ANSWER = resolve(APP_DIR, "e2e", "early-answer.ts");
const PORT = 6300 + 10 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);       // + 1 … 3: early-answer.ts
const APP = `http://localhost:${PORT}`;
const MB = 1024 * 1024;
const MOM = "mom@example.com";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const TOO_LARGE = { error: "領収書は5MB以下にしてください" };
const NOT_AN_IMAGE = { error: "JPEG / PNG / WebP の画像のみ使えます" };

let server: ChildProcess;

async function start([command, args]: [string, string[]], port: number, env: Record<string, string> = {}): Promise<ChildProcess> {
  const name = args.at(-1);
  const child = spawn(command, args, { env: { ...process.env, WCS_LOCAL: "1", PORT: String(port), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  // stderr is read and dropped: left unread, a full pipe stops the server (a write to a pipe waits on Windows)
  child.stderr?.resume();
  await new Promise<void>((ready, fail) => {
    const timer = setTimeout(() => fail(new Error(`${name} did not start in 30s`)), 30_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("Demo server running")) { clearTimeout(timer); ready(); }
    });
    child.on("error", (err) => { clearTimeout(timer); fail(err); });
    child.on("exit", (code) => { clearTimeout(timer); fail(new Error(`${name} exited with ${code}`)); });
  });
  return child;
}
async function stop(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((done) => child.once("exit", done));
  child.kill();
  await exited;
}

test.beforeAll(async () => { server = await start([COMMAND, ARGS], PORT); });
test.afterAll(() => stop(server));
test.beforeEach(async () => {
  await hook("/__reset");
  await hook("/__token-ttl?ms=1800000");
});

// --- helpers -------------------------------------------------------------------

async function hook(path: string): Promise<any> {
  const res = await fetch(APP + path, { method: "POST" });
  expect(res.status, path).toBe(200);
  return res.json();
}
type ServerLog = {
  openStreams: number;
  streams: { status: number; lastEventId: string | null }[];
  uploads: { entryId: number; auth: "header" | "query" | "none"; status: number }[];
};
const serverLog = async (): Promise<ServerLog> => (await fetch(`${APP}/__log`)).json();
async function token(email = MOM): Promise<string> {
  const res = await fetch(`${APP}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "pass" }) });
  return (await res.json()).token;
}
const png = (bytes: number, name = "receipt.png") => new File([new Uint8Array(bytes).fill(1)], name, { type: "image/png" });
function form(...parts: [name: string, value: string | File][]): FormData {
  const data = new FormData();
  for (const [name, value] of parts) data.append(name, value);
  return data;
}
/** A receipt upload with fetch: the status and the JSON of the answer. */
async function upload(auth: string, body: BodyInit, headers: Record<string, string> = {}, entry = 1): Promise<{ status: number; json: any }> {
  const res = await fetch(`${APP}/api/entries/${entry}/receipt`, { method: "POST", headers: { Authorization: `Bearer ${auth}`, ...headers }, body });
  return { status: res.status, json: await res.json() };
}

/** One file as a multipart body, for node:http (whose connections the test chooses). */
function multipart(data: Buffer): { type: string; body: Buffer } {
  const boundary = "----uploads-spec";
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="receipt.png"\r\nContent-Type: image/png\r\n\r\n`;
  return { type: `multipart/form-data; boundary=${boundary}`, body: Buffer.concat([Buffer.from(head), data, Buffer.from(`\r\n--${boundary}--\r\n`)]) };
}
type Sent = { status: number; text: string; reused: boolean };
/** A request with node:http. `chunked`: the body goes without a Content-Length. A failure rejects with its code. */
function send(o: { port?: number; agent?: http.Agent | false; method: string; path: string; headers?: Record<string, string>; body?: Buffer; chunked?: boolean }): Promise<Sent> {
  return new Promise((done, fail) => {
    const req = http.request({ host: "localhost", port: o.port ?? PORT, agent: o.agent ?? false, method: o.method, path: o.path, headers: o.headers }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => done({ status: res.statusCode!, text, reused: req.reusedSocket }));
    });
    req.on("error", (err: NodeJS.ErrnoException) => fail(new Error(err.code ?? err.message)));
    if (o.body && o.chunked) {
      for (let at = 0; at < o.body.length; at += MB) req.write(o.body.subarray(at, at + MB));
      req.end();
    } else req.end(o.body);
  });
}

/** The upload line of this page from now on, in bytes per second (0: no limit). */
async function uploadSpeed(page: Page, bytesPerSecond: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: bytesPerSecond || -1 });
}
type Outcome = { event: string; status: number; text: string };
/** A file sent from the page the way <wcs-upload> sends one: XMLHttpRequest, FormData, the field "file". */
function xhrUpload(page: Page, url: string, bytes: number, headers: Record<string, string> = {}): Promise<Outcome> {
  return page.evaluate(({ url, bytes, headers }) => {
    const data = new FormData();
    data.append("file", new File([new Uint8Array(bytes)], "receipt.png", { type: "image/png" }));
    return new Promise<Outcome>((done) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
      const end = (event: string) => done({ event, status: xhr.status, text: xhr.responseText });
      xhr.onload = () => end("load");
      xhr.onerror = () => end("error");
      xhr.onabort = () => end("abort");
      xhr.send(data);
    });
  }, { url, bytes, headers });
}

// --- tests -------------------------------------------------------------------

test("12 MB を超える本体は 413 と理由が返って記録に残り、同じ接続の次のリクエストにも答える", async () => {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    const auth = { Authorization: `Bearer ${await token()}` };
    const big = multipart(Buffer.alloc(13 * MB));
    const refused = await send({ agent, method: "POST", path: "/api/entries/1/receipt", headers: { ...auth, "Content-Type": big.type }, body: big.body });
    expect(refused.status).toBe(413);
    expect(JSON.parse(refused.text)).toEqual(TOO_LARGE);
    const next = await send({ agent, method: "GET", path: "/api/categories", headers: auth });
    expect(next).toEqual(expect.objectContaining({ status: 200, reused: true }));
    expect((await serverLog()).uploads).toEqual([expect.objectContaining({ entryId: 1, auth: "header", status: 413 })]);
  } finally {
    agent.destroy();
  }
});

test("Content-Length の無い本体（chunked）も、小さければ保存され、12 MB を超えれば 413 になる", async () => {
  // A keep-alive connection. The Hono server answers such a body where it passes 12 MB (bodyLimit() stops
  // reading there and keeps its reader, so the rest cannot be read and dropped); on a `Connection: close`
  // connection Node closes at once after that answer, and the client then lost the 413 to a reset in 4 of 400
  // runs. The original reads the body to its end first.
  const agent = new http.Agent({ keepAlive: true });
  try {
    const auth = { Authorization: `Bearer ${await token()}` };
    const small = multipart(PNG);
    const saved = await send({ agent, method: "POST", path: "/api/entries/1/receipt", headers: { ...auth, "Content-Type": small.type }, body: small.body, chunked: true });
    expect(saved.status).toBe(200);
    const stored = await fetch(APP + JSON.parse(saved.text).receiptUrl);
    expect(stored.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await stored.arrayBuffer()).equals(PNG)).toBe(true);

    const big = multipart(Buffer.alloc(13 * MB));
    const refused = await send({ agent, method: "POST", path: "/api/entries/1/receipt", headers: { ...auth, "Content-Type": big.type }, body: big.body, chunked: true });
    expect(refused.status).toBe(413);
    expect(JSON.parse(refused.text)).toEqual(TOO_LARGE);
    expect((await serverLog()).uploads.map((u) => u.status)).toEqual([200, 413]);
  } finally {
    agent.destroy();
  }
});

test("file 欄の無い本体・multipart でない本体・壊れた multipart は 400、画像でないものは 415、5 MB ちょうどは保存され 1 バイト多いと 413", async () => {
  const auth = await token();
  const broken = { "Content-Type": "multipart/form-data; boundary=----uploads-spec" };
  expect(await upload(auth, form(["other", "1"]))).toEqual({ status: 400, json: { error: "file required" } });
  expect(await upload(auth, "hello", { "Content-Type": "text/plain" })).toEqual({ status: 400, json: { error: "file required" } });
  expect(await upload(auth, "garbage", broken)).toEqual({ status: 400, json: { error: "file required" } });
  expect(await upload(auth, form(["file", new File(["hello"], "note.txt", { type: "text/plain" })]))).toEqual({ status: 415, json: NOT_AN_IMAGE });
  expect(await upload(auth, form(["file", "just text"]))).toEqual({ status: 415, json: NOT_AN_IMAGE });
  expect((await upload(auth, form(["file", png(5 * MB)]))).status).toBe(200);
  expect(await upload(auth, form(["file", png(5 * MB + 1)]))).toEqual({ status: 413, json: TOO_LARGE });
  expect(await upload(auth, form(["file", png(10)]), {}, 999)).toEqual({ status: 404, json: { error: "not found" } });
  expect((await serverLog()).uploads.map((u) => u.status)).toEqual([400, 400, 400, 415, 415, 200, 413, 404]);
});

test("同じ欄にファイルが二つあるときは、最初のものが領収書になる", async () => {
  const auth = await token();
  const note = new File(["hello"], "note.txt", { type: "text/plain" });
  const first = await upload(auth, form(["file", png(10)], ["file", note]));
  expect(first.status).toBe(200);
  const stored = await fetch(APP + first.json.receiptUrl);
  expect(stored.headers.get("content-type")).toBe("image/png");
  expect((await stored.arrayBuffer()).byteLength).toBe(10);
  expect(await upload(auth, form(["file", note], ["file", png(10)]))).toEqual({ status: 415, json: NOT_AN_IMAGE });
});

test("領収書が上がると、開いているイベントストリームに entry-updated が届き、閉じたストリームはサーバーからも消える", async () => {
  const auth = await token();
  const closing = new AbortController();
  const res = await fetch(`${APP}/api/events?token=${auth}`, { signal: closing.signal });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  /** The frames read so far, as { field: value } (the order of a frame's fields is the server's own). */
  const frames = () => text.split("\n\n").slice(0, -1).map((frame) => Object.fromEntries(
    frame.split("\n").filter((line) => line && !line.startsWith(":")).map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trimStart()]),
  ));
  const frame = async (found: (frame: Record<string, string>) => boolean): Promise<Record<string, string>> => {
    for (;;) {
      const hit = frames().find(found);
      if (hit) return hit;
      const { done, value } = await reader.read();
      if (done) throw new Error(`the stream ended: ${text}`);
      text += value;
    }
  };
  try {
    expect(await frame((f) => "retry" in f)).toEqual({ retry: "3000" });       // reconnection delay, and no event with it
    await expect.poll(async () => (await serverLog()).openStreams).toBe(1);
    const sent = await upload(auth, form(["file", png(10)]));
    expect(sent.status).toBe(200);
    const updated = await frame((f) => f.event === "entry-updated");
    expect(Number(updated.id)).toBeGreaterThan(0);
    expect(JSON.parse(updated.data!)).toEqual(expect.objectContaining({ id: 1, receiptUrl: sent.json.receiptUrl }));
  } finally {
    closing.abort();
  }
  await expect.poll(async () => (await serverLog()).openStreams).toBe(0);
});

// Between retry: and the first heartbeat nothing is written for 15 s. Bun.serve() closes a connection nothing went
// over for its idleTimeout — 10 s unless set, 9 to 12 s as measured: before the heartbeat that is there to keep it open.
test("静かなイベントストリームは、最初のハートビート（15 秒後）まで切られずに届く", async () => {
  test.setTimeout(60_000);
  const closing = new AbortController();
  const started = Date.now();
  const res = await fetch(`${APP}/api/events?token=${await token()}`, { signal: closing.signal });
  expect(res.status).toBe(200);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  try {
    while (!text.includes(": hb\n\n")) {
      const { done, value } = await reader.read().catch((error: Error) => {
        throw new Error(`the stream was cut after ${Date.now() - started} ms, having given ${JSON.stringify(text)}`, { cause: error });
      });
      expect(done, `the stream ended after ${Date.now() - started} ms, having given ${JSON.stringify(text)}`).toBe(false);
      text += value;
    }
    expect(text).toBe("retry: 3000\n\n: hb\n\n");                    // no event and nothing else in between: it was quiet
    expect(Date.now() - started).toBeGreaterThanOrEqual(14_000);     // … for longer than the 10 s
  } finally {
    closing.abort();
  }
});

test("ブラウザから送った 13 MB は、413 と理由が読め、サーバーには一度だけ届く", async ({ page }) => {
  // The page itself stops a file over 5 MB (and the upstream spec covers that), so the file goes by XHR here.
  await page.goto(`${APP}/login`);
  const outcome = await xhrUpload(page, "/api/entries/1/receipt", 13 * MB, { Authorization: `Bearer ${await token()}` });
  expect(outcome).toEqual({ event: "load", status: 413, text: JSON.stringify(TOO_LARGE) });
  expect((await serverLog()).uploads).toEqual([expect.objectContaining({ entryId: 1, auth: "header", status: 413 })]);
});

test("遅い回線で、領収書を上げ始めたときにトークンが切れていると、401 が読めてログインへ送られ、アップロードは一度しか届かない", async ({ page }) => {
  await page.goto(`${APP}/login?next=${encodeURIComponent("/entries/8/edit")}`);
  await page.locator("input[name=email]").fill(MOM);
  await page.locator("input[name=password]").fill("pass");
  await page.locator("button[type=submit]", { hasText: "ログイン" }).click();
  await expect(page).toHaveURL(`${APP}/entries/8/edit`);
  await expect(page.locator("input[name=memo]")).toHaveValue("ティッシュ");
  await page.locator("input[name=receipt]").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.alloc(4 * MB, 1) });

  // The entry is saved with the token; the token is gone when the upload leaves — 4 MB at 2 MB/s, so the
  // server's 401 is ready about two seconds before the body has arrived.
  let started = 0;
  await page.route(/\/api\/entries\/\d+\/receipt/, async (route) => {
    await hook("/__expire");
    started = Date.now();
    await route.fallback();
  });
  await uploadSpeed(page, 2 * MB);
  await page.locator("form button[type=submit]", { hasText: "保存" }).click();
  await expect(page).toHaveURL(`${APP}/login?next=${encodeURIComponent("/entries/8/edit")}`, { timeout: 20_000 });
  expect(Date.now() - started, "the line was slow").toBeGreaterThan(1500);
  expect((await serverLog()).uploads).toEqual([expect.objectContaining({ entryId: 8, auth: "header", status: 401 })]);
});

// --- records: @hono/node-server by itself (e2e/early-answer.ts) ------------------------

/** What the browser gets of a file sent to early-answer.ts in that mode, and how often the server was asked. */
const KNOWN: { mode: string; line: number; path: string; bytes: number; outcome: Outcome; asked: number }[] = [
  // bodyLimit() alone: the refusal is not readable even on a fast line, and the browser sends the upload again
  { mode: "bodyLimit", line: 0, path: "/upload", bytes: 13 * MB, outcome: { event: "error", status: 0, text: "" }, asked: 2 },
  { mode: "bodyLimit", line: 2 * MB, path: "/upload", bytes: 4 * MB, outcome: { event: "error", status: 0, text: "" }, asked: 2 },
  // any answer before the body (here a 401; the body is not looked at): not readable once the rest takes over 500 ms
  { mode: "bodyLimit", line: 2 * MB, path: "/private", bytes: 4 * MB, outcome: { event: "error", status: 0, text: "" }, asked: 2 },
  // the answer waits for the rest of the body: readable
  { mode: "drain", line: 0, path: "/upload", bytes: 13 * MB, outcome: { event: "load", status: 413, text: '{"error":"too large"}' }, asked: 1 },
  { mode: "drain", line: 2 * MB, path: "/upload", bytes: 4 * MB, outcome: { event: "load", status: 413, text: '{"error":"too large"}' }, asked: 1 },
  { mode: "drain", line: 2 * MB, path: "/private", bytes: 4 * MB, outcome: { event: "load", status: 401, text: '{"error":"unauthorized"}' }, asked: 1 },
  // the body left to Node (autoCleanupIncoming: false, c.req.raw.body untouched): readable
  { mode: "node", line: 2 * MB, path: "/upload", bytes: 4 * MB, outcome: { event: "load", status: 413, text: '{"error":"too large"}' }, asked: 1 },
  { mode: "node", line: 2 * MB, path: "/private", bytes: 4 * MB, outcome: { event: "load", status: 401, text: '{"error":"unauthorized"}' }, asked: 1 },
];
const MODES = ["bodyLimit", "drain", "node"];

test("記録（@hono/node-server 2.1.11）: 本体が届く前の答えは、残りが 500 ms 以内に届かないとブラウザに読めず、ブラウザは同じ POST をもう一度送る。答える前に本体を読み捨てれば読める", async ({ page }) => {
  test.skip(!NODE_SERVER, "@hono/node-server: the Hono server on Node only");
  test.setTimeout(120_000);
  const fixtures: ChildProcess[] = [];
  try {
    for (const [i, mode] of MODES.entries()) fixtures.push(await start([process.execPath, [EARLY_ANSWER]], PORT + 1 + i, { MODE: mode }));
    const got: typeof KNOWN = [];
    for (const known of KNOWN) {
      const base = `http://localhost:${PORT + 1 + MODES.indexOf(known.mode)}`;
      const asked = async () => { const seen = await (await fetch(`${base}/seen`)).json(); return seen.upload + seen.private; };
      await uploadSpeed(page, 0);
      await page.goto(`${base}/`);
      const before = await asked();
      await uploadSpeed(page, known.line);
      const outcome = await xhrUpload(page, known.path, known.bytes);
      got.push({ ...known, outcome, asked: await asked() - before });
    }
    expect(got).toEqual(KNOWN);
  } finally {
    await Promise.all(fixtures.map(stop));
  }
});

test("記録（@hono/node-server 2.1.11）: bodyLimit() が断った keep-alive 接続は 500 ms 後に閉じられ、その間に同じ接続へ送ったリクエストには答えが無い。読み捨ててから答えれば次にも答える", async () => {
  test.skip(!NODE_SERVER, "@hono/node-server: the Hono server on Node only");
  const fixtures: ChildProcess[] = [];
  try {
    for (const [i, mode] of MODES.entries()) fixtures.push(await start([process.execPath, [EARLY_ANSWER]], PORT + 1 + i, { MODE: mode }));
    const next: Record<string, string> = {};
    for (const [i, mode] of MODES.entries()) {
      const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
      try {
        const refused = await send({ port: PORT + 1 + i, agent, method: "POST", path: "/upload", body: Buffer.alloc(13 * MB) });
        expect(refused.status, mode).toBe(413);
        next[mode] = await send({ port: PORT + 1 + i, agent, method: "GET", path: "/ping" }).then((sent) => `${sent.status}${sent.reused ? " on the same connection" : ""}`, (err: Error) => err.message);
      } finally {
        agent.destroy();
      }
    }
    expect(next).toEqual({ bodyLimit: "ECONNRESET", drain: "200 on the same connection", node: "200 on the same connection" });
  } finally {
    await Promise.all(fixtures.map(stop));
  }
});
