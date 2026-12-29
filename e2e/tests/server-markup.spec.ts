import { test, expect, type Page } from "@playwright/test";
import { collectErrors } from "./helpers";

// Node ではないサーバーが描いた一覧を、for: が引き継ぐ（enable-ssr="markup-1"、docs/server-markup-format.md）。
// 単体テスト（packages/state/__tests__/ssr-markup.test.ts）で見られないところをここで見る: ブラウザーの表の
// 読み方、スクリプトが届く前の画面と入力、レイアウトのずれ。
const items = [{ name: "a", qty: 2 }, { name: "b", qty: 0 }];

/** 1 つの部品から、行とテンプレートの両方を描く（テンプレート言語が残す改行も残す）。 */
const row = (item?: (typeof items)[number]) => `
  <tr>
    <td data-wcs="textContent: .name">${item?.name ?? ""}</td>
    <td><input type="number" data-wcs="value: .qty" value="${item?.qty ?? ""}"></td>
  </tr>
`;
const rows = `<template data-wcs="for: page.items">${row()}</template>
  <!--wcs-rows-->
  ${items.map((i) => `<!--wcs-row-->${row(i)}`).join("\n")}
  <!--wcs-end-->`;

const html = (table: string) => `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
<script type="application/json" id="seed">${JSON.stringify({ items })}</script>
<wcs-state mount="page" state="seed"></wcs-state>
<wcs-state enable-ssr="markup-1"><script type="module">
export default {
  ready: false,
  $connectedCallback() { this.ready = true; },
  get total() { return this.$getAll("page.items.*.qty", []).reduce((a, b) => a + b, 0); },
  add() { this["page.items"] = this["page.items"].concat({ name: "c", qty: 5 }); },
};
</script></wcs-state>
${table}
<p>合計 <output data-wcs="textContent: total">2</output></p>
<button data-wcs="onclick: add">足す</button><i data-wcs="textContent: ready"></i>
<script type="module" src="/packages/state/dist/auto.min.js"></script>`;

/** ページを開く。state の本体は `arrive()` まで届かない。 */
async function open(page: Page, table: string) {
  let arrive = () => {};
  const held = new Promise<void>((r) => (arrive = r));
  await page.route("**/server-markup.html", (route) => route.fulfill({ contentType: "text/html", body: html(table) }));
  await page.route("**/state/dist/auto.min.js", async (route) => { await held; await route.continue(); });
  await page.addInitScript(() => {
    (window as any).shift = 0;
    // Firefox には無い
    if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as any).shift += (e as any).value; }).observe({ type: "layout-shift", buffered: true });
  });
  const warnings: string[] = [];
  page.on("console", (m) => { if (m.type() === "warning") warnings.push(m.text()); });
  await page.goto("/server-markup.html", { waitUntil: "commit" });
  return { arrive, warnings };
}

for (const [name, table] of [
  ["tbody を書いた表", `<table><tbody>${rows}</tbody></table>`],
  ["tbody を書かない表", `<table>${rows}</table>`],
]) {
  test(`${name}: 届く前から行が見え、入力が残り、同じ要素のまま動き出す`, async ({ page }) => {
    const errors = collectErrors(page);
    const { arrive, warnings } = await open(page, table);
    const names = page.locator("tr td:first-child");
    await expect(names).toHaveText(["a", "b"]);
    await page.locator("input").nth(1).fill("3");
    await page.evaluate(() => { (window as any).before = [...document.querySelectorAll("tr")]; });
    arrive();

    // スクリプトの前に入れた 3 が状態に入り、合計が 5 になる
    await expect(page.locator("output")).toHaveText("5");
    await expect(page.locator("i")).toHaveText("true");
    expect(await page.evaluate(() => [...document.querySelectorAll("tr")].every((tr, i) => tr === (window as any).before[i]))).toBe(true);
    expect(await page.evaluate(() => (window as any).shift)).toBe(0);

    await page.getByRole("button").click();
    await expect(names).toHaveText(["a", "b", "c"]);
    await page.locator("input").nth(0).fill("10");
    await expect(page.locator("output")).toHaveText("18");
    // [wcs/inserted-unbound] は 1 秒あまり後に出る
    await page.waitForTimeout(1300);
    expect(warnings).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("JavaScript が無くても一覧が見える", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.setContent(html(`<table><tbody>${rows}</tbody></table>`));
  await expect(page.locator("tr td:first-child")).toHaveText(["a", "b"]);
  await context.close();
});
