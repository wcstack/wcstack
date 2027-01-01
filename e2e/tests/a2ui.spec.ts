import { test, expect, type Page } from "@playwright/test";

// <wcs-a2ui> over a real <wcs-state> in a real browser (docs/a2ui-design.md §7): what an agent writes is drawn as it
// comes, what the user is doing is left alone, and nothing of it runs.

const BASIC = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
const surface = (components: object[], more: object = {}) => ({ version: "1.0", createSurface: { surfaceId: "main", catalogId: BASIC, components, ...more } });
const update = (...components: object[]) => ({ version: "1.0", updateComponents: { surfaceId: "main", components } });
const data = (path: string, value: unknown) => ({ version: "1.0", updateDataModel: { surfaceId: "main", path, value } });
const answer = (...messages: object[]) => `Here it is.\n<a2ui-json>\n${JSON.stringify(messages)}\n</a2ui-json>\nAnything else?`;
const FORM = [
  { id: "root", component: "Column", children: ["title", "name", "send"] },
  { id: "title", component: "Text", text: { "@call": "formatString", args: { value: "# Table for ${/form/name}" } } },
  { id: "name", component: "TextField", label: "Name", value: { "@path": "/form/name" }, "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/form/name" } } }, message: "Who is it for?" }] },
  { id: "send", component: "Button", child: "sendText", action: { event: { name: "book", context: { name: { "@path": "/form/name" } } } } },
  { id: "sendText", component: "Text", text: "Book" },
];

let problems: string[];
test.beforeEach(async ({ page }) => {
  problems = [];
  page.on("console", (m) => { if (/error|warning/.test(m.type())) problems.push(m.text()); });
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto("/e2e/fixtures/a2ui.html");
  await page.evaluate(async () => { await customElements.whenDefined("wcs-a2ui"); await customElements.whenDefined("wcs-state"); await (document.querySelector("wcs-state") as any).connectedCallbackPromise; });
});
test.afterEach(() => { expect(problems).toEqual([]); });

const write = (page: Page, path: string, value: unknown) =>
  page.evaluate(([path, value]) => (document.querySelector("wcs-state") as any).createState("writable", (s: any) => { s[path as string] = value; }), [path, value] as const);
const read = (page: Page, path: string) =>
  page.evaluate((path) => { let v: any; (document.querySelector("wcs-state") as any).createState("readonly", (s: any) => { v = JSON.parse(JSON.stringify(s[path])); }); return v; }, path);
const apply = (page: Page, ...messages: object[]) =>
  page.evaluate(async (m) => { const ui = document.querySelector("#ui") as any; const ok = ui.apply(m); await ui.drawn; return ok; }, messages);

test("an answer is drawn as it comes, and its text is the page's", async ({ page }) => {
  const full = answer(surface([FORM[0], FORM[1]], { dataModel: { form: { name: "Aki" } } }), update(FORM[2]), update(FORM[3], FORM[4]));
  const ui = page.locator("#ui");
  await write(page, "answer", full.slice(0, full.indexOf('"updateComponents"')));
  await expect(ui.locator("h1")).toHaveText("Table for Aki");
  await expect(ui.locator("input")).toHaveCount(0);
  await write(page, "answer", full);
  await expect(ui.locator("input")).toHaveValue("Aki");
  await expect(ui.getByRole("button")).toHaveText("Book");
  await expect(page.locator("#said")).toHaveText("Here it is.\n\nAnything else?");
  expect(await read(page, "problem")).toBeNull();
});

test("what the user enters goes back with the action, and a check holds the field", async ({ page }) => {
  await write(page, "answer", answer(surface(FORM)));
  const ui = page.locator("#ui"), field = ui.getByLabel("Name");
  await expect(ui.getByText("Who is it for?")).toBeVisible();
  await field.fill("Ren");
  await expect(ui.locator("h1")).toHaveText("Table for Ren");
  await expect(ui.getByText("Who is it for?")).toBeHidden();
  await ui.getByRole("button").click();
  const [action] = await read(page, "asked");
  expect(action).toMatchObject({ surfaceId: "main", name: "book", sourceComponentId: "send", context: { name: "Ren" } });
});

test("a neighbour that comes while a field is typed in leaves it alone", async ({ page }) => {
  await apply(page, surface(FORM, { dataModel: { form: { name: "" } } }));
  const field = page.locator("#ui").getByLabel("Name");
  await field.pressSequentially("Re");
  const same = await field.elementHandle();
  await apply(page, update({ ...FORM[0], children: ["note", "name", "title", "send"] }, { id: "note", component: "Text", text: "New" }), data("/other", 1));
  await page.keyboard.type("n");
  await expect(field).toHaveValue("Ren");
  expect(await field.evaluate((el, before) => el === before, same)).toBe(true);
  await expect(page.locator("#ui .column > *")).toHaveText(["New", /Name/, "Table for Ren", "Book"]);
});

