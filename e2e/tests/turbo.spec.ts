import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { collectErrors } from "./helpers";

const VERSION = JSON.parse(readFileSync(new URL("../../packages/state/package.json", import.meta.url), "utf8")).version;

// @wcstack/turbo を、本物の Turbo（@hotwired/turbo）と一緒に動かす。
// 単体テスト（packages/turbo/__tests__）は Turbo のイベントを自分で起こす。ここでは、Turbo がいつ何を起こすか、
// 複製と morph で何が残るかを含めて確かめる。
const BEANS = [{ id: "a", name: "A", qty: 1 }, { id: "b", name: "B", qty: 0 }];

const page = (body: string, { morph = false, bridge = true } = {}) => `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,">
${morph ? `<meta name="turbo-refresh-method" content="morph">` : ""}
${bridge ? `<script type="module" src="/packages/turbo/dist/auto.min.js"></script>` : ""}
<script type="module" src="/packages/state/dist/auto.min.js"></script>
<script type="module">import * as Turbo from "/e2e/node_modules/@hotwired/turbo/dist/turbo.es2017-esm.js"; window.Turbo = Turbo;</script>
</head><body>${body}</body></html>`;

const STATE = `export default {
  get total() { return this.$getAll("cart.items.*.qty", []).reduce((a, b) => a + b, 0); },
  get heavy() { return this.total > 5; },
  add() { this["cart.items.*.qty"] += 1; },
};`;

const order = (items: object[], extra = "", root = "", list = `<template data-wcs="for: cart.items"><li><b data-wcs="textContent: .name"></b> <span class="qty" data-wcs="textContent: .qty"></span> <button data-wcs="onclick: add">+</button></li></template>`) => `
<script type="application/json" id="seed">${JSON.stringify({ items })}</script>
<wcs-state mount="cart" state="seed"></wcs-state>
<wcs-state src="/shop/order.js"${root}></wcs-state>
<main><ul id="list">${list}</ul>
<p id="total" data-wcs="class.heavy: heavy">計 <output data-wcs="textContent: total"></output></p>
<input id="memo"><select id="grind"><option>豆</option><option>粉</option></select>
<a id="next" href="/shop/next">次へ</a> <a id="again" href="/shop/order">注文へ</a>${extra}</main>`;

/** ページの一覧を置く。返り値は、各ページが頼まれた回数。 */
async function serve(p: Page, pages: Record<string, (n: number) => string>) {
  const asked: Record<string, number> = {};
  await p.route("**/shop/**", (route) => {
    const name = new URL(route.request().url()).pathname.slice("/shop/".length);
    if (name === "order.js") return route.fulfill({ contentType: "text/javascript", body: STATE });
    asked[name] = (asked[name] ?? 0) + 1;
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: pages[name](asked[name]) });
  });
  return asked;
}

function warnings(p: Page): string[] {
  const list: string[] = [];
  p.on("console", (m) => { if (m.type() === "warning") list.push(m.text()); });
  return list;
}

const qty = (p: Page) => p.locator("#list .qty");
const NEXT = page(`<h1>次</h1><a id="order" href="/shop/order">注文へ</a>`);

test("戻ると、数量も欄も残り、そのまま動く。2 度目も", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  const asked = await serve(p, { order: () => page(order(BEANS)), next: () => NEXT });
  await p.goto("/shop/order");
  await expect(qty(p)).toHaveText(["1", "0"]);
  await p.locator("#list button").nth(1).click();
  await p.fill("#memo", "浅煎り");
  await p.selectOption("#grind", "粉");
  for (const total of ["2", "3"]) {
    await expect(p.locator("output")).toHaveText(total);
    await p.click("#next");
    await expect(p.locator("h1")).toHaveText("次");
    await p.goBack();
    await expect(p.locator("output")).toHaveText(total);
    await expect(p.locator("#memo")).toHaveValue("浅煎り");
    await expect(p.locator("#grind")).toHaveValue("粉");
    await p.locator("#list button").nth(1).click();
  }
  await expect(qty(p)).toHaveText(["1", "3"]);
  expect(asked.order).toBe(1);
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});

