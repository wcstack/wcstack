import { request as httpRequest } from "node:http";
import { expect, test } from "@playwright/test";

const url = process.env.APP_URL!;
let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
});

test("行は最初の HTML にあり、ブラウザーはその要素を引き取って動かす", async ({ page }) => {
  await page.route("**/vendor/*", async (route) => { await new Promise((r) => setTimeout(r, 500)); await route.continue(); });
  await page.goto(url, { waitUntil: "commit" });
  await expect(page.locator("li")).toHaveCount(2);
  await page.evaluate(() => { (window as any).first = document.querySelector("li"); });
  expect(await page.evaluate(() => !customElements.get("wcs-state"))).toBe(true);
  await page.waitForFunction(() => customElements.get("wcs-state"));
  await expect(page.locator("li").nth(1).locator("span")).toHaveText("</script><b>{{ not markup }}</b>");
  await page.locator("li").nth(1).locator("button").click();
  await expect(page.locator("li").nth(1)).toHaveClass("done");
  expect(await page.evaluate(() => (window as any).first === document.querySelector("li"))).toBe(true);
  await page.getByLabel("Only open tasks").check();
  await expect(page.locator("li:visible")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("li.done")).toHaveCount(2);
  await page.locator("li").nth(1).locator("button").click();
  await expect(page.locator("li.done")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("JavaScript が無くても読めて、追加できる", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(url);
  const before = await page.locator("li").count();
  await page.getByLabel("New task").fill("From a plain form");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.locator("li")).toHaveCount(before + 1);
  await context.close();
});

test("利用者が書いた {{ }} は束縛にならない", async ({ page, request }) => {
  const res = await request.post(url + "/tasks", { form: { text: "{{ left }}" + "x".repeat(200) }, headers: { origin: url } });
  expect(res.status()).toBe(422);
  expect(await res.text()).toContain("at most: {{ left }}xxx");
  await page.goto(url);
  await page.evaluate(() => { const i = document.querySelector<HTMLInputElement>("input[name=text]")!; i.removeAttribute("maxlength"); i.value = "{{ left }}" + "x".repeat(200); });
  await page.getByRole("button", { name: "Add" }).click();
  await page.waitForFunction(() => customElements.get("wcs-state"));
  await expect(page.getByRole("alert")).toContainText("{{ left }}xxx");
});

test("変わっていなければ 304、よそからのフォームは 403、スクリプトの要らないページは読み込まない", async ({ request }) => {
  const first = await request.get(url);
  const tag = first.headers().etag;
  test.info().annotations.push({ type: "encoding", description: `${first.headers()["content-encoding"]} ${tag}` });
  expect((await request.get(url, { headers: { "if-none-match": tag! } })).status()).toBe(304);
  expect((await request.post(url + "/tasks", { form: { text: "x" }, headers: { origin: "https://evil.example" } })).status()).toBe(403);
  expect(await (await request.get(url + "/about")).text()).not.toContain("<script");
  const js = await request.get(url + "/vendor/wcstack-5.3.0.js");
  expect(js.headers()["cache-control"]).toContain("immutable");
  expect((await request.get(url + "/state/tasks.js")).ok()).toBe(true);
});

test("Host ヘッダーを変えても、描いた HTML は同じ", async () => {
  const get = (host: string) => new Promise<string>((ok, no) => {
    const u = new URL(url);
    httpRequest({ hostname: "127.0.0.1", port: u.port, path: "/", headers: { host } }, (r) => { let b = ""; r.on("data", (d) => (b += d)); r.on("end", () => ok(b)); }).on("error", no).end();
  });
  expect(await get("evil.example")).toBe(await get(new URL(url).host));
});
