import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BASIC_CATALOG_ID } from "../src/specs";
import { defineCatalog } from "../src/catalog";
import { bootstrapA2ui, getConfig, WcsA2ui } from "../src/exports";
import { call, column, create, data, enter, later, path, screen, text, update, type IScreen } from "./helpers";

let s: IScreen, warn: any, error: any;
beforeEach(() => { s = screen(); warn = vi.spyOn(console, "warn"); error = vi.spyOn(console, "error"); });
afterEach(() => { const said = [...warn.mock.calls, ...error.mock.calls]; vi.restoreAllMocks(); expect(said).toEqual([]); });
const texts = () => s.$$(".text").map((e) => e.textContent);
const model = (id = "s") => s.el.dataModel?.surfaces[id];

describe("メッセージ", () => {
  it("公式の見本 43 件を、間違いなしに描く", async () => {
    const dir = resolve(process.cwd(), "node_modules/@a2ui/web_core/src/v1_0/schemas/catalogs/basic/examples"), files = readdirSync(dir);
    expect(files).toHaveLength(43);
    for (const f of files) {
      s = screen();
      expect(await s.apply(...JSON.parse(readFileSync(`${dir}/${f}`, "utf8")).messages), f).toBe(true);
      expect(s.errors, f).toEqual([]);
      expect(s.el.querySelector("[data-surface]")!.shadowRoot!.querySelector(".surface")!.textContent!.length, f).toBeGreaterThan(10);
    }
  });
  it.each<[string, unknown, object]>([
    ["オブジェクトでない", "x", { code: "VALIDATION_FAILED" }],
    ["版が違う", { version: "v0.9", createSurface: {} }, { path: "/version" }],
    ["鍵がない", { version: "1.0" }, { message: expect.stringContaining("none") }],
    ["鍵が 2 つ", { version: "1.0", createSurface: {}, deleteSurface: {} }, { code: "VALIDATION_FAILED" }],
    ["対応していない種類", { version: "1.0", callRendererFunction: {} }, { code: "VALIDATION_FAILED" }],
    ["中身がない", { version: "1.0", createSurface: 1 }, { code: "VALIDATION_FAILED" }],
    ["surfaceId がない", { version: "1.0", createSurface: {} }, { path: "/surfaceId" }],
    ["知らないカタログ", { version: "1.0", createSurface: { surfaceId: "n", catalogId: "x" } }, { code: "CATALOG_NOT_FOUND", surfaceId: "n" }],
    ["データがオブジェクトでない", create([], { dataModel: [] }), { path: "/dataModel" }],
    ["ない surface", update(text("root", "x")), { code: "INTEGRITY_ERROR", surfaceId: "s" }],
    ["部品が並びでない", create({} as any), { path: "/components" }],
  ])("断る: %s", async (_n, m, e) => {
    expect(await s.apply(m)).toBe(false);
    expect(s.errors).toEqual([expect.objectContaining(e)]);
    expect(s.el.error).toEqual({ version: "1.0", error: s.errors[0] });
    expect(s.el.childElementCount).toBe(0);
  });
  it("間違ったメッセージは何も変えず、次は読む", async () => {
    await s.apply(create([text("root", "a")]));
    expect(await s.apply(update(text("root", "b"), text("x", 5)), create([text("root", "c")]))).toBe(false);
    expect(s.errors.map((e) => [e.code, e.path])).toEqual([["VALIDATION_FAILED", "/components/1/text"], ["INTEGRITY_ERROR", "/surfaceId"]]);
    expect(texts()).toEqual(["a"]);
    await s.apply(update(text("root", "d")));
    expect(texts()).toEqual(["d"]);
  });
  it("surface を消す。ないものを消しても間違いではなく、ID はまた使える", async () => {
    const gone = { version: "1.0", deleteSurface: { surfaceId: "s" } };
    expect(await s.apply(gone, create([text("root", "a")]), gone)).toBe(true);
    expect(s.el.childElementCount).toBe(0);
    await s.apply(create([text("root", "b")]));
    expect(texts()).toEqual(["b"]);
  });
  it("root が後から来る、state が始まる前に続きが来る", async () => {
    s.el.apply([create(undefined), update(text("a", path("/x"))), data("/x", 1), update(column("root", "a", "b")), data("/x", 2), update(text("b", "B"))]);
    await s.el.drawn; await later();
    expect(texts()).toEqual(["2", "B"]);
  });
  it("頁に入る前に渡されたものは、入ったときに描く", async () => {
    const el = document.createElement("wcs-a2ui");
    el.apply(create([text("root", "a")]));
    await later();
    document.body.append(el);
    await Promise.resolve();   // (the state has begun, and is not ready)
    el.apply([data("/x", 1), update(text("root", path("/x")))]);
    await el.drawn; await later();
    expect(el.querySelector("[data-surface]")!.shadowRoot!.querySelector(".text")!.textContent).toBe("1");
  });
  it("描く前に片付けたものは描かない", async () => {
    s.el.apply(create([text("root", "a")]));
    const made = s.el.firstElementChild!;
    s.el.clear();
    await later();
    expect(made.shadowRoot).toBeNull();
  });
  it("自分の中にある部品、際限なく増える部品を断る", async () => {
    await s.apply(create([column("root", "a"), column("a", "root")]));
    const doubling = Array.from({ length: 20 }, (_, i) => column(i ? `c${i}` : "root", `c${i + 1}`, `c${i + 1}`));
    await s.apply(create(doubling));
    await s.apply(create([{ id: "root", component: "List", children: { componentId: "root", path: "/a" } }]));
    expect(s.errors.map((e) => e.message)).toEqual([expect.stringContaining("inside itself"), expect.stringContaining("can draw"), expect.stringContaining("inside itself")]);
  });
});

