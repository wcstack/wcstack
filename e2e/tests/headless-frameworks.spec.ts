import { test, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { collectErrors } from "./helpers";

// @wcstack/state/headless の subscribe / version を、本物の React と Vue の画面で確かめる
// （docs/headless-state-design.md §9）。主題は知らせる時機: React は入力イベントの直後に、制御された入力欄を前の値へ
// 戻す。知らせがマイクロタスク 1 つでも遅れると、その後に新しい値が入ってカーソルが末尾へ飛ぶ。
//
// React・Vue・Vite は examples/fw-inventory のものを使う（e2e.yml が npm ci する。手元では先に同じことをする）。
const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const EXAMPLE = resolve(ROOT, "examples/fw-inventory");
let script = "";

test.beforeAll(async () => {
  if (!existsSync(resolve(EXAMPLE, "node_modules/vite"))) {
    throw new Error("React, Vue and Vite are not installed: cd examples/fw-inventory && npm ci");
  }
  const modules = resolve(EXAMPLE, "node_modules");
  const { build } = await import(pathToFileURL(createRequire(resolve(EXAMPLE, "package.json")).resolve("vite")).href);
  const result = await build({
    root: EXAMPLE, configFile: false, logLevel: "error", mode: "production",
    resolve: { alias: [
      { find: "@wcstack/state/headless", replacement: resolve(ROOT, "packages/state/dist/headless.js") },
      { find: /^(react|react-dom|vue)(?=$|\/)/, replacement: `${modules}/$1` },
    ] },
    build: { write: false, rollupOptions: { input: resolve(ROOT, "e2e/fixtures/headless-frameworks.js") } },
  });
  script = result.output[0].code;
});

test.beforeEach(async ({ page }) => {
  await page.route("**/headless-frameworks.html", (route) => route.fulfill({
    contentType: "text/html", body: `<!doctype html><link rel="icon" href="data:,"><div id="react"></div><div id="vue"></div><script type="module">${script.replaceAll("</script", "<\\/script")}</script>`,
  }));
});

for (const name of ["react", "vue"]) {
  test(`${name}: 入力欄の途中に続けて打っても、文字の順とカーソルの位置が保たれる`, async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/headless-frameworks.html");
    const input = page.locator(`#${name}-text`);
    await expect(input).toHaveValue("hello");
    await input.evaluate((el: HTMLInputElement) => { el.focus(); el.setSelectionRange(2, 2); });
    await page.keyboard.type("XYZ");
    await expect(input).toHaveValue("heXYZllo");
    expect(await input.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(5);
    expect(errors).toEqual([]);
  });

  test(`${name}: 行の中の書き込みと await の後の書き込みが、一覧と集計に届く`, async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/headless-frameworks.html");
    const row = page.locator(`#${name}-list li`).nth(5);
    const total = page.locator(`#${name}-total`);
    await expect(total).toHaveText("100");
    await page.evaluate((n) => { (window as any).app[n].write((s: any) => { s["items.5.qty"] = 7; }); }, name);
    await expect(row).toHaveText("7");
    await expect(total).toHaveText("106");
    await page.evaluate((n) => (window as any).app[n].write((s: any) => s.refill()), name);
    await expect(row).toHaveText("50");
    await expect(total).toHaveText("149");
    expect(errors).toEqual([]);
  });
}

test("react: 1 行を書くと、その行と集計は描き直され、ほかの行は描き直されない", async ({ page }) => {
  await page.goto("/headless-frameworks.html");
  await expect(page.locator("#react-total")).toHaveText("100");
  await page.evaluate(() => {
    const { react, renders } = (window as any).app;
    for (const k of Object.keys(renders)) delete renders[k];
    react.write((s: any) => { s["items.5.qty"] = 7; });
  });
  await expect(page.locator("#react-total")).toHaveText("106");
  const renders = await page.evaluate(() => (window as any).app.renders);
  expect(Object.keys(renders).sort()).toEqual(["row5", "total"]);
});
