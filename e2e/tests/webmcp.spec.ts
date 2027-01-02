import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

// docs/webmcp.md のページを、書いてあるとおりに動かす。WebMCP はブラウザーの試験段階の機能で、旗を立てた Chromium だけにある。
// 手引きが「こうなる」と言うことも確かめる: ブラウザーが変わって当てはまらなくなれば、手引きを直す。
test.use({ channel: "chromium", launchOptions: { args: ["--enable-features=WebMCP", "--enable-blink-features=WebMCP"] } });

type Tool = { name: string; inputSchema: string };
type Context = { getTools(): Promise<Tool[]>; executeTool(tool: Tool, input: object): Promise<string> };

const pageOf = (file: string): string => /```html\n([^]*?)```/.exec(readFileSync(new URL(`../../docs/${file}`, import.meta.url), "utf8"))![1]!;

async function open(page: Page, html: string): Promise<void> {
  const cdn = "https://esm.run/@wcstack/state/auto";
  expect(html).toContain(cdn);
  await page.route("**/webmcp-guide", (route) => route.fulfill({ contentType: "text/html", body: html.replace(cdn, "/packages/state/dist/auto.min.js") }));
  await page.goto("/webmcp-guide");
  await expect(page.locator("wcs-state")).toHaveCount(1);
  await expect.poll(() => tools(page)).toHaveProperty("add_item");
  await expect(page.locator("[name=count]")).toHaveValue("1");
}
const tools = (page: Page): Promise<Record<string, any>> =>
  page.evaluate(async () => Object.fromEntries((await (document as unknown as { modelContext: Context }).modelContext.getTools()).map((t) => [t.name, typeof t.inputSchema === "string" ? JSON.parse(t.inputSchema) : t.inputSchema])));
const call = (page: Page, name: string, input: object = {}): Promise<any> =>
  page.evaluate(async ([name, input]) => {
    const { modelContext } = document as unknown as { modelContext: Context };
    try {
      return JSON.parse(await modelContext.executeTool((await modelContext.getTools()).find((t) => t.name === name)!, input as object));
    } catch (e) {
      return `failed: ${(e as Error).message}`;
    }
  }, [name, input] as const);

for (const [file, wrong, remove] of [["webmcp.md", "Write what to buy.", "Remove"], ["webmcp.ja.md", "買うものを書いてください", "消す"]] as const) {
  test(`docs/${file} のページ: 足し、断られ、読み、人が押してから消す`, async ({ page }) => {
    await open(page, pageOf(file));
    expect(Object.keys(await tools(page)).sort()).toEqual(["add_item", "list_items"]);
    expect((await tools(page)).add_item).toMatchObject({ required: ["title"], properties: { title: { type: "string" }, count: { type: "number", minimum: 1 } } });
    expect(await call(page, "add_item", { title: "A", count: 6 })).toEqual({ added: "A", count: 6, items: 1 });
    // 言わなかった欄に、前の値は残っていない。断られた後も同じ
    expect(await call(page, "add_item", { title: "B" })).toEqual({ added: "B", count: 1, items: 2 });
    expect(await call(page, "add_item", { count: 3 })).toEqual({ error: wrong });
    expect(await call(page, "add_item", { title: "C", count: 0 })).toHaveProperty("error");
    expect(await call(page, "add_item", { title: "D" })).toEqual({ added: "D", count: 1, items: 3 });
    await expect(page.locator("li")).toHaveText(["A × 6", "B × 1", "D × 1"]);
    await expect(page.locator("[role=alert]")).toHaveText("");

    const items = await call(page, "list_items");
    await expect.poll(async () => (await tools(page)).remove_item.properties.item.enum).toEqual(["", ...items.map((i: { id: string }) => i.id)]);
    let answered = false;
    const removal = call(page, "remove_item", { item: items[1].id }).finally(() => { answered = true; });
    await expect(page.locator("[name=item]")).toHaveValue(items[1].id);
    expect(answered).toBe(false);
    await page.getByRole("button", { name: remove }).click();
    expect(await removal).toEqual({ removed: "B" });
    await expect(page.locator("li")).toHaveText(["A × 6", "D × 1"]);

    // 人が使うとき
    await page.locator("form").first().getByRole("button").click();
    await expect(page.locator("[role=alert]")).toHaveText(wrong);
    await page.locator("[name=title]").fill("E");
    await page.keyboard.press("Enter");
    await expect(page.locator("li")).toHaveCount(3);
    await expect(page.locator("[role=alert]")).toHaveText("");
  });
}

test("手引きの言う落とし穴: 答えない、await の後で答える、ブラウザーの検査が断る", async ({ page }) => {
  const html = pageOf("webmcp.md");
  const change = (from: string, to: string): string => {
    expect(html.split(from)).toHaveLength(2);
    return html.replace(from, to);
  };
  await open(page, change("event.respondWith(Promise.resolve(answer))", "answer"));
  expect(await call(page, "add_item", { title: "A" })).toContain("failed");
  await expect(page.locator("li")).toHaveText(["A × 1"]);

  await open(page, change("if (event.agentInvoked) event.respondWith(Promise.resolve(answer));", "if (event.agentInvoked) setTimeout(() => event.respondWith(Promise.resolve(answer)));"));
  expect(await call(page, "add_item", { title: "A" })).toContain("failed");

  await open(page, change(" novalidate", ""));
  expect(await call(page, "add_item", { title: "A", count: 0 })).toContain("failed");
  expect(await call(page, "add_item", { title: "B" })).toContain("failed");
  await expect(page.locator("li")).toHaveCount(0);
});
