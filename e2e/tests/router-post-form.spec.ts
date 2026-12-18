import { test, expect, type Page } from "@playwright/test";
import { collectErrors } from "./helpers";

// #829: Navigation API のあるブラウザで、<wcs-router> の basename の内側を action に持つ <form method="post"> を
// router が受けて（intercept して）いた。要求はサーバーへ送られず、項目は捨てられ、URL だけが action に変わって
// fallback のルートが描かれた。Navigation API の無い経路ではサーバーへ届いたので、ブラウザで挙動が分かれた。
// POST のフォーム送信はページを離れるナビゲーション: サーバーへ送り、leaveConfirm があれば先に聞く。
// GET のフォームは URL のナビゲーションなので、basename の内側なら今までどおり SPA の遷移。
//
// サーバーの代わりに page.route() が POST を受け、届いたものを記録して小さな文書を返す（router が受けたら、
// 要求そのものが出ないので、ここには何も来ない）。

const FIXTURE = "/e2e/fixtures/router-post-form.html";

interface Received {
  method: string;
  path: string;
  body: string | null;
}

/** `…/save` への要求を受け、届いたものを記録して「サーバーの文書」を返す。 */
async function serveSave(page: Page): Promise<Received[]> {
  const received: Received[] = [];
  await page.route("**/save", async (route) => {
    const request = route.request();
    received.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postData() });
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: '<!DOCTYPE html><html lang="en"><title>saved</title><p id="server">saved by the server</p></html>',
    });
  });
  return received;
}

/** フィクスチャを開き、読み直しで消える印を付ける。 */
async function open(page: Page): Promise<void> {
  await page.goto(FIXTURE);
  await expect(page.locator("#view")).toHaveText("home");
  await page.evaluate(() => {
    (window as unknown as Record<string, string>).__doc = "same-document";
  });
}

const sameDocument = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as unknown as Record<string, string>).__doc === "same-document");

const where = (page: Page): string => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};

test.describe("router-post-form — POST のフォーム送信はサーバーへ送る", () => {
  test("basename の内側への POST: 要求がサーバーへ届き、サーバーの文書に変わる（router は受けない）", async ({ page }) => {
    const errors = collectErrors(page);
    const received = await serveSave(page);
    await open(page);

    await page.getByRole("button", { name: "post inside" }).click();
    await expect(page.locator("#server")).toHaveText("saved by the server");
    expect(received).toEqual([{ method: "POST", path: "/e2e/fixtures/save", body: "title=hello" }]);
    expect(where(page)).toBe("/e2e/fixtures/save");
    // (the router's fallback route was drawn here up to 4.x, in the same document)
    await expect(page.locator("#view")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("basename の外への POST も届く（対照: 今までどおり）", async ({ page }) => {
    const received = await serveSave(page);
    await open(page);
    await page.getByRole("button", { name: "post outside" }).click();
    await expect(page.locator("#server")).toHaveText("saved by the server");
    expect(received).toEqual([{ method: "POST", path: "/e2e/outside/save", body: "title=hello" }]);
  });

  test("basename の内側への GET のフォームは、今までどおり同じ文書の中の SPA の遷移", async ({ page }) => {
    const errors = collectErrors(page);
    const received = await serveSave(page);
    await open(page);
    await page.getByRole("button", { name: "get inside" }).click();
    await expect(page.locator("#view")).toHaveText("search");
    expect(where(page)).toBe("/e2e/fixtures/search?q=a");
    expect(await sameDocument(page)).toBe(true);
    expect(received).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("Navigation API の無い経路でも、POST は同じくサーバーへ届く（ブラウザで挙動が分かれない）", async ({ page }) => {
    // the fallback path, forced as router-a11y.spec.ts does: by shadowing window.navigation
    await page.addInitScript(() => {
      Object.defineProperty(window, "navigation", { value: undefined, configurable: true });
    });
    const received = await serveSave(page);
    await open(page);
    await page.getByRole("button", { name: "post inside" }).click();
    await expect(page.locator("#server")).toHaveText("saved by the server");
    expect(received).toEqual([{ method: "POST", path: "/e2e/fixtures/save", body: "title=hello" }]);
  });

  /** 未保存の変更があるページの形: leaveConfirm を付け、出たダイアログを記録して `accept` のとおりに答える。 */
  async function withLeaveConfirm(page: Page, accept: boolean): Promise<{ seen: [string, string][]; answered: number }> {
    await page.evaluate(() => {
      (document.querySelector("wcs-router") as unknown as { leaveConfirm: string }).leaveConfirm = "Discard your changes?";
    });
    const dialogs = { seen: [] as [string, string][], answered: 0 };
    page.on("dialog", async (dialog) => {
      dialogs.seen.push([dialog.type(), dialog.message()]);
      await (accept ? dialog.accept() : dialog.dismiss());
      dialogs.answered++;
    });
    return dialogs;
  }

  test("leaveConfirm を断ると、送信は送られず、同じ文書の同じルートに留まる", async ({ page }) => {
    const received = await serveSave(page);
    await open(page);
    const dialogs = await withLeaveConfirm(page, false);

    // (noWaitAfter: the submission requests a navigation, which the page then cancels — click() would wait for it.
    // Playwright goes on waiting for that navigation before its locator assertions and actions, so what follows
    // reads the page with evaluate)
    await page.getByRole("button", { name: "post inside" }).click({ noWaitAfter: true });
    await expect.poll(() => dialogs.answered).toBe(1);
    await expect.poll(() => page.evaluate(() => document.querySelector("#view")?.textContent)).toBe("home");
    expect(dialogs.seen).toEqual([["confirm", "Discard your changes?"]]);
    expect(received).toEqual([]);
    expect(await sameDocument(page)).toBe(true);
    expect(where(page)).toBe("/e2e/fixtures/router-post-form.html");

    // a declined question is not remembered: the next submission asks again
    await page.evaluate(() => document.querySelector("form")!.requestSubmit());
    await expect.poll(() => dialogs.answered).toBe(2);
    expect(received).toEqual([]);
    expect(await sameDocument(page)).toBe(true);
  });

  test("leaveConfirm を受け入れると送られ、ブラウザ自身の確認（beforeunload）は重ねて出ない", async ({ page }) => {
    const received = await serveSave(page);
    await open(page);
    const dialogs = await withLeaveConfirm(page, true);

    await page.getByRole("button", { name: "post inside" }).click();
    await expect(page.locator("#server")).toHaveText("saved by the server");
    expect(received).toEqual([{ method: "POST", path: "/e2e/fixtures/save", body: "title=hello" }]);
    // (a second question would arrive here as a dialog of type "beforeunload")
    expect(dialogs.seen).toEqual([["confirm", "Discard your changes?"]]);
  });
});
