import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";
import { collectErrors } from "./helpers";

// `$subsets` と `$indexOf`（list-keys の後付け）を、ビルドした dist で: 絞り込んだ一覧の行と、写しの行から、元の一覧の行を
// 直し、消す。サーバーが描いたページを引き取った後も同じに動くこと（行の対応は HTML には無く、ブラウザで作り直す）。

const FIXTURE = "/e2e/fixtures/state-subsets.html";
const packages = new URL("../../packages/", import.meta.url);

/** fixture の中身を、サーバーの描画（packages/state/dist/string.js）で描いたページ。 */
async function drawnPage(): Promise<string> {
  const { parseFragment } = createRequire(new URL("server-lite/package.json", packages))("parse5");
  const { compilePage, drawPage } = await import(fileURLToPath(new URL("state/dist/string.js", packages)));
  const html = readFileSync(new URL("../fixtures/state-subsets.html", import.meta.url), "utf8");
  const [head, rest] = html.split("<body>");
  const body = rest.split("</body>")[0].replace("<wcs-state>", "<wcs-state enable-ssr>");
  const script = /<script type="module">([\s\S]*?)<\/script>/.exec(body)![1];
  const state = (await import(`data:text/javascript,${encodeURIComponent(script)}`)).default;
  const root = parseFragment(body, { sourceCodeLocationInfo: true });
  const drawn = await drawPage(compilePage(root, (context: unknown, inner: string) => parseFragment(context, inner, {}), []), state, { volumes: [] });
  return `${head}<body>${drawn}</body></html>`;
}

async function edits(page: Page): Promise<void> {
  const of = (id: string) => page.locator(`#${id} li b`);
  await expect(of("items")).toHaveText(["apple=10", "banana=20", "cherry=30"]);
  await expect(of("filtered")).toHaveText(["banana=20", "cherry=30"]);
  await expect(of("copies")).toHaveText(["2", "1", "0"]);

  await page.locator("#copies input").nth(1).fill("7");
  await expect(of("items")).toHaveText(["apple=10", "banana=70", "cherry=30"]);
  await expect(of("filtered")).toHaveText(["banana=70", "cherry=30"]);

  await page.locator("#filtered button").first().click();
  await expect(of("items")).toHaveText(["apple=10", "cherry=30"]);
  await expect(of("filtered")).toHaveText(["cherry=30"]);
  await expect(of("copies")).toHaveText(["1", "0"]);

  await page.locator("#copies button").first().click();
  await expect(of("items")).toHaveText(["apple=10"]);
  await expect(of("filtered")).toHaveCount(0);
  await page.locator("#items button").first().click();
  await expect(of("items")).toHaveCount(0);
}

test("部分集合の行と写しの行から、元の一覧の行を直し、消す", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(FIXTURE);
  await edits(page);
  expect(errors).toEqual([]);
});

test("サーバーが描いたページを引き取っても、同じに動く", async ({ page }) => {
  const errors = collectErrors(page);
  const html = await drawnPage();
  expect(html).toContain("<li><b>banana");
  // 引き取る前に、サーバーの行に印を付ける
  await page.route("**/state-subsets-drawn.html", (route) =>
    route.fulfill({ contentType: "text/html", body: html.replace("</body>", `<script>for (const li of document.querySelectorAll("li")) li.served = true;</script></body>`) }));
  await page.goto("/e2e/fixtures/state-subsets-drawn.html");
  await page.waitForFunction(() => (document.querySelector("wcs-state") as any)?.connectedCallbackPromise);
  await page.evaluate(() => (document.querySelector("wcs-state") as any).connectedCallbackPromise);
  expect(await page.locator("li").evaluateAll((all) => all.map((li) => (li as any).served))).toEqual(Array(8).fill(true));
  await edits(page);
  expect(errors).toEqual([]);
});
