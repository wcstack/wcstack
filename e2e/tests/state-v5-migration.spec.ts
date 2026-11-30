import { test, expect, type Page } from "@playwright/test";

// 5.0 の予告（4.34 の v5-migration の後付け。docs/migration-v5.md、docs/v4-direction-2026-10.md §5.31）のうち、実ブラウザで
// しか確かめられないもの。
//
// - 何も止めなかったので、ブラウザがフォームを送る: ページは読み直され、コンソールは消える。後付けは sessionStorage に
//   覚えておき、同じタブの次の読み込みでもう一度言う（happy-dom はページを読み直さない）。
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
  test("防がれなかった送信の予告は、読み直した後のページでも出る", async ({ page }) => {
    const seen = notices(page);
    await page.goto(FIXTURE);
    await expect(page.locator("#people li")).toHaveCount(2);
    expect(seen).toEqual([]);

    // #prevent が無いので、ハンドラの後でブラウザがフォームを送る: 同じ URL に "?" が付いて読み直される
    await page.locator("#go").click();
    await page.waitForURL(/v5-migration\.html\?$/);
    await expect(page.locator("#people li")).toHaveCount(2);

    // 送る直前と、読み直した後の 2 回
    await expect.poll(() => seen.filter((text) => text.endsWith("(docs/migration-v5.md#submit-default)")).length).toBe(2);
    expect(seen[0]).toContain(`<form data-wcs="onsubmit: save">: nothing prevented the submission`);
    expect(seen[0]).toContain("onsubmit#prevent:");
    // 覚えていたものは 1 回で消える: もう一度読み込んでも言わない
    await page.reload();
    await expect(page.locator("#people li")).toHaveCount(2);
    expect(seen.length).toBe(2);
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