test("ほかのサーバーが描いた行（markup-1）のページでも、戻ると残る", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  const li = (i?: (typeof BEANS)[number]) => `<li><b data-wcs="textContent: .name">${i?.name ?? ""}</b> <span class="qty" data-wcs="textContent: .qty">${i?.qty ?? ""}</span> <button data-wcs="onclick: add">+</button></li>`;
  const list = `<template data-wcs="for: cart.items">${li()}</template><!--wcs-rows-->${BEANS.map((i) => `<!--wcs-row-->${li(i)}`).join("")}<!--wcs-end-->`;
  await serve(p, { order: () => page(order(BEANS, "", ` enable-ssr="markup-1"`, list)), next: () => NEXT });
  await p.goto("/shop/order");
  await expect(p.locator("output")).toHaveText("1");
  await p.locator("#list button").nth(0).click();
  await p.click("#next");
  await expect(p.locator("h1")).toHaveText("次");
  await p.goBack();
  await expect(qty(p)).toHaveText(["2", "0"]);
  await p.locator("#list button").nth(0).click();
  await expect(p.locator("output")).toHaveText("3");
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});

test("@wcstack/server が描いたページでも、戻る・更新で、行が増えず、入力が残る", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  // renderToString() の出力の形。行の中の if: の跡（wcs-if）も入る
  const row = `<li><span class="qty" data-wcs="textContent: .qty"></span><button data-wcs="onclick: add">+</button><template data-wcs="if: .qty"><u>有</u></template></li>`;
  const drawn = (beans: typeof BEANS) => {
    const li = beans.map(({ qty: n }) => `<!--wcs-|--><li><span class="qty">${n}</span><button>+</button><!--wcs-if-->${n ? "<!--wcs-[:0--><u>有</u><!--wcs-]-->" : ""}</li>`).join("");
    const html = order(beans, "", " enable-ssr", `<!--wcs-p:wcs-t0--><!--wcs-[-->${li}<!--wcs-]-->`);
    const ssr = `<wcs-ssr version="${VERSION}"><script type="application/json">${JSON.stringify({ cart: { items: beans } })}</script><template id="wcs-t0" data-wcs="for: cart.items">${row}</template></wcs-ssr>`;
    return page(html.replace(`<wcs-state src=`, `${ssr}<wcs-state src=`), { morph: true });
  };
  await serve(p, { order: (n) => drawn(n === 1 ? BEANS : [BEANS[0], { ...BEANS[1], qty: 4 }]), next: () => NEXT });
  await p.goto("/shop/order");
  await p.locator("#list button").nth(0).click();
  await expect(p.locator(".qty")).toHaveText(["2", "0"]);
  await p.click("#next");
  await expect(p.locator("h1")).toHaveText("次");
  await p.goBack();
  await expect(p.locator(".qty")).toHaveText(["2", "0"]);
  await p.evaluate(() => (window as any).Turbo.session.refresh(location.href));
  await expect(p.locator(".qty")).toHaveText(["2", "4"]);
  await p.locator("#list button").nth(1).click();
  await expect(p.locator("output")).toHaveText("7");
  await expect(p.locator("u")).toHaveCount(2);
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});

test("リンクで開き直すと、サーバーの値から始まる（前の画面の写しは見えるだけ）", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  const asked = await serve(p, { order: () => page(order(BEANS)), next: () => NEXT });
  await p.goto("/shop/order");
  await expect(p.locator("output")).toHaveText("1");
  await p.locator("#list button").nth(0).click();
  await p.click("#next");
  await p.click("#order");
  await expect.poll(() => asked.order).toBe(2);
  await expect(p.locator("output")).toHaveText("1");
  await p.locator("#list button").nth(1).click();
  await expect(p.locator("output")).toHaveText("2");
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});

