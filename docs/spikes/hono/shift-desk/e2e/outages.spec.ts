import { test, expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { WebSocket } from "ws";
import { serverCommand } from "../../runtimes/command.mjs";

// What wcstack's own spec for shift-desk does not reach: a server that closes its connections as a crash does
// (/api/test/drop), one that answers 502 for a while (/api/test/restart), a burst long enough to show the
// order of the stream's frames, a stream nothing is written to for longer than a runtime's idle timeout, and how a
// refused chat handshake looks to a client.
//
// TARGET=original runs the same checks against the node:http + ws original (examples/shift-desk of this
// repository, after `npm ci` there): what both servers do alike is the page's or the browser's, not Hono's.
// RUNTIME=bun | deno runs this app's server on that runtime (../../runtimes/command.mjs).
const ORIGINAL = process.env.TARGET === "original";
const APP_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const [COMMAND, ARGS] = ORIGINAL
  ? [process.execPath, [resolve(APP_DIR, "..", "..", "..", "..", "examples", "shift-desk", "server.js")]]
  : serverCommand(APP_DIR);
// Not 5900: with eleven workers or more that reaches 6000, a port fetch and the browser refuse (X11).
const PORT = 6500 + 10 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const APP = `http://localhost:${PORT}`;
const TZ = "Asia/Tokyo";

let server: ChildProcess;

test.use({ timezoneId: TZ });

test.beforeAll(async () => {
  server = spawn(COMMAND, ARGS, {
    env: { ...process.env, WCS_LOCAL: "1", PORT: String(PORT), TZ },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // stderr is read and dropped: left unread, a full pipe stops the server (a write to a pipe waits on Windows)
  server.stderr?.resume();
  await new Promise<void>((ready, fail) => {
    const timer = setTimeout(() => fail(new Error("the server did not start in 30s")), 30_000);
    server.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("Demo server running")) { clearTimeout(timer); ready(); }
    });
    server.on("error", (err) => { clearTimeout(timer); fail(err); });
    server.on("exit", (code) => { clearTimeout(timer); fail(new Error(`the server exited with ${code}`)); });
  });
});

test.afterAll(async () => {
  if (!server || server.exitCode !== null) return;
  const exited = new Promise((done) => server.once("exit", done));
  server.kill();
  await exited;
});

test.beforeEach(async () => {
  await hook("/api/test/reset");
  await hook("/api/test/tick?ms=0");
  await hook("/api/test/ping?ms=20000");
  await hook("/api/test/token-ttl?ms=900000");
});

// --- helpers (those of wcstack's spec) ------------------------------------------

