import { test, expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { serverCommand } from "../../runtimes/command.mjs";

// hono-wcstack's seed (../../hono-wcstack/seed.ts) on /seed-check (../seed-check.ts), a page of this port, not of the
// original: the server writes the page's values as a JSON data block and a volume mounted at "user", renders with
// them, and the client starts from the same block. Each worker starts its own server (ports 5300…) with this
// repository's builds (WCS_LOCAL=1, as wcstack's own spec) and a cache long enough to be seen. RUNTIME=bun | deno |
// workers runs it on that runtime (../../runtimes/command.mjs); LOOPBACK=1 and CSP=1 reach the server through the
// environment (../../runtimes/matrix.mjs).
const PORT = 5300 + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const BASE = `http://127.0.0.1:${PORT}`;
const APP_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

/** What a reader might type into ?name=: it closes the data block, opens a script, and opens a comment. */
const TYPED = `</script><script>document.title="injected"</script><!--<script>`;

let server: ChildProcess;

test.beforeAll(async () => {
  test.setTimeout(90_000);
  const [command, args] = serverCommand(APP_DIR);
  server = spawn(command, args, {
    cwd: APP_DIR,
    env: { ...process.env, WCS_LOCAL: "1", PORT: String(PORT), QUIET: "1", CACHE_TTL: "60000" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Read what the server writes to stderr, and drop it. Left unread, the pipe fills — a volume that fails prints the
  // element whole — and on Windows, where a write to a pipe waits, the server stops answering.
  server.stderr?.resume();
  await new Promise<void>((ready, failed) => {
    const timer = setTimeout(() => failed(new Error("the server did not start in 60s")), 60_000);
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

/** pageerror, console.error and console.warn: the page says nothing when it works */
function collect(page: Page): string[] {
  const messages: string[] = [];
  page.on("pageerror", (err) => messages.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") messages.push(`console.${msg.type()}: ${msg.text()}`);
  });
  return messages;
}

/** Until the client has started: the volume grafted, and the root bound the page. The first <wcs-state> is the volume. */
async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => !!customElements.get("wcs-state"));
  await page.evaluate(async () => {
    await (document.querySelector('wcs-state[mount="user"]') as any).connectedCallbackPromise;
    await (document.querySelector("wcs-state[enable-ssr]") as any).connectedCallbackPromise;
  });
}

/** The text of the data block that `opening` starts — no "<" in it, or it is not one block. */
function blockAfter(html: string, opening: string): string {
  const at = html.indexOf(opening);
  expect(at, `${opening} is in the page`).toBeGreaterThanOrEqual(0);
  const text = html.slice(at + opening.length).match(/^([^<]*)<\/script>/);
  expect(text, `the block after ${opening} ends at its own </script>`).not.toBeNull();
  return text![1];
}

test("seed: サーバーは seed の値で描き、ページは同じブロックから始まって、ふつうの state として動く", async ({ browser, page, request }) => {
  // the server's HTML: the seed, then the volume, then the root
  const html = await (await request.get(`${BASE}/seed-check`)).text();
  const seedAt = html.indexOf('<script type="application/json" id="wcs-seed-user">');
  const volumeAt = html.indexOf('<wcs-state mount="user" state="wcs-seed-user"></wcs-state>');
  const rootAt = html.indexOf("<wcs-state enable-ssr");
  expect(seedAt).toBeGreaterThanOrEqual(0);
  expect(volumeAt).toBeGreaterThan(seedAt);
  expect(rootAt).toBeGreaterThan(volumeAt);
  expect(JSON.parse(blockAfter(html, '<script type="application/json" id="wcs-seed-user">'))).toEqual({ name: "Alice", roles: ["admin", "editor"] });

  // without JavaScript: what the server rendered — the volume grafted in renderToString, the root's getters read it
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const before = await plain.newPage();
  await before.goto(`${BASE}/seed-check`);
  await expect(before.locator("#name")).toHaveText("Alice");
  await expect(before.locator("#roles")).toHaveText("admin, editor");
  await expect(before.locator("#summary")).toHaveText("Alice has 2 roles");
  await plain.close();

  // with it: the same values, then ordinary state — a binding writes back to them, the root's method writes them
  const messages = collect(page);
  await page.goto(`${BASE}/seed-check`);
  await hydrated(page);
  await expect(page.locator("#name")).toHaveText("Alice");
  await expect(page.locator("#name-input")).toHaveValue("Alice");
  await page.locator("#name-input").fill("Ana");
  await expect(page.locator("#name")).toHaveText("Ana");
  await expect(page.locator("#summary")).toHaveText("Ana has 2 roles");
  await page.locator("#add-role").click();
  await expect(page.locator("#roles")).toHaveText("admin, editor, reader");
  await expect(page.locator("#summary")).toHaveText("Ana has 3 roles");
  expect(messages).toEqual([]);
});

test("seed: 読者が打った </script> は、seed でもスナップショットでもデータのまま", async ({ page, request }) => {
  const url = `${BASE}/seed-check?name=${encodeURIComponent(TYPED)}`;
  const html = await (await request.get(url)).text();
  // each block holds no "<" and reads back what was typed: the seed (seed.ts) and the snapshot (@wcstack/server)
  expect(JSON.parse(blockAfter(html, '<script type="application/json" id="wcs-seed-user">')).name).toBe(TYPED);
  const snapshot = html.slice(html.indexOf("<wcs-ssr version="));
  expect(JSON.parse(blockAfter(snapshot, '<script type="application/json">')).user.name).toBe(TYPED);

  // in the browser: the text is shown and is the input's value, and nothing of it ran as a script
  const messages = collect(page);
  await page.goto(url);
  await hydrated(page);
  await expect(page.locator("#name")).toHaveText(TYPED);
  await expect(page.locator("#name-input")).toHaveValue(TYPED);
  await expect(page).toHaveTitle("Seed check — SSR News");
  const ran = await page.evaluate(() =>
    [...document.scripts].filter((s) => s.type !== "application/json" && (s.textContent ?? "").includes("injected")).length);
  expect(ran).toBe(0);
  expect(messages).toEqual([]);
});

test("seed: キャッシュは seed ごと — 同じ URL でも、別の読者の値で描いたページは渡らない", async ({ request }) => {
  // the cookie "name" gives the reader's name: the URL is the same for both
  const run = Math.random().toString(36).slice(2, 8);
  const ana = `Ana-${run}`, ben = `Ben-${run}`;
  const get = async (name: string) => {
    const res = await request.get(`${BASE}/seed-check`, { headers: { Cookie: `name=${name}` } });
    return { cache: res.headers()["x-render-cache"], html: await res.text() };
  };
  const first = await get(ana);
  expect(first.cache).toBe("miss");
  expect(first.html).toContain(`>${ana}</span>`);
  const other = await get(ben);
  expect(other.cache).toBe("miss");
  expect(other.html).toContain(`>${ben}</span>`);
  expect(other.html).not.toContain(ana);
  const again = await get(ana);
  expect(again.cache).toBe("hit");
  expect(again.html).toContain(`>${ana}</span>`);
  expect(again.html).not.toContain(ben);
});