describe("source", () => {
  const block = (...m: object[]) => `<a2ui-json>${JSON.stringify(m)}</a2ui-json>`;
  it("伸びる答えを読み、次の答えの surface は同じ ID の前のものに代わる", async () => {
    const told: string[] = [];
    s.el.addEventListener("wcs-a2ui:text-changed", (e) => told.push((e as CustomEvent).detail));
    s.el.source = "Hi ";
    s.el.source = "Hi there " + block(create([text("root", "a")]));
    await s.el.drawn; await later();
    expect([s.el.text, texts(), told]).toEqual(["Hi there ", ["a"], ["Hi ", "Hi there "]]);
    s.el.source = "";   // (<ai-agent> は送るたびに content を空にする)
    expect(texts()).toEqual(["a"]);
    s.el.source = block(update(text("root", "b")));
    await later();
    expect([texts(), s.el.text]).toEqual([["b"], ""]);
    s.el.source = "Again " + block(create([text("root", "c")]));
    await s.el.drawn; await later();
    expect([texts(), s.el.childElementCount, s.el.source.startsWith("Again")]).toEqual([["c"], 1, true]);
  });
  it("読めない所から先は、次の答えまで読まない", async () => {
    s.el.source = block({ version: "1.0", oops: {} });
    s.el.source += block(create([text("root", "a")]));
    expect([s.errors.length, s.el.childElementCount]).toEqual([1, 0]);
    s.el.source = "fine";
    expect([s.el.error, s.el.text]).toEqual([null, "fine"]);
    s.el.source = undefined;
    expect(s.el.source).toBe("");
  });
  it("同じ値を渡しても、もう一度は読まない", () => {
    s.el.source = "a"; s.el.source = "a"; s.el.clear();
    expect(s.el.text).toBe("");
  });
  it("clear() のあと、来ている答えの残りは読まない", () => {
    s.el.source = "a";
    s.el.clear();
    s.el.source = "ab";
    expect(s.el.text).toBe("");
  });
  it("別の書き方の読み手を入れられる", async () => {
    s.el.openStream = () => ({ feed: (c) => [{ type: "text", text: c }, { type: "a2ui", a2ui: [create([text("root", "x")])] }, { type: "error", error: new Error("bad block") }] });
    s.el.source = "go";
    await s.el.drawn; await later();
    expect([s.el.text, texts(), s.errors]).toEqual(["go", ["x"], [{ code: "VALIDATION_FAILED", message: "bad block" }]]);
  });
  it("定義より前に置かれた値も読む", () => {
    const el = document.createElement("wcs-late") as any;
    el.source = "early";
    document.body.append(el);
    customElements.define("wcs-late", class extends WcsA2ui {});
    customElements.upgrade(el);
    expect(el.text).toBe("early");
  });
  it("タグの名前を変えられる", () => {
    const names: string[] = [];
    bootstrapA2ui({ tagNames: { a2ui: "my-ui" } }, { get: () => undefined, define: (t: string) => names.push(t) } as any);
    expect([names, getConfig().tagNames.a2ui]).toEqual([["my-ui"], "my-ui"]);
    bootstrapA2ui({ tagNames: { a2ui: "wcs-a2ui" } });
  });
});

