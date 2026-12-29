import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapTurbo } from "../src/exports";
import { BINDER_KEY } from "../src/protocol/binder";
import { body, fakeState, fire } from "./helpers";

const ROOT = `<wcs-state src="/order.js"></wcs-state>`;
const seed = (data: unknown, id = "seed", path = "cart") => `<script type="application/json" id="${id}">${JSON.stringify(data)}</script><wcs-state mount="${path}" state="${id}"></wcs-state>`;

/** サーバーから届いたページを開く（Turbo が body を入れ替えるところまで）。 */
function visit(html: string): void {
  const next = body(html);
  fire("turbo:before-render", { newBody: next, renderMethod: "replace" });
  document.body.innerHTML = next.innerHTML;
}
/** ページを離れる。Turbo が取る写しを返す。 */
function leave(): HTMLElement {
  fire("turbo:before-cache");
  return document.body.cloneNode(true) as HTMLElement;
}
/** 写しを出す。 */
function back(copy: HTMLElement): HTMLElement {
  fire("turbo:before-render", { newBody: copy, renderMethod: "replace" });
  return copy;
}

beforeAll(() => bootstrapTurbo());
beforeEach(() => { document.body.innerHTML = ""; });
afterEach(() => {
  delete (globalThis as any)[BINDER_KEY];
  document.documentElement.removeAttribute("data-turbo-preview");
  vi.restoreAllMocks();
});

describe("戻る", () => {
  it("写しの代わりに、サーバーが書いたページを、離れたときのデータで出す", () => {
    visit(`${seed({ n: 1 })}${ROOT}<p><template data-wcs="if: cart.n">x</template></p>`);
    fakeState({ cart: { n: 5, html: "</script>" } });
    document.querySelector("p")!.innerHTML = "<!--wcs-if-->描いた後";
    const page = back(leave());
    expect(page.querySelector("template")).not.toBeNull();
    expect(page.querySelector("#seed")!.textContent).toBe('{"n":5,"html":"\\u003c/script>"}');
  });

  it("json= のデータと、@wcstack/server の写しのデータにも入れる", () => {
    visit(`<wcs-state mount="cart" json='{"n":1}'></wcs-state><wcs-ssr><script type="application/json">{"cart":{"n":1},"open":true}</script></wcs-ssr>${ROOT}`);
    fakeState({ cart: { n: 5 } });
    const page = back(leave());
    expect(page.querySelector("wcs-state")!.getAttribute("json")).toBe('{"n":5}');
    expect(JSON.parse(page.querySelector("wcs-ssr script")!.textContent!)).toEqual({ cart: { n: 5 }, open: true });
  });

  it("壊れた写しのデータと、状態に無い道は、そのまま", () => {
    visit(`${seed(1, "a", "missing")}<wcs-state mount="x" state="nowhere"></wcs-state><wcs-ssr><script type="application/json">{</script></wcs-ssr>${ROOT}`);
    fakeState({});
    const page = back(leave());
    expect(page.querySelector("#a")!.textContent).toBe("1");
    expect(page.querySelector("wcs-ssr script")!.textContent).toBe("{");
  });

  it("欄の値を id か名前で戻す。パスワードと、見分けられない欄は戻さない", () => {
    const fields = `<input id="t"><textarea name="memo"></textarea><input type="checkbox" id="c"><select id="s"><option>1</option><option>2</option></select>
      <input type="password" id="p"><input name="twice"><input name="twice"><input><input id="gone">`;
    visit(`${ROOT}${fields}`);
    fakeState({});
    const $ = <T extends Element>(q: string) => document.querySelector<T>(q)! as any;
    $("#t").value = "a"; $("textarea").value = "b"; $("#c").checked = true; $("#s").options[1].selected = true;
    $("#p").value = "secret"; $("[name=twice]").value = "z"; $("#gone").id = "other"; 
    const page = back(leave());
    const of = (q: string) => page.querySelector(q) as any;
    expect([of("#t").value, of("textarea").value, of("#c").checked, of("#s").options[1].selected]).toEqual(["a", "b", true, true]);
    expect([of("#p").value, of("[name=twice]").value]).toEqual(["", ""]);
  });

  it("ほかのサーバーが描いた行（markup-1）は除く。1 度だけの知らせも", () => {
    visit(`<wcs-state src="/o.js" enable-ssr="markup-1"></wcs-state><ul><template data-wcs="for: a"></template><!--wcs-rows--><!--wcs-row--><li>1<template></template><!--wcs-branch:0-->x<!--wcs-end--></li><!--wcs-end--></ul><b>残る</b><i data-turbo-temporary>知らせ</i>`);
    fakeState({});
    const page = back(leave());
    expect(page.querySelector("wcs-state")!.hasAttribute("enable-ssr")).toBe(false);
    expect(page.querySelector("ul")!.innerHTML).toBe(`<template data-wcs="for: a"></template>`);
    expect(page.querySelector("b")).not.toBeNull();
    expect(page.querySelector("i")).toBeNull();
  });

  it("終わりの印が無い行には触らない", () => {
    visit(`<wcs-state src="/o.js" enable-ssr="markup-1"></wcs-state><ul><!--wcs-rows--><li>1</li></ul>`);
    fakeState({});
    expect(back(leave()).querySelector("li")).not.toBeNull();
  });

  it("先に出す写し（preview）は、状態の要素だけを除いてそのまま見せる", () => {
    visit(`${ROOT}<p>1</p>`);
    fakeState({});
    const copy = leave();
    document.documentElement.setAttribute("data-turbo-preview", "");
    back(copy);
    expect(copy.querySelector("wcs-state")).toBeNull();
    expect(copy.querySelector("p")!.textContent).toBe("1");
  });

  it("状態の無いページと、覚えていない写しは、Turbo のまま", () => {
    visit("<p>1</p>");
    expect(back(leave()).innerHTML).toBe("<p>1</p>");
    const unknown = body(`<wcs-state data-wcs-turbo="999"></wcs-state><p>2</p>`);
    expect(back(unknown).querySelector("p")!.textContent).toBe("2");
  });

  it("覚えておくのは 20 ページまで", () => {
    visit(`${ROOT}<template></template>`);
    fakeState({});
    const first = leave();
    document.querySelector("template")!.remove();
    for (let i = 0; i < 20; i++) leave();
    first.querySelector("template")!.remove();
    expect(back(first).querySelector("template")).toBeNull();
  });
});

