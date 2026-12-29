import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { collectErrors } from "./helpers";

// 2 つのタブが、互いの保存に違う内容で応え続けて止まらない形（issue #963、e2e/fixtures/storage-save-loop.html）。
// 要素は 100 回で応えの保存をやめ、`errorInfo` と警告で知らせる。単体は packages/storage/__tests__/saveLoop.test.ts。
async function open(context: BrowserContext, shape: string): Promise<{ page: Page; errors: string[]; warned: string[] }> {
  const page = await context.newPage();
  const errors = collectErrors(page);
  const warned: string[] = [];
  page.on("console", (m) => { if (m.text().includes("[wcs/storage-save-loop]")) warned.push(m.text()); });
  await page.goto(`/e2e/fixtures/storage-save-loop.html#${shape}`);
  await expect(page.locator("output")).not.toBeEmpty();
  return { page, errors, warned };
}
const saves = (page: Page): Promise<number> => page.evaluate(() => (window as any).saves);
type Tab = Awaited<ReturnType<typeof open>>;
/** 1 秒のあいだ、どちらのタブも保存しなくなるまで待つ。 */
async function quiet(...tabs: Tab[]): Promise<number[]> {
  let last: number[] = [];
  await expect(async () => {
    last = await Promise.all(tabs.map(({ page }) => saves(page)));
    await tabs[0]!.page.waitForTimeout(1_000);
    expect(await Promise.all(tabs.map(({ page }) => saves(page)))).toEqual(last);
  }).toPass({ timeout: 10_000, intervals: [0] });
  return last;
}
/** 2 つのタブを開いて片方に打ち、応え合いが止まるまで待つ。 */
async function stopped(context: BrowserContext, a: string, b: string): Promise<[Tab, Tab]> {
  const tabs: [Tab, Tab] = [await open(context, a), await open(context, b)];
  await tabs[0].page.locator("input").fill("Grace");
  await expect.poll(() => tabs[0].warned.length + tabs[1].warned.length, { timeout: 15_000 }).toBeGreaterThan(0);
  await quiet(...tabs);
  expect(await Promise.all(tabs.map(({ page }) => page.locator("output").textContent()))).toContain("save-loop");
  return tabs;
}

test("保存する値に乱数が入る（同じ版の 2 つのタブ）: 応え合いが止まり、その後に打った文字は保存されて、もう一方に届く", async ({ context }) => {
  const [first, second] = await stopped(context, "random", "random");
  for (const [from, to, text] of [[first, second, "Linus"], [second, first, "Margaret"]] as const) {
    await from.page.locator("input").fill(text);
    await expect(to.page.locator("input")).toHaveValue(text);
    await quiet(first, second);
    await expect(from.page.locator("input")).toHaveValue(text);
    expect(await from.page.evaluate(() => localStorage.getItem("k"))).toContain(text);
  }
  expect([...first.errors, ...second.errors]).toEqual([]);
});

test("配備の前と後の版が同じキーを使う: 応え合いが止まり、その後の 1 回の変更は、1 往復までで終わる", async ({ context }) => {
  const [old, now] = await stopped(context, "old", "new");
  for (const [from, text] of [[old, "Linus"], [now, "Margaret"]] as const) {
    const before = await quiet(old, now);
    await from.page.locator("input").fill(text);
    await expect.poll(() => saves(from.page)).toBeGreaterThan(before[from === old ? 0 : 1]!);
    const after = await quiet(old, now);
    expect(Math.max(after[0]! - before[0]!, after[1]! - before[1]!)).toBeLessThanOrEqual(2);
  }
  expect([...old.errors, ...now.errors]).toEqual([]);
});

test("両方のタブがタイマーで保存し続けるページは、止めない", async ({ context }) => {
  const tabs = [await open(context, "ticks"), await open(context, "ticks")];
  const ticks = await Promise.all(tabs.map(({ page }, i) => page.evaluate((i) => new Promise<number>((done) => {
    const el = document.querySelector("wcs-storage") as any;
    let n = 0;
    const timer = setInterval(() => { el.value = { tab: i, n: n++ }; if (n === 200) { clearInterval(timer); done(n); } }, 10);
  }), i)));
  expect(ticks).toEqual([200, 200]);
  for (const { page, warned, errors } of tabs) {
    expect(await saves(page)).toBe(200);
    expect([warned, errors, await page.locator("output").textContent()]).toEqual([[], [], "none"]);
  }
});
