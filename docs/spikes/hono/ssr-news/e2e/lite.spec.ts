import { test, expect } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { serverCommand } from "../../runtimes/command.mjs";

// RENDERER=lite: the pages drawn by @wcstack/server-lite, which has no DOM to fall back on. wcstack's own spec compares
// "auto" with "dom"; on workerd its "auto" leaves every page to happy-dom, so this is the only check of the text
// renderer there. Ports 5400….
const PORT = 5400 + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const APP_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const PATHS = ["/", "/articles/1", "/articles/2?from=mail", "/articles/999", "/no/such/page", "/seed-check?name=Bob"];
const servers: ChildProcess[] = [];

async function start(renderer: string, port: number): Promise<string> {
  const [command, args] = serverCommand(APP_DIR);
  const server = spawn(command, args, {
    cwd: APP_DIR,
    env: { ...process.env, WCS_LOCAL: "1", RENDERER: renderer, PORT: String(port), QUIET: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  servers.push(server);
  server.stderr?.resume();
  await new Promise<void>((ready, failed) => {
    const timer = setTimeout(() => failed(new Error("the server did not start in 30s")), 30_000);
    server.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("ssr-news:")) { clearTimeout(timer); ready(); }
    });
    server.on("exit", (code) => { clearTimeout(timer); failed(new Error(`the server exited with ${code}`)); });
  });
  return `http://127.0.0.1:${port}`;
}

test.afterEach(async () => {
  await Promise.all(servers.splice(0).filter((s) => s.exitCode === null).map((s) => {
    const exited = new Promise((done) => s.once("exit", done));
    s.kill();
    return exited;
  }));
});

test("lite: DOM の無い描画が happy-dom と同じ HTML を返し、ブラウザがその要素を引き取る", async ({ page, request }) => {
  // the same port for both: the page holds its own origin
  const drawn: Record<string, unknown[]> = {};
  for (const renderer of ["dom", "lite"]) {
    const base = await start(renderer, PORT);
    drawn[renderer] = [];
    for (const path of PATHS) {
      const res = await request.get(base + path);
      expect(res.headers()["x-renderer"]).toBe(renderer === "lite" ? "string" : "dom");
      // happy-dom leaves an empty class; a nonce is each response's own (CSP=1)
      drawn[renderer].push({ path, status: res.status(), html: (await res.text()).replaceAll(' class=""', "").replace(/nonce="[^"]*"/g, "nonce") });
    }
    if (renderer === "dom") {
      const server = servers.pop()!;
      const exited = new Promise((done) => server.once("exit", done));
      server.kill();
      await exited;
    }
  }
  expect(drawn.lite).toEqual(drawn.dom);

  const messages: string[] = [];
  page.on("pageerror", (err) => messages.push(err.message));
  page.on("console", (msg) => { if (["error", "warning"].includes(msg.type())) messages.push(msg.text()); });
  // the client waits until the served rows are held. "/", because an article is in a <wcs-layout> route, which the client
  // draws again whatever drew it first (the original's README, "Known limits")
  let release!: () => void;
  const held = new Promise<void>((done) => { release = done; });
  await page.route("**/packages/*/dist/auto.min.js", async (route) => { await held; await route.continue(); });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "commit" });
  const row = await page.locator("ul.articles li").first().elementHandle();
  release();
  await page.waitForFunction(() => !!customElements.get("wcs-state") && !!customElements.get("wcs-router"));
  await page.evaluate(() => (document.querySelector("wcs-state") as any).connectedCallbackPromise);
  await expect(page.locator("wcs-outlet[data-wcs-ssr]")).toHaveCount(0);
  expect(await row!.evaluate((el) => el.isConnected)).toBe(true);
  await page.getByRole("link", { name: "Storm warning for the coast" }).click();
  await page.fill("article textarea", "drawn as text");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.locator(".comments li").last()).toContainText("drawn as text");
  expect(messages).toEqual([]);
});