describe("Frame", () => {
  const frame = () => document.querySelector("turbo-frame")!;

  it("前の中身を手放し、同じ道のデータを状態に書き、新しい中身を渡す", () => {
    document.body.innerHTML = `${ROOT}<turbo-frame><p></p><div data-turbo-permanent></div><div><i data-turbo-permanent></i></div></turbo-frame>`;
    const data = { d: { n: 1 } } as any;
    const binder = fakeState(data);
    const next = document.createElement("turbo-frame");
    next.innerHTML = `${seed({ n: 2 }, "s", "d")}<div><b data-wcs="textContent: d.n"></b></div><em>{{ d.n }}</em><u><!--@@: d.n--></u><s><template data-wcs="for: d.x"></template></s><p>素</p>`;
    const old = frame().querySelector("p")!;
    fire("turbo:before-frame-render", { newFrame: next }, frame());
    expect(binder.release.mock.calls).toEqual([[old]]);
    expect(data.d).toEqual({ n: 2 });
    expect(next.querySelector("wcs-state")).toBeNull();
    frame().replaceChildren(...next.childNodes);
    fire("turbo:frame-render", {}, frame());
    expect(binder.bind.mock.calls.map(([el]) => (el as Element).localName)).toEqual(["b", "em", "u", "s", "template"]);
    expect(document.querySelector("[data-wcs-new]")).toBeNull();
  });

  it("まだ無い道のデータと、読めないデータは、volume に任せる", () => {
    document.body.innerHTML = `${ROOT}<turbo-frame></turbo-frame>`;
    fakeState({ bad: 1 });
    const next = document.createElement("turbo-frame");
    next.innerHTML = `${seed(1, "a", "missing")}<wcs-state mount="bad" json="{"></wcs-state>`;
    fire("turbo:before-frame-render", { newFrame: next }, frame());
    expect(next.querySelectorAll("wcs-state").length).toBe(2);
  });

  it("外の要素を渡したときに場所を譲ったテンプレートは、渡さない。値の無い道のデータは volume に任せる", () => {
    document.body.innerHTML = `${ROOT}<turbo-frame></turbo-frame>`;
    const binder = fakeState({});
    binder.bind.mockImplementation((el: Element) => el.querySelector("template")?.remove());
    const next = document.createElement("turbo-frame");
    next.innerHTML = `${seed(1, "s", "none")}<ul><template data-wcs="for: a"></template></ul>`;
    fire("turbo:before-frame-render", { newFrame: next }, frame());
    expect(next.querySelector("wcs-state")).not.toBeNull();
    frame().replaceChildren(...next.childNodes);
    fire("turbo:frame-render", {}, frame());
    expect(binder.bind).toHaveBeenCalledTimes(1);
  });

  it("morph の Frame では手放さない", () => {
    document.body.innerHTML = `${ROOT}<turbo-frame><p></p></turbo-frame>`;
    const binder = fakeState({});
    fire("turbo:before-frame-render", { newFrame: document.createElement("turbo-frame"), renderMethod: "morph" }, frame());
    expect(binder.release).not.toHaveBeenCalled();
  });

  it("@wcstack/state がまだ無くても、何も起こさない", () => {
    document.body.innerHTML = `${ROOT}<turbo-frame><p data-wcs="textContent: a"></p></turbo-frame>`;
    const next = document.createElement("turbo-frame");
    next.innerHTML = `${seed(1)}<p data-wcs="textContent: a"></p>`;
    fire("turbo:before-frame-render", { newFrame: next }, frame());
    frame().replaceChildren(...next.childNodes);
    expect(() => fire("turbo:frame-render", {}, frame())).not.toThrow();
  });
});