describe("データ", () => {
  const list = { id: "root", component: "List", children: { componentId: "row", path: "/items" } };
  it("仕様の upsert: 途中を作る、置き換える、null で消す、末尾に足す", async () => {
    await s.apply(create([column("root", "a", "l"), text("a", path("/u/n")), { ...list, id: "l" }, text("row", path("n"))], { dataModel: { items: [{ n: 1 }] }, sendDataModel: true }));
    await s.apply(data("/u/n", "x"), data("/items/1", { n: 2 }), data("/items/0/n", 9), data("/v/0/w", 1));
    expect(texts()).toEqual(["x", "9", "2"]);
    expect(model()).toEqual({ items: [{ n: 9 }, { n: 2 }], u: { n: "x" }, v: [{ w: 1 }] });
    await s.apply(data("/u/n", null), data("/items/0", null), data("/items/5", null), data("/none", null));
    expect(s.errors.map((e) => e.path)).toEqual(["/path"]);   // (/items/5 は末尾より先)
    expect(texts()).toEqual(["", "", "2"]);
    await s.apply(data("/items/2", null));
    expect((model() as any).items).toHaveLength(2);
    await s.apply(data(undefined, { items: [{ n: "all" }] }));
    expect(texts()).toEqual(["", "all"]);
    await s.apply(data("/", null));
    expect(model()).toEqual({});
  });
  it.each<[string, unknown, unknown, string]>([
    ["番号でない", "/items/x", 1, "/path"], ["末尾より先", "/items/9", 1, "/path"], ["値の中", "/n/x", 1, "/path"], ["/ で始まらない", "n", 1, "/path"], ["文字列でない", 5, 1, "/path"],
    ["値がない", "/n", undefined, "/value"], ["全体がオブジェクトでない", "/", 5, "/value"], ["原型", "/__proto__/x", 1, "/path"],
  ])("断る: %s", async (_n, p, v, at) => {
    await s.apply(create([text("root", path("/n"))], { dataModel: { n: 1, items: [] }, sendDataModel: true }));
    expect(await s.apply(data(p as string, v))).toBe(false);
    expect([s.errors[0].path, model(), ({} as any).x]).toEqual([at, { n: 1, items: [] }, undefined]);
  });
  it("sendDataModel の surface だけを渡す", async () => {
    await s.apply(create([text("root", "a")]));
    expect(s.el.dataModel).toBeNull();
  });
  it("入力欄は、エージェントが用意しなかったパスにも書ける", async () => {
    await s.apply(create([{ id: "root", component: "TextField", label: "N", value: path("/a/b/c") }], { sendDataModel: true }));
    enter(s.$("input"), "x");
    expect(model()).toEqual({ a: { b: { c: "x" } } });
    await s.apply(data("/a", null));
    enter(s.$("input"), "y");
    await s.apply(data("/", {}));
    enter(s.$("input"), "z");
    expect(model()).toEqual({ a: { b: { c: "z" } } });
    await s.apply(update({ id: "root", component: "TextField", label: "N", value: path("/d/e/f") }));
    enter(s.$("input"), "w");
    expect(model()).toEqual({ a: { b: { c: "z" } }, d: { e: { f: "w" } } });
  });
  it("行の中の欄も、ないパスに書ける", async () => {
    await s.apply(create([{ ...list, children: { componentId: "f", path: "/items" } }, { id: "f", component: "TextField", label: "N", value: path("o/n") }], { dataModel: { items: [{}, { o: null }] }, sendDataModel: true }));
    expect(model()).toEqual({ items: [{}, { o: null }] });   // (入れられる前に、データに何も足さない)
    enter(s.$$("input")[1], "x"); enter(s.$$("input")[0], "y");
    expect(model()).toEqual({ items: [{ o: { n: "y" } }, { o: { n: "x" } }] });
  });
  it("値が消えると、欄も空になる", async () => {
    await s.apply(create([column("root", "a", "b", "c", "d"), { id: "a", component: "TextField", label: "A", value: path("/v/a") }, { id: "b", component: "Slider", min: 2, max: 9, value: path("/v/b") }, { id: "c", component: "CheckBox", label: "C", value: path("/v/c") },
      { id: "d", component: "ChoicePicker", variant: "multipleSelection", options: [{ label: "x", value: "x" }], value: path("/v/d") }], { dataModel: { v: { a: "x", b: 5, c: true, d: ["x"] } } }));
    const now = () => s.$$("input").map((e) => (e.type === "checkbox" ? e.checked : e.value));
    expect(now()).toEqual(["x", "5", true, true]);
    await s.apply(data("/v", null));
    expect(now()).toEqual(["", "2", false, false]);
  });
  it("入れ子の一覧と番号", async () => {
    await s.apply(create([{ ...list, children: { componentId: "group", path: "/g" } }, { id: "group", component: "Column", children: { componentId: "row", path: "items" } },
      text("row", call("formatString", { value: "${@index()} ${n} ${/all}" }))], { dataModel: { all: "!", g: [{ items: [{ n: "a" }, { n: "b" }] }, { items: [{ n: "c" }] }] } }));
    expect(texts()).toEqual(["0 a !", "1 b !", "0 c !"]);
  });
});

