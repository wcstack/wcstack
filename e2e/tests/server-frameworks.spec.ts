import { test, expect, type Page } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { attachFailedRequests } from "./helpers";

// examples/server-frameworks — 同じ注文アプリを Hono・Django・Rails・Laravel（PHP・Go・Rust）で書いたもの（docs/server-frameworks.md）。
// どのサーバーにも同じテストを通す。サーバーが描いた HTML に wcstack が足すこと（JS なしでも注文できる、検証はサーバー）と、
// 一覧を JSON から描いてサーバーへ書き戻すこと（CSRF のトークン付き）を確かめる。
//
// Python・Ruby・PHP・Go・Rust とそれぞれの依存が要るので、SERVER_FRAMEWORKS に名前を並べたものだけを動かす
// （.github/workflows/server-frameworks.yml がどれも入れて動かす）。CDN の wcstack は packages/wcstack/dist で答える。
const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const EXAMPLES = resolve(ROOT, "examples/server-frameworks");
const PORT = 8310 + 10 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const PYTHON = process.env.PYTHON ?? "python3";
const LARAVEL_ROUTER = "vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php";

const SERVERS: Record<string, { port: number; command: (port: number) => [string, string[]]; cwd?: string }> = {
  hono: { port: PORT, command: () => [process.execPath, ["server.js"]] },
  django: { port: PORT + 1, command: (port) => [PYTHON, ["manage.py", "runserver", "--noreload", `127.0.0.1:${port}`]] },
  rails: { port: PORT + 2, command: (port) => ["bundle", ["exec", "puma", "-b", `tcp://127.0.0.1:${port}`]] },
  // what `php artisan serve` starts, without the process between
  laravel: { port: PORT + 3, cwd: "public", command: (port) => ["php", ["-S", `127.0.0.1:${port}`, `../${LARAVEL_ROUTER}`]] },
  // built beforehand (go build -o app . / cargo build); both read SERVER_PORT
  "laravel-go": { port: PORT + 4, command: () => ["./app", []] },
  "laravel-rust": { port: PORT + 5, command: () => ["target/debug/shop", []] },
};
const wanted = (process.env.SERVER_FRAMEWORKS ?? "").split(",").filter(Boolean);
const FRONT = ["order.js", "orders.js", "style.css"];
const FRONT_DIRS: Record<string, (file: string) => string> = {
  hono: (file) => `public/${file}`,
  django: (file) => `shop/static/shop/${file}`,
  rails: (file) => (file.endsWith(".css") ? `app/assets/stylesheets/${file}` : `app/javascript/${file}`),
  laravel: (file) => `public/${file}`,
  "laravel-go": (file) => `public/${file}`,
  "laravel-rust": (file) => `public/${file}`,
};

test("どのサーバーの JS と CSS も同じ", () => {
  for (const file of FRONT) {
    const [first, ...rest] = Object.entries(FRONT_DIRS).map(([name, at]) => readFileSync(resolve(EXAMPLES, name, at(file)), "utf8"));
    for (const other of rest) expect(other).toBe(first);
  }
});