async function hook(path: string): Promise<any> {
  const res = await fetch(APP + path, { method: "POST" });
  expect(res.status, path).toBe(200);
  return res.json();
}
type ServerState = {
  seq: number; open: number; openIds: number[];
  connections: { streams: number; chats: number[] }; streams: { since: number | null; lastEventId: string | null }[];
  joins: { ticket: number; user: string }[];
};
const serverState = async (): Promise<ServerState> => (await fetch(`${APP}/api/test/state`)).json();
async function token(user = "ana"): Promise<string> {
  const res = await fetch(`${APP}/api/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user, password: "pw" }) });
  return (await res.json()).token;
}
async function readState<T>(page: Page, fn: (s: any) => T): Promise<T> {
  return page.evaluate(async (src) => {
    const el = document.querySelector("wcs-state") as any;
    let out: any;
    await el.createStateAsync("readonly", async (s: any) => { out = (0, eval)(`(${src})`)(s); });
    return out;
  }, fn.toString());
}
const queueIds = (page: Page) => readState(page, (s) => s.queue.map((t: any) => t.id) as number[]);
async function expectQueueEqualsServer(page: Page, timeout = 15_000): Promise<void> {
  await expect.poll(async () => {
    const [ids, st] = await Promise.all([queueIds(page), serverState()]);
    return [...ids].sort((a, b) => a - b).join(",") === [...st.openIds].sort((a, b) => a - b).join(",") ? "equal" : `page ${ids.length} / server ${st.open}`;
  }, { timeout }).toBe("equal");
}
async function login(page: Page, user = "ana"): Promise<void> {
  await page.goto(`${APP}/login`);
  await page.locator("section.login input[name=user]").fill(user);
  await page.locator("section.login input[name=password]").fill("pw");
  await page.locator("section.login button[type=submit]").click();
  await expect(page.locator("section.queue tbody tr.row").first()).toBeVisible();
  await expect(page.locator(".conn")).toHaveText("Live");
  await expectQueueEqualsServer(page);
}
async function openTicket(page: Page, id: number): Promise<void> {
  await page.goto(`${APP}/tickets/${id}`);
  await page.waitForFunction(() => !!customElements.get("wcs-state") && !!customElements.get("wcs-router"));
  await page.evaluate(() => (document.querySelector("wcs-state") as any).connectedCallbackPromise);
  await expect(page).toHaveTitle(new RegExp(`^#${id} `));
  await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
}
function collectMessages(page: Page): string[] {
  const messages: string[] = [];
  page.on("pageerror", (err) => messages.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => { if (msg.type() === "error") messages.push(`console.error: ${msg.text()}`); });
  return messages;
}
/** The status a chat handshake is refused with (101 when it is accepted). */
function handshake(path: string): Promise<number> {
  return new Promise((done, failed) => {
    const ws = new WebSocket(`ws://localhost:${PORT}${path}`);
    ws.on("open", () => { ws.close(); done(101); });
    // A refused handshake's connection is the listener's to end (ws leaves it open). Node's adapter closes it
    // with the refusal (Connection: close); Bun and Deno keep it alive, and it was reset when the server stopped.
    ws.on("unexpected-response", (req, res) => { res.resume(); req.destroy(); done(res.statusCode ?? 0); });
    ws.on("error", (err) => failed(err));
  });
}

// --- tests -------------------------------------------------------------------

test("drop: サーバーが接続を落とすと、ストリームもチャットも開き直され、その間のイベントも届く", async ({ page }) => {
  const messages = collectMessages(page);
  await login(page);
  const [a] = await queueIds(page);
  await openTicket(page, a);
  const before = await serverState();

  await hook("/api/test/drop");                 // no last chunk, no close frame
  expect((await serverState()).connections).toEqual({ streams: 0, chats: [] });
  await hook("/api/test/burst?n=10");           // while nothing is connected

  await expect.poll(async () => (await serverState()).connections.streams, { timeout: 20_000 }).toBe(1);
  await expect.poll(async () => (await serverState()).connections.chats, { timeout: 20_000 }).toEqual([a]);
  const after = await serverState();
  expect(after.streams.length).toBeGreaterThan(before.streams.length);
  expect(after.joins.length).toBeGreaterThan(before.joins.length);
  await expectQueueEqualsServer(page);
  await expect.poll(() => readState(page, (s) => s.seq)).toBe(after.seq);
  await expect(page.locator(".conn")).toHaveText("Live");
  await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
  // the browser's own line for the stream that ended mid-response is the only thing said (Node ends the
  // chunked body short; Bun resets the connection)
  expect(messages.filter((m) => !/net::ERR_INCOMPLETE_CHUNKED_ENCODING|net::ERR_CONNECTION_RESET/.test(m))).toEqual([]);
});

test("restart: 502 が続く間は待ち、戻ったらストリームもチャットも開き直され、キューが追いつく", async ({ page }) => {
  const messages = collectMessages(page);
  await login(page);
  const [a] = await queueIds(page);
  await openTicket(page, a);

  await hook("/api/test/restart?ms=5000");      // the connections are dropped, and every answer is a 502 for 5 s
  expect((await fetch(`${APP}/api/tickets`)).status).toBe(502);
  expect(await handshake(`/ws/chat?ticket=${a}&token=x`)).toBe(502);
  await hook("/api/test/burst?n=10");

  await expect.poll(async () => (await serverState()).connections.streams, { timeout: 40_000 }).toBe(1);
  await expect.poll(async () => (await serverState()).connections.chats, { timeout: 40_000 }).toEqual([a]);
  await expectQueueEqualsServer(page);
  await expect.poll(async () => (await readState(page, (s) => s.seq)) === (await serverState()).seq).toBe(true);
  await expect(page.locator(".conn")).toHaveText("Live");
  await expect(page.locator("section.ticket .chat-state")).toHaveText("Chat connected");
  // what the browser says about the 502s and the stream cut short; nothing from the page
  const allowed = /status of 502|Unexpected response code: 502|net::ERR_INCOMPLETE_CHUNKED_ENCODING|net::ERR_CONNECTION_RESET/;
  expect(messages.filter((m) => !allowed.test(m))).toEqual([]);
});

test("burst: 2000 件を一度に流しても、ストリームの id は 1 ずつ増える順で届く", async () => {
  const res = await fetch(`${APP}/api/events?since=0`, { headers: { Authorization: `Bearer ${await token()}` } });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const from = (await serverState()).seq;
  const { seq: last } = await hook("/api/test/burst?n=2000");
  expect(last - from).toBe(2000);

  const ids: number[] = [];
  let text = "";
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  while (ids.at(-1) !== last) {
    const { done, value } = await reader.read();
    if (done) break;
    text += value;
    const frames = text.split("\n\n");
    text = frames.pop()!;
    for (const frame of frames) {
      const id = frame.match(/^id: (\d+)$/m)?.[1];
      if (id) ids.push(Number(id));
    }
  }
  await reader.cancel();
  expect(ids.length).toBe(last);
  expect(ids.every((id, i) => id === i + 1)).toBe(true);
});

// The stream has no heartbeat: between two events nothing is written, and the desk makes a ticket every 20 s.
// Bun.serve() closes a connection nothing went over for its idleTimeout — 10 s unless set: 9 to 12 s as measured.
test("静かなストリーム: 15 秒何も流れなくても切られず、そのあとのイベントが同じストリームに届く", async () => {
  test.setTimeout(60_000);
  const res = await fetch(`${APP}/api/events`, { headers: { Authorization: `Bearer ${await token()}` } });
  expect(res.status).toBe(200);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  try {
    expect(await reader.read()).toEqual({ done: false, value: "retry: 3000\n\n" });
    // No ticket of the desk's own (tick 0, beforeEach) and no other test on this worker's server: the next read
    // has nothing to give until the burst below.
    const next = reader.read().then((read) => read, (error: Error) => ({ failed: String(error.cause ?? error) }));
    expect(await Promise.race([next, new Promise((later) => setTimeout(later, 15_000, "still open"))])).toBe("still open");
    expect((await serverState()).connections.streams).toBe(1);
    const { seq } = await hook("/api/test/burst?n=1");
    expect(await next).toEqual({ done: false, value: expect.stringContaining(`id: ${seq}\n`) });
  } finally {
    await reader.cancel().catch(() => {});
  }
});

test("チャットのハンドシェイク: トークン無しは 401、無いチケットは 404、ほかのパスは 502、正しければつながる", async () => {
  const t = await token();
  expect(await handshake("/ws/chat?ticket=1")).toBe(401);
  expect(await handshake("/ws/chat?ticket=1&token=nope")).toBe(401);
  expect(await handshake(`/ws/chat?ticket=999&token=${t}`)).toBe(404);
  expect(await handshake(`/ws/other?token=${t}`)).toBe(502);
  expect(await handshake(`/ws/chat?ticket=1&token=${t}`)).toBe(101);
  await expect.poll(async () => (await serverState()).connections.chats).toEqual([]);   // the server saw it close
});