test("a list follows its data: a row at the end, a value in a row, a row drawn another way", async ({ page }) => {
  await apply(page, surface([
    { id: "root", component: "List", children: { componentId: "row", path: "/items" } },
    { id: "row", component: "Text", text: { "@call": "formatString", args: { value: "${@index(offset: 1)}: ${name}" } } },
  ], { dataModel: { items: [{ name: "tea" }, { name: "rice" }] } }));
  const rows = page.locator("#ui .list [part=Text]");
  await expect(rows).toHaveText(["1: tea", "2: rice"]);
  await apply(page, data("/items/2", { name: "miso" }), data("/items/0/name", "coffee"));
  await expect(rows).toHaveText(["1: coffee", "2: rice", "3: miso"]);
  await apply(page, update({ id: "row", component: "Text", text: { "@path": "name" } }));
  await expect(rows).toHaveText(["coffee", "rice", "miso"]);
  await apply(page, data("/items", null));
  await expect(rows).toHaveCount(0);
});

test("the surface works on after the element moved", async ({ page }) => {
  await apply(page, surface(FORM, { dataModel: { form: { name: "Aki" } } }));
  await page.evaluate(() => document.querySelector("#other")!.append(document.querySelector("#ui")!));
  await page.locator("#ui").getByLabel("Name").fill("Ren");
  await expect(page.locator("#ui h1")).toHaveText("Table for Ren");
  await apply(page, data("/form/name", "Mio"));
  await expect(page.locator("#ui h1")).toHaveText("Table for Mio");
});

test("a choice in one row leaves the other rows' alone", async ({ page }) => {
  await apply(page, surface([
    { id: "root", component: "List", children: { componentId: "size", path: "/rows" } },
    { id: "size", component: "ChoicePicker", options: [{ label: "S", value: "s" }, { label: "L", value: "l" }], value: { "@path": "size" } },
  ], { dataModel: { rows: [{ size: ["s"] }, { size: ["s"] }] }, sendDataModel: true }));
  const small = page.locator("#ui").getByLabel("S"), large = page.locator("#ui").getByLabel("L");
  await expect(small.nth(0)).toBeChecked();
  await expect(small.nth(1)).toBeChecked();
  await large.nth(1).check();
  await expect(small.nth(0)).toBeChecked();
  await expect(small.nth(1)).not.toBeChecked();
  expect(await page.evaluate(() => (document.querySelector("#ui") as any).dataModel.surfaces.main)).toEqual({ rows: [{ size: ["s"] }, { size: ["l"] }] });
});

test("tabs, a dialog, choices and a date", async ({ page }) => {
  await apply(page, surface([
    { id: "root", component: "Tabs", tabs: [{ title: "One", child: "one" }, { title: "Two", child: "two" }] },
    { id: "one", component: "Modal", trigger: "open", content: "inside" },
    { id: "open", component: "Text", text: "Open" }, { id: "inside", component: "Text", text: "Inside" },
    { id: "two", component: "Column", children: ["size", "extras", "day", "level", "sum"] },
    { id: "size", component: "ChoicePicker", label: "Size", variant: "mutuallyExclusive", options: [{ label: "S", value: "s" }, { label: "L", value: "l" }], value: { "@path": "/size" } },
    { id: "extras", component: "ChoicePicker", variant: "multipleSelection", options: [{ label: "Egg", value: "egg" }, { label: "Nori", value: "nori" }], value: { "@path": "/extras" } },
    { id: "day", component: "DateTimeInput", label: "Day", enableDate: true, value: { "@path": "/day" } },
    { id: "level", component: "Slider", label: "Level", min: 0, max: 10, steps: 10, value: { "@path": "/level" } },
    { id: "sum", component: "Text", text: { "@call": "formatString", args: { value: "${/size} ${/extras} ${formatDate(value:${/day}, format:'d MMM yyyy')} ${/level}" } } },
  ], { dataModel: { size: ["s"], extras: [], day: "2027-01-02", level: 3 } }));
  const ui = page.locator("#ui");
  await ui.getByText("Open").click();
  await expect(ui.getByText("Inside")).toBeVisible();
  await ui.getByRole("button", { name: "Close" }).click();
  await ui.getByRole("tab", { name: "Two" }).click();
  await expect(ui.getByText("Open")).toBeHidden();
  await ui.getByLabel("L", { exact: true }).check();
  await ui.getByLabel("Nori").check();
  await ui.getByLabel("Day").fill("2027-02-03");
  await ui.getByLabel("Level").fill("7");
  await expect(ui.locator(".text").last()).toHaveText('["l"] ["nori"] 3 Feb 2027 7');
});