describe("部品", () => {
  it("文字、画像、動画、音、絵、線、箱", async () => {
    await s.apply(create([column("root", "t", "c", "i", "j", "v", "a", "k", "l", "m", "h", "w", "r", "x"), text("t", "# T"), text("c", "small", { variant: "caption" }),
      { id: "i", component: "Image", url: path("/u"), description: path("/d"), fit: "cover", variant: "avatar" }, { id: "j", component: "Image", url: "javascript:x" },
      { id: "v", component: "Video", url: "https://a.example/v.mp4", posterUrl: "/p.png" }, { id: "a", component: "AudioPlayer", url: path("/bad"), description: "Song" },
      { id: "k", component: "Icon", name: "starOff" }, { id: "l", component: "Icon", name: path("/icon") }, { id: "m", component: "Icon", name: { svgPath: path("/svg") } },
      { id: "h", component: "Divider" }, { id: "w", component: "Divider", axis: "vertical" }, { id: "r", component: "List", direction: "horizontal", children: [] }, { id: "x", component: "Card", child: "y", weight: 2 }, text("y", "in")],
    { dataModel: { u: "https://a.example/i.png", d: "An i", bad: "javascript:1", icon: "shoppingCart", svg: "M1 1" } }));
    expect(s.$("h1").textContent).toBe("T");
    expect(s.$("small").textContent).toBe("small");
    expect(s.$$("img").map((e) => [e.getAttribute("src"), e.getAttribute("alt"), e.className])).toEqual([["https://a.example/i.png", "An i", "fit-cover avatar"], [null, "", "fit-fill mediumFeature"]]);
    expect([s.$("video").getAttribute("src"), s.$("video").getAttribute("poster"), s.$("audio").getAttribute("src"), s.$("figcaption").textContent]).toEqual(["https://a.example/v.mp4", "/p.png", null, "Song"]);
    expect(s.$$("span.icon").map((e) => e.textContent)).toEqual(["star_border", "shopping_cart", ""]);
    expect(s.$("path").getAttribute("d")).toBe("M1 1");
    expect(s.$$("hr").map((e) => e.className)).toEqual(["", "vertical"]);
    expect(s.$("article").getAttribute("style")).toBe("flex:2");
    expect(s.$$("[part=Card]")).toHaveLength(1);
  });
  it("支援技術への名前", async () => {
    await s.apply(create([column("root", "a", "b"), text("a", "x", { "@accessibility": { label: "L", description: path("/d"), hidden: path("/h"), live: "polite" } }), text("b", "y", { "@accessibility": { hidden: true } })], { dataModel: { d: "D", h: false } }));
    const [a, b] = s.$$(".text");
    expect(["aria-label", "aria-description", "aria-hidden", "aria-live"].map((k) => a.getAttribute(k))).toEqual(["L", "D", "false", "polite"]);
    expect(b.getAttribute("aria-hidden")).toBe("true");
  });
  it("文字の欄: 種類、置き字、検査の言葉", async () => {
    await s.apply(create([column("root", "a", "b", "c", "d"), { id: "a", component: "TextField", label: path("/l"), value: path("/v"), placeholder: path("/p"), variant: "obscured", "@checks": [
      { condition: call("required", { value: path("/v") }), message: "Needed" }, { condition: call("length", { value: path("/v"), min: 3 }) }, { condition: path("/r"), message: "fallback" }, { condition: call("regex", { value: path("/v"), pattern: "(" }), message: "bad" }] },
      { id: "b", component: "TextField", label: "B", value: "fixed", variant: "longText" }, { id: "c", component: "TextField", label: "C", value: call("not", { value: true }), variant: "number", placeholder: "0" },
      { id: "d", component: "TextField", label: "D", value: path("/v") }],
    { dataModel: { l: "Pass", v: "", p: "type", r: { valid: false, message: "said" } } }));
    const input = s.$("input[type=password]"), wrong = s.$(".wrong");
    expect([input.placeholder, s.$("label span").textContent, wrong.textContent]).toEqual(["type", "Pass", "Needed\nInvalid\nsaid\nbad"]);
    expect(s.errors).toEqual([expect.objectContaining({ code: "EXPRESSION_ERROR", surfaceId: "s", message: expect.stringContaining("a: ") })]);
    await s.apply(data("/r", false));
    enter(input, "abcd");
    await later();
    expect([wrong.textContent, input.getAttribute("aria-invalid")]).toEqual(["fallback\nbad", "true"]);
    expect([s.$("textarea").getAttribute("value") ?? s.$("textarea").value, s.$("input[type=number]").placeholder]).toEqual(["fixed", "0"]);
  });
  it("日時の欄", async () => {
    const date = (id: string, more: object) => ({ id, component: "DateTimeInput", label: id, value: path(`/${id}`), ...more });
    await s.apply(create([column("root", "a", "b", "c", "e"), date("a", { enableDate: true, min: "2026-01-01" }), date("b", { enableTime: true }), date("c", { enableDate: true, enableTime: true, max: path("/m") }), { ...date("e", {}), value: "2027-01-02T03:04:05Z" }],
      { dataModel: { a: "2027-01-02T00:00:00Z", b: "2027-01-02T09:30:00", c: "2027-01-02T09:30:00Z", m: "2028-01-01T00:00" }, sendDataModel: true }));
    const [a, b, c, e] = s.$$("input");
    expect([a.type, a.value, a.min, b.type, b.value, c.type, c.value, c.max, e.value]).toEqual(["date", "2027-01-02", "2026-01-01", "time", "09:30", "datetime-local", "2027-01-02T09:30", "2028-01-01T00:00", "2027-01-02T03:04"]);
    enter(a, "2027-02-03"); enter(b, "10:00"); enter(c, "2027-02-03T10:00");
    expect(model()).toMatchObject({ a: "2027-02-03", b: "10:00", c: "2027-02-03T10:00:00" });
    await s.apply(data("/b", "soon"));
    expect(b.value).toBe("");
  });
  it("目盛り、印、選択", async () => {
    const options = [{ label: "A", value: "a" }, { label: path("/lb"), value: "b" }];
    await s.apply(create([column("root", "s", "t", "u", "v", "w", "x", "y", "z"), { id: "s", component: "Slider", max: 10, steps: 5, value: path("/n") }, { id: "t", component: "Slider", min: 1, max: 2, value: 1.5 },
      { id: "u", component: "CheckBox", label: "U", value: path("/on"), "@checks": [{ condition: path("/on"), message: "Agree" }] }, { id: "v", component: "CheckBox", label: "V", value: true }, { id: "w", component: "CheckBox", label: "W", value: call("not", { value: path("/on") }) },
      { id: "x", component: "ChoicePicker", label: "X", options, value: path("/one"), variant: "mutuallyExclusive" }, { id: "y", component: "ChoicePicker", options, value: path("/many"), variant: "multipleSelection", displayStyle: "chips" }, { id: "z", component: "ChoicePicker", options, value: ["b"] }],
    { dataModel: { n: 4, on: false, lb: "B", one: ["b"], many: ["a"] }, sendDataModel: true }));
    const of = (id: string) => s.$$(`[data-id="${id}"] input`), one = (id: string) => of(id)[0];
    expect([one("s").step, one("s").value, s.$("output").textContent, one("t").step, one("v").checked, one("w").checked, s.$(".wrong").textContent]).toEqual(["2", "4", "4", "any", true, true, "Agree"]);
    enter(one("s"), "6"); enter(one("u"), true, "checked"); enter(of("x")[0], true, "checked"); enter(of("y")[1], true, "checked");
    await later();
    expect(model()).toMatchObject({ n: 6, on: true, one: ["a"], many: ["a", "b"] });
    expect([one("w").checked, of("x")[1].checked, of("z").map((e: any) => e.checked), s.$("legend").textContent, s.$(".chips label:last-of-type").textContent]).toEqual([false, false, [false, true], "X", "B"]);
  });
  it("一覧の行ごとの選択は、ほかの行の選択を消さない", async () => {
    const pick = (id: string, p: string) => ({ id, component: "ChoicePicker", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }], value: path(p) });
    await s.apply(create([column("root", "l", "k", "k"), { id: "l", component: "List", children: { componentId: "p", path: "/rows" } }, pick("p", "v"), pick("k", "/k")], { dataModel: { rows: [{ v: ["a"] }, { v: ["b"] }], k: ["a"] } }));
    const radios = s.$$("input[type=radio]");
    expect(new Set(radios.map((r) => r.name)).size).toBe(4);
    expect(radios.map((r) => r.checked)).toEqual([true, false, false, true, true, false, true, false]);
  });
  it("釦: 送るもの、押せないとき、関数", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await s.apply(create([column("root", "a", "b", "l"), { id: "a", component: "Button", child: "t", variant: "primary", "@catalogId": BASIC_CATALOG_ID, "@checks": [{ condition: path("/ok"), message: "Not yet" }],
      action: { event: { name: "go", userMessage: call("formatString", { value: "Go ${/n}" }), context: { n: path("/n"), at: { "@@type": "x", list: [path("/o"), 1] } }, metadata: { extensions: {} } } } }, text("t", "Go"),
      { id: "b", component: "Button", child: "t", action: { functionCall: call("openUrl", { url: path("/url") }) } },
      { id: "l", component: "List", children: { componentId: "r", path: "/rows" } }, { id: "r", component: "Button", child: "rt", action: { event: { name: "row", context: { n: path("n"), i: call("@index", {}) } } } }, text("rt", path("n"))],
    { dataModel: { n: 1, o: { p: 1 }, ok: false, url: "https://a.example/", rows: [{ n: "x" }, { n: "y" }] } }));
    const [a, b, , y] = s.$$("button");
    expect([a.disabled, a.title]).toEqual([true, "Not yet"]);
    await s.apply(data("/ok", true));
    expect(a.disabled).toBe(false);
    a.click(); b.click(); y.click();
    expect(s.actions).toEqual([
      { surfaceId: "s", name: "go", sourceComponentId: "a", timestamp: expect.any(String), context: { n: 1, at: { "@type": "x", list: [{ p: 1 }, 1] } }, userMessage: "Go 1", catalogId: BASIC_CATALOG_ID, metadata: { extensions: {} } },
      { surfaceId: "s", name: "row", sourceComponentId: "r", timestamp: expect.any(String), context: { n: "y", i: 1 } }]);
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("札と窓", async () => {
    await s.apply(create([{ id: "root", component: "Tabs", tabs: [{ title: "1", child: "m" }, { title: path("/t"), child: "b" }] }, { id: "m", component: "Modal", trigger: "a", content: "b" }, text("a", "A"), text("b", "B")], { dataModel: { t: "2" } }));
    const panels = s.$$("[role=tabpanel]"), tabs = s.$$("[role=tab]");
    expect([panels.map((p) => p.hidden), tabs.map((t) => t.textContent)]).toEqual([[false, true], ["1", "2"]]);
    tabs[1].click();
    expect([panels.map((p) => p.hidden), tabs.map((t) => t.getAttribute("aria-selected"))]).toEqual([[true, false], ["false", "true"]]);
    s.$("dialog").previousElementSibling.click();
    expect(s.$("dialog").open).toBe(true);
  });
  it("描けない式は、その所だけ空にして伝える", async () => {
    await s.apply(create([column("root", "a", "b", "c", "d", "e"), text("a", call("formatString", { value: "${/x" })), text("b", "ok"), text("c", call("openUrl", { url: "https://a.example" })), text("d", call("@index", {})), text("e", call("formatCurrency", { value: 1, currency: "no" }))]));
    expect(texts()).toEqual(["ok", ""]);
    expect(s.errors.map((e) => [e.code, e.message.slice(0, 2)])).toEqual([["EXPRESSION_ERROR", "a:"], ["VALIDATION_FAILED", "c:"], ["VALIDATION_FAILED", "d:"], ["EXPRESSION_ERROR", "e:"]]);
    await s.apply(update({ id: "a", component: "Button", child: "b", action: { event: { name: "x", context: { v: call("formatCurrency", { value: 1, currency: "no" }) } } } }));
    s.$("button").click();
    expect([s.actions, s.errors.at(-1).code, s.errors.length]).toEqual([[], "EXPRESSION_ERROR", 5]);
  });
  it("式の中の関数: 名前のない関数は伝える", async () => {
    await s.apply(create([text("root", call("formatString", { value: "${nope()}" }))]));
    expect(s.errors[0].message).toContain('no function "nope"');
  });
  it("言語は lang 属性から", async () => {
    s.el.lang = "de";
    await s.apply(create([text("root", call("formatNumber", { value: 1234.5 }))]));
    expect(texts()).toEqual(["1.234,5"]);
  });
  it("アプリの要素: 二方向の入力、計算した入力、行の中の行動", async () => {
    class Stars extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "value-changed" }, { name: "rated", event: "rated", semantics: "event" }], inputs: [{ name: "value" }, { name: "max" }, { name: "weight" }] };
      value = 0; max = 0; weight = 0;
    }
    customElements.define("x-stars", Stars);
    defineCatalog("own", [{ name: "Stars", tag: "x-stars", types: { inputs: { value: { schema: { type: "number" } }, max: { schema: { type: "number" } }, weight: { schema: { type: "number" } } } } }]);
    await s.apply({ version: "1.0", createSurface: { surfaceId: "s", catalogId: BASIC_CATALOG_ID, dataModel: { rows: [{ n: 1 }, { n: 2 }], m: [1] }, sendDataModel: true, components: [
      { id: "root", component: "List", children: { componentId: "r", path: "/rows" } },
      { id: "r", component: "Stars", "@catalogId": "own", value: path("n"), max: 5, weight: 70, onRated: { event: { name: "rated", context: { n: path("n") } } } }] } });
    const [, two] = s.$$("x-stars");
    expect([two.value, two.max, two.weight, two.getAttribute("style")]).toEqual([2, 5, 70, null]);
    two.value = 4;
    two.dispatchEvent(new CustomEvent("value-changed", { detail: 4 }));
    two.dispatchEvent(new CustomEvent("rated"));
    expect([s.actions[0].context, (model() as any).rows[1]]).toEqual([{ n: 4 }, { n: 4 }]);
    await s.apply(update({ id: "r", component: "Stars", "@catalogId": "own", value: call("not", { value: false }) }));
    expect(s.$("x-stars").value).toBe(true);
  });
});

