import { test, expect } from "@playwright/test";
import { collectErrors } from "./helpers";

// #843: clipboard の README の「読む」例は、<wcs-clipboard> に `text: pasted` と書く。`text:` は `textContent:` の短い形で、
// 4.x まではどの要素でもそう読んだ: 宣言を持つ <wcs-clipboard> に textContent というメンバーは無いので束縛は拒まれ
// （#38）、要素のスクリプトが先に届くとページの初期化ごと失敗した。メンバー `text` は、スプレッドでしか束ねられなかった。
// 5.0 から、宣言に text というメンバーを持つ要素の `text:` は、そのメンバーを束ねる。
//
// クリップボードは本物。コンテキストに clipboard-read / clipboard-write を与え、ページの外から書いた文字を
// Paste のボタンで読ませる。

const FIXTURE = "/e2e/fixtures/clipboard-read.html";

test.describe("clipboard-read — <wcs-clipboard> の text を名前で束ねる", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("README の読む例: Paste でクリップボードの文字が state に届いて描かれる。何も報告されない", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(FIXTURE);
    await expect(page.getByRole("button", { name: "Paste" })).toBeVisible();
    // the page is bound: the element's first value (an empty string) reached the state, and nothing was refused
    await expect(page.locator("#pasted")).toHaveText("");
    expect(errors).toEqual([]);

    await page.evaluate(() => navigator.clipboard.writeText("from the clipboard"));
    await page.getByRole("button", { name: "Paste" }).click();
    await expect(page.locator("#pasted")).toHaveText("from the clipboard");

    // a second read, of another text: the output follows the element
    await page.evaluate(() => navigator.clipboard.writeText("and again"));
    await page.getByRole("button", { name: "Paste" }).click();
    await expect(page.locator("#pasted")).toHaveText("and again");

    // the element's own content was never written (`text:` was not read as textContent)
    expect(await page.evaluate(() => document.querySelector("wcs-clipboard")!.textContent)).toBe("");
    expect(errors).toEqual([]);
  });
});
