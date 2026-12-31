import { test, expect, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

// examples/shared-list — @wcstack/sync と、アプリ自身のサーバー・サインイン・表。二人のページ、断られる変更、別の経路からの
// 書き込み、サーバーの停止と再開、サインアウトを、実ブラウザと実際の WebSocket で見る。サーバーの @wcstack/* は
// e2e/local-packages.mjs が、ページの CDN の URL は下の route が、packages/*/dist に向ける。
const PORT = 9500 + 10 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const APP = `http://localhost:${PORT}`;
const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

let dir: string, server: ChildProcess;
async function start(): Promise<void> {
  server = spawn(process.execPath, ["--import", "./e2e/local-packages.mjs", "examples/shared-list/server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DB: join(dir, "app.db"), RECHECK: "200" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await Promise.race([once(server.stdout!, "data"), once(server, "exit").then(() => Promise.reject(new Error("the server did not start")))]);
}
async function stop(signal: NodeJS.Signals): Promise<number | null> {
  const over = once(server, "exit");
  server.kill(signal);
  return (await over)[0];
}
test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "shared-list-"));
  await start();
});
test.afterEach(async () => {
  if (server.exitCode === null && server.signalCode === null) await stop("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});
function sql(text: string): any[] {
  const db = new DatabaseSync(join(dir, "app.db"));
  db.exec("PRAGMA busy_timeout = 2000");
  try {
    return db.prepare(text).all();
  } finally {
    db.close();
  }
}

async function open(browser: Browser, user: string | null, list = "home"): Promise<Page> {
  const context = await browser.newContext();
  if (user) await context.addCookies([{ name: "user", value: user, url: APP }]);
  await context.route("https://cdn.jsdelivr.net/npm/@wcstack/**", (route) => {
    const [, pkg, file] = /@wcstack\/([^@]+)@[^/]+\/(.+)$/.exec(route.request().url())!;
    return route.fulfill({ path: join(ROOT, "packages", pkg, file), contentType: "text/javascript", headers: { "access-control-allow-origin": "*" } });
  });
  const page = await context.newPage();
  await page.goto(`${APP}/?list=${list}`);
  return page;
}
const texts = (page: Page) => page.locator("li span");
async function add(page: Page, text: string): Promise<void> {
  await page.fill("#draft", text);
  await page.press("#draft", "Enter");
}

test("二人のページが同じ一覧を見て、アプリの表に残る", async ({ browser }) => {
  const ann = await open(browser, "ann"), bob = await open(browser, "bob"), work = await open(browser, "bob", "work");
  for (const p of [ann, bob, work]) await expect(p.locator("#sync")).toHaveText("live");
  await expect(ann.locator("#title")).toHaveValue("Groceries");
  await expect(work.locator("#title")).toHaveValue("Release");

  await add(ann, "Milk");
  await expect(texts(bob)).toHaveText(["Milk"]);
  await bob.check("li input");
  await expect(ann.locator("li input")).toBeChecked();
  await expect(ann.locator("#left")).toHaveText("0");
  expect(sql("SELECT body, done_at IS NOT NULL AS done FROM tasks")).toEqual([{ body: "Milk", done: 1 }]);

  // 断られたら、理由と一緒に元に戻る: 規則で、保存先で
  await bob.fill("#title", "Mine");
  await bob.press("#title", "Tab");
  await expect(bob.locator("#error")).toHaveText("Only the owner renames the list");
  await expect(bob.locator("#title")).toHaveValue("Groceries");
  await add(ann, " ");
  await expect(ann.locator("#error")).toHaveText("An item needs a text");
  await expect(texts(ann)).toHaveText(["Milk"]);

  // アプリのほかの部分が書いて、知らせる
  expect((await ann.request.post(`${APP}/import?list=home`)).status()).toBe(204);
  await expect(texts(bob)).toHaveText(["Milk", "Imported"]);
  // 知らせなかった書き込みは、次の変更の保存のときに分かり、両方が残る
  sql("UPDATE tasks SET body = 'Oat milk' WHERE body = 'Milk'");
  await bob.uncheck("li:first-child input");
  await expect(texts(ann)).toHaveText(["Oat milk", "Imported"]);
  await expect(ann.locator("li:first-child input")).not.toBeChecked();

  await expect(texts(work)).toHaveCount(0);
});

test("サーバーが落ちている間の変更は、戻ったときに届く。止めれば自分で終わる", async ({ browser }) => {
  const ann = await open(browser, "ann"), bob = await open(browser, "bob");
  await add(ann, "Milk");
  await expect(texts(bob)).toHaveText(["Milk"]);
  await stop("SIGKILL");
  await expect(ann.locator("#sync")).toHaveText("offline");
  await add(ann, "Bread");
  await expect(texts(ann)).toHaveText(["Milk", "Bread"]);
  await start();
  await expect(texts(bob)).toHaveText(["Milk", "Bread"], { timeout: 15_000 });
  expect(sql("SELECT body FROM tasks ORDER BY rowid").map((r) => r.body)).toEqual(["Milk", "Bread"]);
  expect(await stop("SIGTERM")).toBe(0);
  await expect(ann.locator("#sync")).not.toHaveText("live");
});

test("サインインしていない人、部屋に入れない人、サインアウトした人、よそのサイトは入れない", async ({ browser }) => {
  await expect((await open(browser, null)).locator("#sync")).toHaveText("signed-out");
  const out = await open(browser, "ann", "work");
  await expect(out.locator("#sync")).toHaveText("refused");
  await expect(out.locator("#title")).toHaveValue("");

  // ann が一覧から外されると、開いているページも切られる
  const bob = await open(browser, "bob");
  await expect(bob.locator("#sync")).toHaveText("live");
  sql("DELETE FROM members WHERE list_id = 'home' AND user_id = 'bob'");
  await expect(bob.locator("#sync")).toHaveText("refused");

  const dial = (origin?: string) => new Promise<string>((ok) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/sync?list=home`, { origin, headers: { cookie: "user=ann" } });
    ws.on("open", () => { ws.close(); ok("open"); });
    ws.on("unexpected-response", (_, res) => { ws.terminate(); ok(String(res.statusCode)); });
    ws.on("error", () => {});
  });
  expect(await dial("https://evil.example")).toBe("403");
  expect(await dial()).toBe("403");
  expect(await dial(APP)).toBe("open");
});

test("ほかの人が書いた javascript: の URL は、押しても、このページで動かない", async ({ browser }) => {
  const ann = await open(browser, "ann"), bob = await open(browser, "bob");
  // (the list as an app of links would show it; written in before the page's scripts run)
  await ann.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return;
      const li = document.querySelector<HTMLTemplateElement>("ul template")!.content.querySelector("li")!;
      li.insertAdjacentHTML("beforeend", '<a href="#none" data-wcs="href: .text">open</a>');
    });
  });
  await ann.reload();
  for (const p of [ann, bob]) await expect(p.locator("#sync")).toHaveText("live");
  await add(bob, "javascript:void(document.title='bob was here')");
  await expect(texts(ann)).toHaveCount(1);
  await expect(ann.locator("li a")).toHaveAttribute("href", "#none");
  await ann.click("li a");
  await expect(ann).toHaveTitle("A shared list");
});