test("Stream で入れた中身が動き、入れ替えても続く", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  await serve(p, { order: () => page(order(BEANS, `<div id="side"></div>`)) });
  await p.goto("/shop/order");
  await expect(p.locator("output")).toHaveText("1");
  const stream = (action: string, target: string, html: string) => p.evaluate(([a, t, h]) =>
    (window as any).Turbo.renderStreamMessage(`<turbo-stream action="${a}" target="${t}"><template>${h}</template></turbo-stream>`), [action, target, html]);
  await stream("append", "side", `<p id="s">計 <i data-wcs="textContent: total"></i></p><ol><template data-wcs="for: cart.items"><li data-wcs="textContent: .name"></li></template></ol>`);
  await expect(p.locator("#side i")).toHaveText("1");
  await expect(p.locator("#side li")).toHaveText(["A", "B"]);
  await stream("replace", "s", `<p id="s">合計 <i data-wcs="textContent: total"></i></p>`);
  await expect(p.locator("#s")).toHaveText("合計 1");
  await p.locator("#list button").nth(0).click();
  await expect(p.locator("#side i")).toHaveText("2");
  // 同じ道のデータを持ってきた Stream は、状態に書かれる
  await stream("update", "side", `<script type="application/json" id="seed2">{"items":[{"id":"c","name":"C","qty":9}]}</script><wcs-state mount="cart" state="seed2"></wcs-state><i data-wcs="textContent: total"></i>`);
  await expect(p.locator("#side i")).toHaveText("9");
  await expect(qty(p)).toHaveText(["9"]);
  expect(await p.evaluate(() => document.querySelectorAll("[data-wcs-new]").length)).toBe(0);
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});

test("Frame の中身が動き、同じ道の 2 度目のデータも届く", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  const detail = (n: number) => `<turbo-frame id="detail"><script type="application/json" id="d">{"name":"詳細 ${n}"}</script><wcs-state mount="detail" state="d"></wcs-state><h2 data-wcs="textContent: detail.name"></h2></turbo-frame>`;
  await serve(p, {
    order: () => page(order(BEANS, `<turbo-frame id="detail"></turbo-frame><a id="open" data-turbo-frame="detail" href="/shop/detail">詳細</a>`)),
    detail: (n) => page(detail(n)),
  });
  await p.goto("/shop/order");
  await expect(p.locator("output")).toHaveText("1");
  for (const n of [1, 2, 3]) {
    await p.click("#open");
    await expect(p.locator("h2")).toHaveText(`詳細 ${n}`);
  }
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});

test("morph の更新: 画面と状態が揃い、サーバーが変えた値だけが変わり、同じ要素が残る", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  const later = [{ id: "a", name: "A", qty: 1 }, { id: "b", name: "B 改", qty: 4 }, { id: "c", name: "C", qty: 7 }];
  const asked = await serve(p, {
    order: (n) => page(order(n === 1 ? BEANS : later, n === 1 ? `<p id="note">古い</p>` : `<p id="note">新しい</p><p id="late" class="x">計 <i data-wcs="textContent: total"></i></p>`), { morph: true }),
  });
  await p.goto("/shop/order");
  await expect(p.locator("output")).toHaveText("1");
  await p.locator("#list button").nth(0).click(); // A は 2。まだ送っていない
  await p.fill("#memo", "メモ");
  await p.evaluate(() => { (window as any).li = document.querySelector("#list li"); });
  await p.evaluate(() => (window as any).Turbo.session.refresh(location.href));
  await expect(p.locator("#note")).toHaveText("新しい");
  expect(asked.order).toBe(2);
  await expect(qty(p)).toHaveText(["2", "4", "7"]);
  await expect(p.locator("#list b")).toHaveText(["A", "B 改", "C"]);
  await expect(p.locator("output")).toHaveText("13");
  await expect(p.locator("#late i")).toHaveText("13");
  await expect(p.locator("#total")).toHaveClass("heavy");
  expect(await p.evaluate(() => (window as any).li === document.querySelector("#list li"))).toBe(true);
  await p.locator("#list button").nth(2).click();
  await expect(p.locator("output")).toHaveText("14");
  await expect(p.locator("#late i")).toHaveText("14");
  await p.waitForTimeout(1300); // [wcs/inserted-unbound] は 1 秒あまり後に出る
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});

// @wcstack/turbo を入れていないページでは、morph の後に画面と状態が食い違う。それを state の diagnostics が言う（#1039）。
const MORPHED = /\[wcs\/morphed-binding\] A morph overwrote what "total" shows on <output/;
const COUNT = (n: number, attrs = "") => `<div id="box"${attrs}><output data-wcs="textContent: total">${n}</output> <button data-wcs="onclick: more">+</button></div>`;
const COUNTER = `<wcs-state><script type="module">export default { total: 1, more() { this.total += 1; } }</script></wcs-state>`;

