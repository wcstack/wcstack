import { test, expect } from "@playwright/test";

// ファイルに置いたガード（<wcs-guard-handler src>、#1003）。ページの CSP は script-src 'self' だけ:
// インラインのガードなら、nonce か blob: の許可が要る（docs/csp.md §5）。

const FIXTURE = "/e2e/fixtures/router-guard-src.html";

test.describe("router — ファイルに置いたガード", () => {
  test("nonce も blob: も無い CSP で動き、ファイルの中の相対 import も解決する", async ({ page }) => {
    await page.goto(FIXTURE);
    await page.getByRole("link", { name: "one", exact: true }).click();
    await expect(page.locator(".view")).toHaveText("item");
    await expect(page).toHaveURL(/\/items\/1$/);

    await page.getByRole("link", { name: "nine", exact: true }).click();
    await expect(page.locator(".view")).toHaveText("denied");
    await expect(page).toHaveURL(/\/denied$/);
  });

  test("読み込めないファイルは、名前を挙げて報告し、ルートを閉じる", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(FIXTURE);
    await page.getByRole("link", { name: "missing", exact: true }).click();
    await expect(page.locator(".view")).toHaveText("denied");
    expect(errors.some((e) => e.includes('failed to import "./guards/none.js"'))).toBe(true);
  });
});
