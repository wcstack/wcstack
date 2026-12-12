import { test, expect } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { serverCommand } from "../../runtimes/command.mjs";

// --prod: the client from jsDelivr with integrity=, under the Content-Security-Policy that Hono's
// secureHeaders() writes (the nonce is its NONCE). wcstack's own spec runs with WCS_LOCAL=1 and no policy,
// so this form has a check of its own. It needs the network (jsDelivr, and the release's sri.json).
// RUNTIME=bun | deno | workers runs the server on that runtime (../../runtimes/command.mjs).
const PORT = 5100 + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const BASE = `http://127.0.0.1:${PORT}`;
const APP_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

let server: ChildProcess;

test.beforeAll(async () => {
  const [command, args] = serverCommand(APP_DIR, ["--prod"]);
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

test("--prod: ポリシーの下でハイドレーションし、遷移と投稿ができ、コンソールは静か", async ({ page }) => {
  const messages: string[] = [];
  page.on("pageerror", (err) => messages.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") messages.push(`console.${msg.type()}: ${msg.text()}`);
  });

  const response = await page.goto(`${BASE}/articles/3`);
  const policy = response?.headers()["content-security-policy"] ?? "";
  const nonce = policy.match(/script-src [^;]*'nonce-([^']+)'/)?.[1];
  expect(nonce).toBeTruthy();
  expect(policy).not.toContain("'unsafe-inline' https");           // script-src has no 'unsafe-inline'
  expect(policy).toContain("https://cdn.jsdelivr.net");
  // every script the server wrote carries the response's nonce and a digest
  const scripts = await page.locator("head script[type=module]").evaluateAll((els) =>
    els.map((el) => ({ nonce: (el as HTMLScriptElement).nonce, integrity: el.getAttribute("integrity"), src: el.getAttribute("src") })));
  expect(scripts).toHaveLength(4);
  for (const script of scripts) {
    expect(script.nonce).toBe(nonce);
    expect(script.integrity).toMatch(/^sha384-/);
    expect(script.src).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/@wcstack\/[a-z]+@\d+\.\d+\.\d+\/dist\/auto\.min\.js$/);
  }

  // hydrated: state finished, the router took the outlet over
  await page.waitForFunction(() => !!customElements.get("wcs-state") && !!customElements.get("wcs-router"));
  await page.evaluate(() => (document.querySelector("wcs-state") as any).connectedCallbackPromise);
  await expect(page.locator("wcs-outlet[data-wcs-ssr]")).toHaveCount(0);
  await expect(page.locator("article h1")).toHaveText("Harvest festival this weekend");

  // a navigation (connect-src 'self') and a comment (the API, then the row)
  await page.getByRole("link", { name: "Storm warning for the coast" }).click();
  await expect(page.locator("article h1")).toHaveText("Storm warning for the coast");
  await page.fill("article textarea", "under the policy");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.locator(".comments li").last()).toContainText("anonymous: under the policy");
  await expect(page.locator(".comments li").last()).not.toHaveClass(/pending/);

  expect(messages).toEqual([]);
});