for (const [name, { port, command, cwd }] of Object.entries(SERVERS)) {
  test.describe(name, () => {
    test.skip(!wanted.includes(name), `SERVER_FRAMEWORKS に ${name} が無い`);
    test.describe.configure({ mode: "serial" });
    const base = `http://127.0.0.1:${port}`;
    let server: ChildProcess;
    let output = "";
    let problems: string[];

    test.beforeAll(async () => {
      const [file, args] = command(port);
      server = spawn(file, args, { cwd: resolve(EXAMPLES, name, cwd ?? "."), env: { ...process.env, PORT: String(port), SERVER_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
      for (const stream of [server.stdout, server.stderr]) stream?.on("data", (chunk: Buffer) => { output = (output + chunk).slice(-4000); });
      await expect(async () => {
        if (server.exitCode !== null) throw new Error(`${name} exited with ${server.exitCode}: ${output}`);
        expect((await fetch(base)).status, output).toBe(200);
      }).toPass({ timeout: 25_000 });
    });
    test.afterAll(async () => {
      if (!server || server.exitCode !== null) return;
      const exited = new Promise((done) => server.once("exit", done));
      server.kill();
      await exited;
    });

    // Every warning counts: the diagnostics add-on says there what is wrong with a page.
    test.beforeEach(async ({ context, page }) => {
      problems = [];
      await context.route("https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js", (route) =>
        route.fulfill({ path: resolve(ROOT, "packages/wcstack/dist/auto.min.js"), contentType: "text/javascript", headers: { "access-control-allow-origin": "*" } }));
      page.on("pageerror", (error) => problems.push(error.message));
      page.on("console", (message) => { if (["error", "warning"].includes(message.type())) problems.push(message.text()); });
      attachFailedRequests(page);
    });
    // The status a test asks for itself is logged by the browser.
    const clean = () => expect(problems.filter((text) => !/Failed to load resource.*(404|419|403|422)/.test(text))).toEqual([]);

    const bags = (page: Page, beans: string) => page.getByLabel(beans);
    const total = (page: Page) => page.locator("output");
    async function order(page: Page, who: string) {
      await page.goto(base);
      await page.getByLabel("Name").fill(who);
      await bags(page, "Ethiopia").fill("2");
      await expect(total(page)).toHaveText("2,760");
      await page.getByRole("button", { name: "Place the order" }).click();
      await expect(page).toHaveURL(`${base}/orders`);
    }

    test("サーバーが描いた行に、小計と合計とボタンの制御が付く", async ({ page }) => {
      await page.goto(base);
      const button = page.getByRole("button", { name: "Place the order" });
      await expect(button).toBeDisabled();
      await bags(page, "Ethiopia").fill("2");
      await bags(page, "Brazil").fill("1");
      await expect(page.locator("tbody tr").nth(0)).toContainText("¥2,760");
      await expect(page.locator("tbody tr").nth(1)).toContainText("¥980");
      await expect(total(page)).toHaveText("3,740");
      await expect(button).toBeEnabled();
      await bags(page, "Ethiopia").fill("");
      await expect(total(page)).toHaveText("980");
      clean();
    });

    test("wcstack が届く前に入力した値も、合計に入る", async ({ page, context }) => {
      let release!: () => void;
      const held = new Promise<void>((done) => { release = done; });
      await context.route("https://cdn.jsdelivr.net/**", async (route) => { await held; await route.fallback(); });
      await page.goto(base, { waitUntil: "commit" });
      await bags(page, "Brazil").fill("4");
      await expect(total(page)).toHaveText("0");
      release();
      await expect(total(page)).toHaveText("3,920");
      await expect(bags(page, "Brazil")).toHaveValue("4");
      clean();
    });

    test("検証はサーバーがし、入力した値はエラーの画面に残る", async ({ page }) => {
      await page.goto(base);
      await page.getByLabel("Name").fill("   ");
      await bags(page, "Brazil").fill("3");
      await expect(total(page)).toHaveText("2,940");
      await page.getByRole("button", { name: "Place the order" }).click();
      await expect(page.getByRole("alert")).toContainText("Enter your name");
      await expect(bags(page, "Brazil")).toHaveValue("3");
      await expect(total(page)).toHaveText("2,940");
      await bags(page, "Brazil").fill("4");
      await expect(total(page)).toHaveText("3,920");
      clean();
    });

    test("画面を通さない不正な数量も、サーバーが断る", async ({ page }) => {
      for (const quantity of ["99", "-1", "abc"]) {
        await page.goto(base);
        await page.getByLabel("Name").fill("Aoi");
        await page.evaluate((value) => {
          const input = document.querySelector<HTMLInputElement>("#ethiopia")!;
          input.type = "text";
          input.value = value;
          HTMLFormElement.prototype.submit.call(input.form!);
        }, quantity);
        await expect(page.getByRole("alert")).toContainText(/Choose/);
      }
      clean();
    });

    test("注文が一覧に出て、受け取り済みがサーバーに残る。名前の HTML は文字のまま", async ({ page }) => {
      const who = `<!--<script></script><b>"Aoi" & {{ x }}`;
      await order(page, who);
      const row = page.locator("tbody tr").first();
      await expect(row).toContainText(who);
      await expect(row).toContainText("2 × Ethiopia Yirgacheffe");
      await expect(row).toContainText("¥2,760");
      await expect(page.getByText("1 waiting to be collected")).toBeVisible();
      await row.getByRole("button", { name: "Mark as collected" }).click();
      await expect(row.getByRole("button", { name: "Mark as waiting" })).toBeEnabled();
      await expect(page.getByText("0 waiting to be collected")).toBeVisible();
      await page.reload();
      await expect(page.locator("tbody tr").first().getByRole("button", { name: "Mark as waiting" })).toBeVisible();
      clean();
    });

    test("一覧の更新が断られたら、画面は元のままで、そう知らせる", async ({ page }) => {
      await order(page, "Aoi");
      await page.context().clearCookies(); // the session is gone: no such order, or no such token
      const row = page.locator("tbody tr").first();
      await row.getByRole("button", { name: "Mark as collected" }).click();
      await expect(page.getByRole("alert")).toContainText("The order was not changed");
      await expect(row.getByRole("button", { name: "Mark as collected" })).toBeEnabled();
      clean();
    });

    test("別の画面へ行って戻っても、入力欄と合計が食い違わない", async ({ page }) => {
      await page.goto(base);
      await bags(page, "Decaf").fill("2");
      await expect(total(page)).toHaveText("2,400");
      await page.getByRole("link", { name: "Your orders" }).click();
      await expect(page.getByText("No orders yet.")).toBeVisible();
      await page.goBack();
      await expect(page.getByRole("heading", { name: "Order coffee beans" })).toBeVisible();
      await expect(async () => {
        const quantity = Number(await bags(page, "Decaf").inputValue());
        expect(await total(page).textContent()).toBe((quantity * 1200).toLocaleString("en-US"));
      }).toPass();
      await bags(page, "Decaf").fill("3");
      await expect(total(page)).toHaveText("3,600");
      clean();
    });

    test("サーバーが返した HTML は lint --strict を通る", async ({ page }, info) => {
      await order(page, "Aoi"); // with a row: an empty list has no shape to check its paths against
      const site = info.outputPath("site");
      const files: string[] = [];
      for (const [path, file] of [["/", "order.html"], ["/orders", "orders.html"]]) {
        // Laravel's asset() writes the whole URL, which the lint does not read
        const html = (await (await page.request.get(base + path)).text()).replaceAll(base, "");
        const src = /<wcs-state src="([^"]+)"/.exec(html)![1];
        mkdirSync(join(site, dirname(src)), { recursive: true });
        writeFileSync(join(site, src), await (await page.request.get(base + src)).text());
        writeFileSync(join(site, file), html);
        files.push(join(site, file));
      }
      const lint = spawnSync(process.execPath, [resolve(ROOT, "packages/lint/dist/cli.cjs"), "--strict", `--root=${site}`, ...files], { encoding: "utf8" });
      expect(lint.status, lint.stdout + lint.stderr).toBe(0);
    });

    test("JavaScript なしでも注文できる", async ({ browser }) => {
      const context = await browser.newContext({ javaScriptEnabled: false });
      const page = await context.newPage();
      await page.goto(base);
      await expect(bags(page, "Ethiopia")).toHaveValue("0");
      await page.getByLabel("Name").fill("Aoi");
      await bags(page, "Ethiopia").fill("1");
      await page.getByRole("button", { name: "Place the order" }).click();
      await expect(page).toHaveURL(`${base}/orders`);
      await context.close();
    });
  });
}