describe("Stream", () => {
  async function stream(action: string, props: Record<string, any> = {}, html: string | null = `<b data-wcs="textContent: a"></b>`) {
    const el = document.createElement("turbo-stream") as any;
    const template = document.createElement("template");
    if (html !== null) { template.innerHTML = html; el.append(template); }
    for (const [name, value] of Object.entries({ action, templateElement: template, ...props })) Object.defineProperty(el, name, { value });
    const render = vi.fn(async () => { document.body.append(template.content.cloneNode(true)); });
    const event = fire("turbo:before-stream-render", { render });
    await event.detail.render(el);
    return render;
  }

  it.each([
    ["replace", "targetElements"], ["remove", "targetElements"], ["append", "duplicateChildren"], ["prepend", "duplicateChildren"],
    ["before", "duplicateSiblings"], ["after", "duplicateSiblings"],
  ])("%s: 出ていく要素を手放し、入った要素を渡す", async (action, from) => {
    document.body.innerHTML = `${ROOT}<p></p>`;
    const binder = fakeState({});
    const p = document.querySelector("p")!;
    const render = await stream(action, { [from]: [p] });
    expect(render).toHaveBeenCalledTimes(1);
    expect(binder.release.mock.calls).toEqual([[p]]);
    expect(binder.bind.mock.calls.map(([el]) => el)).toEqual([document.querySelector("b")]);
  });

  it("update は子を手放し、知らない動作では手放さない。refresh のように template が無くてもよい", async () => {
    document.body.innerHTML = `${ROOT}<p><i></i></p>`;
    const binder = fakeState({});
    await stream("update", { targetElements: [document.querySelector("p")] });
    expect(binder.release.mock.calls).toEqual([[document.querySelector("i")]]);
    await stream("refresh", {}, null);
    expect(binder.release).toHaveBeenCalledTimes(1);
  });

  it("method=morph では手放さない", async () => {
    document.body.innerHTML = `${ROOT}<p></p>`;
    const binder = fakeState({});
    const el = document.createElement("turbo-stream");
    el.setAttribute("method", "morph");
    const event = fire("turbo:before-stream-render", { render: async () => {} });
    await event.detail.render(el);
    expect(binder.release).not.toHaveBeenCalled();
  });
});

