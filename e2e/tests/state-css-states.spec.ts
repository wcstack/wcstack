import { test, expect, type Page } from "@playwright/test";

// <wcs-state> の :state(loading) / :state(error)（#1004）。スピナーは CSS だけで出す:
// ルートが読み込まれるまで、ページにはそれを出す束縛が無い。

const FIXTURE = "/e2e/fixtures/state-css-states.html";

/** `file` の応答を、返した関数を呼ぶまで止める */
async function hold(page: Page, file: string, status = 200): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route(`**/${file}`, async (route) => {
    await held;
    await (status === 200 ? route.continue() : route.fulfill({ status, body: "" }));
  });
  return release;
}

for (const file of ["state-css-states.root.json", "state-css-states.recipes.json"]) {
  test(`${file} が届くまでスピナーが出て、届くと消える`, async ({ page }) => {
    const release = await hold(page, file);
    await page.goto(FIXTURE);
    await expect(page.locator(".spinner")).toBeVisible();
    await expect(page.locator(".failed")).toBeHidden();
    release();
    await expect(page.locator("li")).toHaveText(["Pasta"]);
    await expect(page.locator(".spinner")).toBeHidden();
    await expect(page.locator(".failed")).toBeHidden();
  });

  test(`${file} が 500 なら、スピナーが消えて失敗の表示が出る`, async ({ page }) => {
    const release = await hold(page, file, 500);
    await page.goto(FIXTURE);
    await expect(page.locator(".spinner")).toBeVisible();
    release();
    await expect(page.locator(".failed")).toBeVisible();
    await expect(page.locator(".spinner")).toBeHidden();
  });
}
