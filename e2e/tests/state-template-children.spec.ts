import { test, expect } from "@playwright/test";

// 中身が .content でなく要素の直下にある for: / if: のテンプレート（[wcs/template-children]、#878）の、実ブラウザでの
// 回帰テスト。React の JSX と Vue のテンプレートは createElement と appendChild で <template> を作るので、この形に
// なる。happy-dom は子を .content に入れるので、単体テストでは起きない。
const tail = "draws nothing: its markup is on the element itself, not in its .content.";

test.describe("e2e/fixtures/template-children", () => {
  test("appendChild で作った for: / if: のテンプレートは何も描かず、束縛ごとに 1 回知らされる。HTML で書いたものは描かれ、何も言わない", async ({ page }) => {
    const messages: string[] = [];
    page.on("console", (m) => { if (m.type() === "warning" || m.type() === "error") messages.push(m.text()); });
    page.on("pageerror", (e) => messages.push(`pageerror: ${e.message}`));
    await page.goto("/e2e/fixtures/template-children.html");

    // 最初の走査
    await expect(page.locator("#parsed li")).toHaveText(["a", "b"]);
    await expect(page.locator("#built li")).toHaveCount(0);
    await expect(page.locator("#branch p")).toHaveCount(0);
    expect(messages).toEqual([
      expect.stringContaining(`[wcs/template-children] <template data-wcs="for: items"> ${tail}`),
      expect.stringContaining(`[wcs/template-children] <template data-wcs="if: open"> ${tail}`),
    ]);

    // 後から binder に渡したもの。作り直して渡しても、言い直さない
    await page.click("#append");
    await page.click("#append");
    await expect(page.locator("#slot li")).toHaveCount(0);
    expect(messages).toHaveLength(3);
    expect(messages[2]).toContain(`[wcs/template-children] <template data-wcs="for: later"> ${tail}`);

    // 警告のとおり HTML の文字列で入れれば、描かれる
    await page.click("#string");
    await expect(page.locator("#slot li")).toHaveText(["c"]);
    expect(messages).toHaveLength(3);
  });
});