for (const [name, body, run] of [
  ["ページ", (n: number) => COUNTER + COUNT(n), (p: Page) => p.evaluate(() => (window as any).Turbo.session.refresh(location.href))],
  // （src のある Frame は最初に読み込まれて入れ替わる。入れた要素はページが binder に渡す）
  ["Frame", () => `${COUNTER}<turbo-frame id="f" refresh="morph" src="/shop/frame"></turbo-frame><script>addEventListener("turbo:frame-render", (e) => { for (const el of e.target.children) globalThis[Symbol.for("wcstack.binder")].bind(el); });</script>`, (p: Page) => p.evaluate(() => (document.querySelector("#f") as any).reload())],
  ["Stream", (n: number) => COUNTER + COUNT(n), (p: Page) => p.evaluate((html) => (window as any).Turbo.renderStreamMessage(`<turbo-stream action="replace" method="morph" target="box"><template>${html}</template></turbo-stream>`), COUNT(1))],
] as const) {
  test(`橋渡しの無い morph（${name}）は、画面と状態の食い違いを 1 回言う`, async ({ page: p }) => {
    const errors = collectErrors(p);
    const warned = warnings(p);
    await serve(p, { order: () => page(body(1), { morph: true, bridge: false }), frame: () => page(`<turbo-frame id="f">${COUNT(1)}</turbo-frame>`) });
    await p.goto("/shop/order");
    const output = p.locator("output");
    if (name === "Frame") await p.waitForSelector("#f[complete] output");
    await p.click("button");
    await expect(output).toHaveText("2");
    expect(warned).toEqual([]);
    await run(p);
    await expect(output).toHaveText("1"); // サーバーの値。状態は 2 のまま
    await expect.poll(() => warned.filter((w) => MORPHED.test(w)).length).toBe(1);
    await p.click("button");
    await expect(output).toHaveText("3");
    expect(warned).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

test("morph の更新: 選択と、入力フィルタのある欄の束縛も、画面に残る", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  const fields = `<input type="checkbox" id="c" value="2" data-wcs="checkbox|int: cart.seen"><input type="radio" name="r" id="r1" value="x" checked data-wcs="radio: cart.size"><input type="radio" name="r" id="r2" value="y" data-wcs="radio: cart.size">
<input id="t" data-wcs="value|trim: cart.note"><input type="number" id="n" value="1" data-wcs="valueAsNumber: cart.n">`;
  const html = (price: number) => page(`<script type="application/json" id="seed">${JSON.stringify({ seen: [], size: "x", note: "", n: 1, price, items: [] })}</script><wcs-state mount="cart" state="seed"></wcs-state><wcs-state src="/shop/order.js"></wcs-state>${fields}<b data-wcs="textContent: cart.price"></b>`, { morph: true });
  await serve(p, { order: (n) => html(n) });
  await p.goto("/shop/order");
  await expect(p.locator("b")).toHaveText("1");
  await p.check("#c");
  await p.check("#r2");
  await p.fill("#t", "急ぎ");
  await p.fill("#n", "7");
  await p.evaluate(() => (window as any).Turbo.session.refresh(location.href));
  await expect(p.locator("b")).toHaveText("2");
  await expect(p.locator("#c")).toBeChecked();
  await expect(p.locator("#r2")).toBeChecked();
  await expect(p.locator("#t")).toHaveValue("急ぎ");
  await expect(p.locator("#n")).toHaveValue("7");
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});

test("橋渡しの無い morph でも、残した要素（data-turbo-permanent）と、画面と同じ値には何も言わない", async ({ page: p }) => {
  const errors = collectErrors(p);
  const warned = warnings(p);
  const asked = await serve(p, {
    order: (n) => page(`${COUNTER}${COUNT(1, " data-turbo-permanent")}<p data-wcs="attr.title: fixed; class.on: fixed" class="on" title="true">${n}</p>`.replace("total: 1,", "total: 1, fixed: true,"), { morph: true, bridge: false }),
  });
  await p.goto("/shop/order");
  await p.click("button");
  await expect(p.locator("output")).toHaveText("2");
  await p.evaluate(() => (window as any).Turbo.session.refresh(location.href));
  await expect(p.locator("p")).toHaveText("2");
  expect(asked.order).toBe(2);
  await expect(p.locator("output")).toHaveText("2");
  await p.waitForTimeout(200);
  expect(warned).toEqual([]);
  expect(errors).toEqual([]);
});