describe("後から来る部品", () => {
  it("変わらないものは同じ要素のまま", async () => {
    await s.apply(create([column("root", "a", "b"), text("a", "A"), { id: "b", component: "TextField", label: "B", value: path("/b") }]));
    const [a, input] = [s.$("[data-id=a]"), s.$("input")];
    await s.apply(update(column("root", "b", "c", "a"), text("c", "C"), text("a", "A")));
    expect(s.$$(".column > *").map((e) => e.textContent)).toEqual(["B", "C", "A"]);
    expect([s.$("[data-id=a]"), s.$("input")]).toEqual([a, input]);
    await s.apply(update(text("c", path("/b"))), data("/b", "now"));
    expect([s.$("[data-id=c]").textContent, input.value, s.$("input") === input]).toEqual(["now", "now", true]);
    await s.apply(update(column("root", "c")));
    expect(s.$$(".column > *")).toHaveLength(1);
  });
  it("値の中に欄を置いた式は、そのまま伝えずに空で描く", async () => {
    await s.apply(create([{ id: "root", component: "TextField", label: "N", value: path("/n/x") }], { dataModel: { n: 1 } }));
    expect([s.$("input").value, s.errors]).toEqual(["", []]);
  });
  it("2 か所にある部品は、両方とも変わる", async () => {
    await s.apply(create([column("root", "a", "a", "x"), { id: "x", component: "Card", child: "a" }, text("a", "1")]));
    await s.apply(update(text("a", "2")));
    expect(texts()).toEqual(["2", "2", "2"]);
    await s.apply(update(column("root", "a", "x", "a", "a")));
    expect(texts()).toEqual(["2", "2", "2", "2"]);
  });
  it("一覧のひな形の中で変わると、一覧を描き直す", async () => {
    await s.apply(create([{ id: "root", component: "List", children: { componentId: "g", path: "/g" } }, { id: "g", component: "List", children: { componentId: "r", path: "items" } }, { id: "r", component: "Card", child: "late" }], { dataModel: { g: [{ items: [{ n: 1 }, { n: 2 }] }] } }));
    expect(s.$$("article")).toHaveLength(2);
    await s.apply(update(text("late", path("n"))));
    expect(texts()).toEqual(["1", "2"]);
    await s.apply(update(text("unused", "x")));
    expect(texts()).toEqual(["1", "2"]);
  });

  // 少しずつ届いた画面は、最後の部品とデータを一度に渡した画面と同じ（docs/verification-practices-study.md §2.5 の形）。
  it("どんな順に少しずつ届いても、一度に届いたのと同じ画面になる", async () => {
    const runs = Number(process.env.A2UI_RUNS ?? 60);
    for (let seed = 1; seed <= runs; seed++) {
      let x = seed * 7919;
      const rnd = (n: number): number => { x = (x * 1103515245 + 12345) & 0x7fffffff; return (x >> 8) % n; };
      const ids = ["root", "a", "b", "c", "d", "e"];
      const made = (i: number): any => {
        const id = ids[i], later = ids.slice(i + 1), kids = later.filter(() => rnd(2));
        switch (i ? rnd(6) : rnd(2)) {
          case 0: return column(id, ...kids);
          case 1: return later.length ? { id, component: "List", children: { componentId: later[rnd(later.length)], path: rnd(2) ? "/rows" : "/more" } } : text(id, "leaf");
          case 2: return { id, component: "TextField", label: id, value: path("/v/n") };
          case 3: return text(id, path(rnd(2) ? "n" : "/v/n"));
          case 4: return later.length ? { id, component: "Card", child: later[0] } : text(id, "end");
          default: return text(id, call("formatString", { value: "${n}-${/v/n}-" + rnd(3) }));
        }
      };
      const steps: any[] = [create([])], components = new Map<string, any>();
      for (let k = 0; k < 14; k++) {
        if (rnd(3)) { const c = made(rnd(ids.length)); components.set(c.id, c); steps.push(update(c)); }
        else steps.push(data(...([["/v/n", rnd(9)], ["/rows", Array.from({ length: rnd(4) }, (_, n) => ({ n }))], ["/rows/0", { n: `r${rnd(9)}` }], ["/more", [{ n: "m" }]], ["/more", null], ["/v", null]] as [string, unknown][])[rnd(6)]));
      }
      const quiet = warn.mock.calls.length;
      const show = (i: IScreen): string => { const w = (n: any): string => n.nodeType === 3 ? n.data : n.nodeType !== 1 || n.localName === "template" ? "" : `<${n.localName}${"value" in n && n.localName === "input" ? `=${n.value}` : ""}>${[...n.childNodes].map(w).join("")}`; const r = i.el.querySelector("[data-surface]")!.shadowRoot?.querySelector(".surface"); return r ? w(r) : ""; };
      const one = screen();
      const pause = rnd(4);
      for (const m of steps) { one.el.apply(m); if (pause === 1) await Promise.resolve(); else if (pause) { await one.el.drawn; if (pause > 2) await later(); } }
      await one.el.drawn; await later();
      const drawn = show(one);
      const all = screen();
      await all.apply(create([]), ...steps.filter((m) => m.updateDataModel), update(...components.values()));
      expect(drawn, `seed ${seed}: ${JSON.stringify(steps)}`).toBe(show(all));
      expect([one.errors, all.errors, warn.mock.calls.slice(quiet)], `seed ${seed}, ${pause}: ${JSON.stringify(steps)}`).toEqual([[], [], []]);
    }
  });
});
