import { test, expect, type Page } from "@playwright/test";

// 5.0 の予告（4.34 の v5-migration の後付け。docs/migration-v5.md、docs/v4-direction-2026-10.md §5.31）のうち、実ブラウザで
// しか確かめられないもの。
//
// - #prevent の無い onsubmit: のフォーム: 4.x はブラウザが送り（ページは読み直され、コンソールは消える）、4.34 の後付けは
//   sessionStorage に覚えて次の読み込みで言った。5.0 は action も method も無いフォームを送らせないので、ページは
//   読み直されず、何も言わない（予告 submit-default は 5.0 の変更と一緒に外れた。happy-dom はページを読み直さない）。
// - 行が持っていた id の別のオブジェクトを渡した一覧: 4.x は行を作り直し、4.34 はそう言った。5.0 は行を残すので、
//   言わない（予告 rows-by-id は 5.0 の変更と一緒に外れた）。
//
// 保存値の最初の同期の予告は、到着順のスイート（arrival-order.spec.ts の storage のページ）が、どの順でも出ることを確かめる。

const FIXTURE = "/e2e/fixtures/v5-migration.html";

function notices(page: Page): string[] {
  const seen: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning" && message.text().includes("[wcs/v5-migration]")) seen.push(message.text());
  });
  return seen;
}

test.describe("e2e/fixtures/v5-migration — 5.0 の予告", () => {
  test("action も method も無いフォームは送られない: ページは読み直されず、ハンドラは走り、何も言わない（5.0）", async ({ page }) => {
    const seen = notices(page);
    await page.goto(FIXTURE);
    await expect(page.locator("#people li")).toHaveCount(2);
    // 読み直されれば消える印
    await page.evaluate(() => { (window as any).stayed = true; });

    // #prevent は無いが、5.0 の onsubmit: が送信を防ぐ（4.x は同じ URL に "?" を付けて読み直した）
    await page.locator("#go").click();
    await expect(page.locator("#saved")).toHaveText("1");
    expect(await page.evaluate(() => (window as any).stayed)).toBe(true);
    expect(new URL(page.url()).search).toBe("");
    expect(seen).toEqual([]);
  });

  test("同じ id の別のオブジェクトを渡した一覧は、行を残して新しい値を描き、何も言わない（5.0）", async ({ page }) => {
    const seen = notices(page);
    await page.goto(FIXTURE);
    await expect(page.locator("#people li")).toHaveCount(2);
    const first = await page.locator("#people li").first().elementHandle();

    await page.locator("#refetch").click();
    await expect(page.locator("#people li")).toHaveText(["a!", "b!"]);
    // 5.0: 同じ要素が残る（4.x は作り直した）
    expect(await first!.evaluate((li) => li.isConnected)).toBe(true);
    expect(seen).toEqual([]);
  });
});