describe("morph", () => {
  const el = (html: string): Element => { const d = document.createElement("div"); d.innerHTML = html; document.body.append(d); return d.firstElementChild!; };
  const element = (now: string, next?: string) => fire("turbo:before-morph-element", { newElement: next === undefined ? undefined : el(next) }, el(now)).defaultPrevented;
  const attribute = (now: string, attributeName: string) => fire("turbo:before-morph-attribute", { attributeName }, el(now)).defaultPrevented;

  it.each<[string, string, string | undefined, boolean]>([
    ["状態の要素は残す", "<wcs-state></wcs-state>", undefined, true],
    ["for: のある入れ物", "<ul><!--wcs-for--></ul>", `<ul><template data-wcs="for: a"></template></ul>`, true],
    ["{{ }} のある要素", "<p>1</p>", "<p>{{ a }}</p>", true],
    ["textContent: の要素", `<p data-wcs="textContent: a">1</p>`, `<p data-wcs="textContent: a"></p>`, true],
    ["属性だけを束縛した要素の中", `<form data-wcs="onsubmit: go">1</form>`, "<form>2</form>", false],
    ["束縛の無い要素", "<p>1</p>", "<p>2<template></template></p>", false],
  ])("要素: %s", (_name, now, next, prevented) => {
    expect(element(now, next)).toBe(prevented);
  });

  it("出ていく要素を手放す", () => {
    const binder = fakeState({});
    expect(element("<p>1</p>")).toBe(false);
    expect(binder.release).toHaveBeenCalledTimes(1);
  });

  it.each<[string, string, string, boolean]>([
    ["class. の class", `<p data-wcs="class.on: a"></p>`, "class", true],
    ["className の class", `<p data-wcs="className: a"></p>`, "class", true],
    ["attr. の名前", `<p data-wcs="attr.data-x: a"></p>`, "data-x", true],
    ["修飾子の付いた value", `<input data-wcs="value#init=none: a; disabled: b">`, "value", true],
    ["checkbox: の checked", `<input type="checkbox" value="1" data-wcs="checkbox|int: a">`, "checked", true],
    ["入力フィルタの付いた value", `<input data-wcs="value|trim: a">`, "value", true],
    ["radio: の checked", `<input type="radio" value="1" data-wcs="radio: a">`, "checked", true],
    ["valueAsNumber の value", `<input type="number" data-wcs="valueAsNumber: a">`, "value", true],
    ["スプレッド", `<p data-wcs="...: a"></p>`, "title", true],
    ["束縛していない属性", `<p data-wcs="class.on: a"></p>`, "title", false],
    ["束縛の無い要素", "<p></p>", "class", false],
    ["渡す前の印", "<p>1</p>", "data-wcs-new", true],
  ])("属性: %s", (_name, now, name, prevented) => {
    expect(attribute(now, name)).toBe(prevented);
  });

  it("morph が作ったばかりの空の要素には、すべての属性が付く", () => {
    const made = el("<p></p>");
    fire("turbo:before-morph-element", { newElement: el(`<p data-wcs="title: a">{{ a }}</p>`) }, made);
    made.setAttribute("data-wcs", "title: a");
    for (const attributeName of ["data-wcs-new", "title"]) expect(fire("turbo:before-morph-attribute", { attributeName }, made).defaultPrevented).toBe(false);
  });

  it("ページの更新: サーバーが変えた所だけを状態に書き、入った要素を渡す", () => {
    visit(`${seed({ a: 1, b: 1 })}${ROOT}`);
    const data = { cart: { a: 5, b: 1 }, bad: 1 } as any;
    const binder = fakeState(data);
    const next = body(`${seed({ a: 1, b: 2 })}${seed(1, "m", "missing")}<wcs-state mount="bad" json="{"></wcs-state>${ROOT}<p data-wcs="textContent: cart.b"></p>`);
    fire("turbo:before-render", { newBody: next, renderMethod: "morph" });
    expect(data.cart).toEqual({ a: 5, b: 2 });
    document.body.append(next.querySelector("p")!);
    fire("turbo:render");
    expect(binder.bind).toHaveBeenCalledTimes(1);
    // 次の更新は、今の値ではなく、いま届いたデータと比べる
    fire("turbo:before-render", { newBody: body(`${seed({ a: 1, b: 2 })}${ROOT}`), renderMethod: "morph" });
    expect(data.cart).toEqual({ a: 5, b: 2 });
  });

  it("ページの更新: @wcstack/server の写しは入れない（中のテンプレートが、もう 1 つの一覧を描く）", () => {
    visit(`${seed({ a: 1 })}${ROOT}`);
    fakeState({ cart: { a: 1 } });
    const next = body(`${seed({ a: 2 })}<wcs-ssr><template data-wcs="for: cart.a"></template></wcs-ssr>${ROOT}`);
    fire("turbo:before-render", { newBody: next, renderMethod: "morph" });
    expect(next.querySelector("wcs-ssr")).toBeNull();
  });

  it("前のページが分からなければ、サーバーの値にする", () => {
    visit("<p></p>");
    document.body.innerHTML = ROOT;
    const data = { cart: { a: 5 } } as any;
    fakeState(data);
    fire("turbo:before-render", { newBody: body(`${seed({ a: 1 })}${ROOT}`), renderMethod: "morph" });
    expect(data.cart).toEqual({ a: 1 });
  });
});