test("the app's own element is drawn from its catalog, and its event is an action", async ({ page }) => {
  expect(await page.evaluate(() => (window as any).made.omitted)).toEqual(["star-rating.handle"]);
  await apply(page, { version: "1.0", createSurface: { surfaceId: "main", catalogId: "https://shop.example/parts", dataModel: { stars: 2 },
    components: [{ id: "root", component: "StarRating", value: { "@path": "/stars" }, max: 4, onRated: { event: { name: "rated", context: { stars: { "@path": "/stars" } } } } }] } });
  const stars = page.locator("#ui star-rating");
  await expect(stars).toHaveText("★★☆☆");
  await stars.getByRole("button").nth(2).click();
  expect((await read(page, "asked"))[0]).toMatchObject({ name: "rated", context: { stars: 3 } });
  await apply(page, data("/stars", 1));
  await expect(stars).toHaveText("★☆☆☆");
});

test("one answer for each row of a conversation", async ({ page }) => {
  const said = (text: string) => answer(surface([{ id: "root", component: "Text", text }]));
  await write(page, "history", [{ content: said("first") }]);
  await expect(page.locator("#chat .text")).toHaveText(["first"]);
  await write(page, "history", [{ content: said("first") }, { content: "no screen" }, { content: said("second") }]);
  await expect(page.locator("#chat .text")).toHaveText(["first", "second"]);
});

test("nothing an agent writes runs, and no host is asked for it", async ({ page }) => {
  const X = '"><img src=x onerror=window.hacked=1><script>window.hacked=1</script>{{ hacked }}';
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await apply(page, surface([
    { id: "root", component: "Column", children: ["a", "b", "c", "d", "e", "f"] },
    { id: "a", component: "Text", text: X }, { id: "b", component: "Text", text: { "@path": "/x" } },
    { id: "c", component: "Text", variant: "caption", text: { "@path": "/x" } },
    { id: "d", component: "Image", url: "javascript:window.hacked=1", description: X },
    { id: "e", component: "TextField", label: X, placeholder: X, value: { "@path": "/x" } },
    { id: "f", component: "Text", text: "[link](javascript:window.hacked=1) `<b>` **bold**" },
  ], { dataModel: { x: X } }));
  await expect(page.locator("#ui strong")).toHaveText("bold");
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as any).hacked)).toBeUndefined();
  expect(await page.locator("#ui img").count()).toBe(1);
  expect(await page.locator("#ui img, #ui a, #ui script").evaluateAll((l) => l.map((e) => e.getAttribute("src") ?? e.getAttribute("href")))).toEqual([null]);
  expect(asked).toEqual([]);
  expect(await apply(page, data("/__proto__/polluted", 1))).toBe(false);
  expect(await page.evaluate(() => ({} as any).polluted)).toBeUndefined();
  expect((await read(page, "problem")).error).toMatchObject({ code: "VALIDATION_FAILED", surfaceId: "main", path: "/path" });
});

test("a screen of 1,000 rows, and components one by one, stay quick", async ({ page }) => {
  const ms = await page.evaluate(async (BASIC) => {
    const ui = document.querySelector("#ui") as any, t0 = performance.now();
    ui.apply({ version: "1.0", createSurface: { surfaceId: "main", catalogId: BASIC, dataModel: { rows: Array.from({ length: 1000 }, (_, i) => ({ n: i })) }, components: [{ id: "root", component: "List", children: { componentId: "row", path: "/rows" } }, { id: "row", component: "Text", text: { "@path": "n" } }] } });
    await ui.drawn;
    const t1 = performance.now(), ids: string[] = [];
    ui.apply({ version: "1.0", createSurface: { surfaceId: "two", catalogId: BASIC, components: [{ id: "root", component: "Column", children: [] }] } });
    await ui.drawn;
    for (let i = 0; i < 200; i++) { ids.push(`c${i}`); ui.apply({ version: "1.0", updateComponents: { surfaceId: "two", components: [{ id: "root", component: "Column", children: [...ids] }, { id: `c${i}`, component: "Text", text: `n${i}` }] } }); }
    return [t1 - t0, performance.now() - t1];
  }, BASIC);
  console.log("1,000 rows, 200 components (ms):", ms.map(Math.round).join(", "));
  await expect(page.locator("#ui .list .text")).toHaveCount(1000);
  await expect(page.locator("#ui [data-surface=two]").locator(".text")).toHaveCount(200);
  expect(ms[0]).toBeLessThan(3000);
  expect(ms[1]).toBeLessThan(5000);
});
