import { test, expect } from "@playwright/test";

// 5.0 の既定のうち、実ブラウザでしか確かめられないもの（docs/migration-v5.md#submit-default・#rows-by-id）。
//
// - #prevent の無い onsubmit: のフォーム: 4.x はブラウザが送った（ページは読み直され、コンソールは消える — happy-dom は
//   ページを読み直さない）。5.0 は action も method も無いフォームを送らせないので、ページは読み直されない。
// - 行が持っていた id の別のオブジェクトを渡した一覧: 4.x は行を作り直した。5.0 は行の要素を残す。
//
// 4.34 はどちらも後付け v5-migration で予告した（[wcs/v5-migration]）。後付けは 5.0 で無くなった
// （docs/migration-v5.md#v5-migration-removed）。

const FIXTURE = "/e2e/fixtures/v5-defaults.html";

test.describe("e2e/fixtures/v5-defaults — 5.0 の既定", () => {
  test("action も method も無いフォームは送られない: ページは読み直されず、ハンドラは走る", async ({ page }) => {
    await page.goto(FIXTURE);
    await expect(page.locator("#people li")).toHaveCount(2);
    // 読み直されれば消える印
    await page.evaluate(() => { (window as any).stayed = true; });

    // #prevent は無いが、5.0 の onsubmit: が送信を防ぐ（4.x は同じ URL に "?" を付けて読み直した）
    await page.locator("#go").click();
    await expect(page.locator("#saved")).toHaveText("1");
    expect(await page.evaluate(() => (window as any).stayed)).toBe(true);
    expect(new URL(page.url()).search).toBe("");
  });

  test("同じ id の別のオブジェクトを渡した一覧は、行を残して新しい値を描く", async ({ page }) => {
    await page.goto(FIXTURE);
    await expect(page.locator("#people li")).toHaveCount(2);
    const first = await page.locator("#people li").first().elementHandle();

    await page.locator("#refetch").click();
    await expect(page.locator("#people li")).toHaveText(["a!", "b!"]);
    // 5.0: 同じ要素が残る（4.x は作り直した）
    expect(await first!.evaluate((li) => li.isConnected)).toBe(true);
  });
});
