import { test, expect } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { serverCommand } from "../../runtimes/command.mjs";

// What app.onError answers. wcstack's own spec asks for nothing that reaches it — its 422 and its 500 are answers
// a handler returns — and Node runs the .ts without checking its types: a handler of the wrong shape shows only
// when something throws, and then it throws itself. (5.0.0-rc.1's onError took middleware, with the error in
// c.error; 5.0.0 takes a handler called with (error, c). The rc's form answered nothing on 5.0.1.)
// Two requests, no page. RUNTIME=bun | deno | workers runs the server on that runtime (../../runtimes/command.mjs).
const PORT = 5200 + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const BASE = `http://127.0.0.1:${PORT}`;
const APP_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

let server: ChildProcess;

test.beforeAll(async () => {
  const [command, args] = serverCommand(APP_DIR);
  server = spawn(command, args, {
    cwd: APP_DIR,
    env: { ...process.env, WCS_LOCAL: "", PORT: String(PORT), QUIET: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // stderr is read and dropped: left unread, a full pipe stops the server (a write to a pipe waits on Windows)
  server.stderr?.resume();
  await new Promise<void>((ready, failed) => {
    const timer = setTimeout(() => failed(new Error("the server did not start in 30s")), 30_000);
    server.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("ssr-news:")) { clearTimeout(timer); ready(); }
    });
    server.on("error", (err) => { clearTimeout(timer); failed(err); });
    server.on("exit", (code) => { clearTimeout(timer); failed(new Error(`the server exited with ${code}`)); });
  });
});

test.afterAll(async () => {
  if (!server || server.exitCode !== null) return;
  const exited = new Promise((done) => server.once("exit", done));
  server.kill();
  await exited;
});

test("エラーの答え: Hono が投げた HTTPException はその状態のまま、ハンドラーが投げたものは 500", async ({ request }) => {
  // validator("json") throws an HTTPException(400) for a body that is not JSON. (A Buffer: under a JSON
  // Content-Type, Playwright sends a string that is not JSON as a JSON string — which is JSON.)
  const malformed = await request.post(`${BASE}/api/articles/1/comments`, {
    headers: { "Content-Type": "application/json" },
    data: Buffer.from("{broken"),
  });
  expect(malformed.status()).toBe(400);

  // parseBody() throws on a multipart body that is not one. The message is the runtime's own.
  const thrown = await request.post(`${BASE}/articles/1/comments`, {
    headers: { "Content-Type": "multipart/form-data; boundary=x", Origin: BASE },
    data: Buffer.from("this is not multipart"),
  });
  expect(thrown.status()).toBe(500);
  expect(await thrown.text()).toMatch(/^Render failed: \S/);
});
