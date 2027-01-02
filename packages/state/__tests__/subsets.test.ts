/**
 * list-keys の後付けの `$subsets` と `$indexOf`: 部分集合と宣言した一覧の行から、キーで元の一覧の行を読み書きする。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { getBindingsReady } from "../src/index";
import { createHeadlessState } from "../src/headless";
import "../src/auto";
const flush = () => new Promise((r) => setTimeout(r, 0));
let n = 0;
async function host(html: string, state: any) {
  const h = document.createElement("x-sub" + n++); const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any; el.setInitialState(state); document.body.appendChild(h);
  await el.connectedCallbackPromise; await getBindingsReady(root); await flush();
  const txt = (q = "li") => [...root.querySelectorAll(q)].map((x) => x.textContent!.trim());
  return { root, el, txt, write: async (fn: any) => { el.createState("writable", fn); await flush(); }, read: (fn: any) => { let v: any; el.createState("readonly", (s: any) => { v = fn(s); }); return v; } };
}
const mix = (...os: any[]) => Object.defineProperties({}, Object.assign({}, ...os.map(Object.getOwnPropertyDescriptors))) as any;
const items = () => [{ id: 1, name: "a", price: 1, on: false }, { id: 2, name: "b", price: 2, on: true }, { id: 3, name: "c", price: 3, on: true }];
const base = (ev: any = {}) => mix({
  items: items(),
  $subsets: { items: ["filtered"] }, $listKeys: { items: "id", filtered: "id" },
  get "items.*.total"() { ev.total = (ev.total ?? 0) + 1; return this["items.*.price"] * 10; },
  get filtered() { return this.items.filter((x: any) => x.on); },
});
const tpl = (x: string, l = "filtered") => `<template data-wcs="for: ${l}"><li>{{ ${x} }}</li></template>`;
let warn: any, err: any;
beforeAll(() => { warn = vi.spyOn(console, "warn"); err = vi.spyOn(console, "error"); });

describe("$subsets", () => {
  it("部分集合の行の getter と setter が、元の行を読み書きする", async () => {
    const h = await host(tpl(".name") + tpl(".name", "items").replace(/li>/g, "b>"), mix(base(), {
      get "filtered.*.name"() { return this["items.*.name"]; },
      set "filtered.*.name"(v: any) { this["items.*.name"] = v; },
    }));
    expect(h.txt()).toEqual(["b", "c"]);
    await h.write((s: any) => { s["filtered.0.name"] = "B"; });
    expect(h.txt()).toEqual(["B", "c"]); expect(h.txt("b")).toEqual(["a", "B", "c"]);
    await h.write((s: any) => { s["items.2.name"] = "C"; });
    expect(h.txt()).toEqual(["B", "C"]);
    expect(warn).not.toHaveBeenCalled(); expect(err).not.toHaveBeenCalled();
  });
  it("元の行の getter・元の添字・メンバーの変化・並べ替え", async () => {
    const h = await host(tpl(".t"), mix(base(), {
      get "filtered.*.t"() { return `${this.$1}/${this["items.*.$1"]}:${this["items.*.total"]}`; },
    }));
    expect(h.txt()).toEqual(["0/1:20", "1/2:30"]);
    await h.write((s: any) => { s["items.2.price"] = 9; });
    expect(h.txt()).toEqual(["0/1:20", "1/2:90"]);
    await h.write((s: any) => { s.items = s.items.toReversed(); });
    expect(h.txt()).toEqual(["0/0:90", "1/1:20"]);
    await h.write((s: any) => { s.$setAll("items.*.on", [], true); s.$postUpdate("items"); });
    expect(h.txt()).toEqual(["0/0:90", "1/1:20", "2/2:10"]);
    await h.write((s: any) => { s.items = s.items.slice(1); });
    expect(h.txt()).toEqual(["0/0:20", "1/1:10"]);
  });
  it("1 行の書き込みで評価し直すのは、その行の分だけ", async () => {
    let c = 0;
    const h = await host(tpl(".t"), mix(base(), { items: Array.from({ length: 100 }, (_, i) => ({ id: i, price: i, on: true })),
      get "filtered.*.t"() { c++; return this["items.*.total"]; } }));
    expect(c).toBe(100); c = 0;
    await h.write((s: any) => { s["items.7.price"] = 1000; });
    expect(h.txt()[7]).toBe("10000"); expect(c).toBe(1);
  });
  it("写し（map）でもキーで元の行へ。取り直し（新しいオブジェクト）でも", async () => {
    const h = await host(`<template data-wcs="for: view"><li><input data-wcs="value: .price"><b>{{ .t }}</b></li></template>`, mix(base(), {
      $subsets: { items: ["view"] }, $listKeys: { items: "id" },
      get view() { return this.items.filter((x: any) => x.on).map((x: any) => ({ id: x.id, label: x.name })); },
      get "view.*.t"() { return this["items.*.total"]; },
      get "view.*.price"() { return this["items.*.price"]; },
      set "view.*.price"(v: any) { this["items.*.price"] = Number(v); },
    }));
    expect(h.txt("b")).toEqual(["20", "30"]);
    const i = h.root.querySelectorAll("input")[1] as HTMLInputElement; i.value = "5"; i.dispatchEvent(new Event("input", { bubbles: true })); await flush();
    expect(h.txt("b")).toEqual(["20", "50"]); expect(h.read((s: any) => s["items.2.price"])).toBe(5);
    await h.write((s: any) => { s.items = items().reverse(); });
    expect(h.txt("b")).toEqual(["30", "20"]);
  });
  it("部分集合の部分集合、行の中の一覧、$getAll", async () => {
    const h = await host(tpl(".x", "top") + `<template data-wcs="for: filtered"><template data-wcs="for: .tags"><i>{{ .x }}</i></template></template>`, mix(base(), {
      items: items().map((x) => ({ ...x, tags: [{ v: x.id }, { v: x.id * 2 }] })),
      $subsets: { items: ["filtered"], filtered: ["top"] }, $listKeys: { items: "id", filtered: "id", top: "id" },
      get top() { return this.filtered.slice(-1); },
      get "items.*.sum"() { return this.$getAll("items.*.tags.*.v").join("+"); },
      get "top.*.x"() { return this["items.*.sum"] + "|" + this.$getAll("items.*.tags.*.v").join(","); },
      get "items.*.tags.*.up"() { return this["items.*.name"] + this["items.*.tags.*.v"]; },
      get "filtered.*.tags.*.x"() { return this["items.*.tags.*.up"]; },
    }));
    expect(h.txt()).toEqual(["3+6|3,6"]); expect(h.txt("i")).toEqual(["b2", "b4", "c3", "c6"]);
    await h.write((s: any) => { s["items.2.tags.1.v"] = 7; });
    expect(h.txt()).toEqual(["3+7|3,7"]); expect(h.txt("i")).toEqual(["b2", "b4", "c3", "c7"]);
  });
  it("かんばん: 列の中の部分集合（深さ 2）から深さ 1 の元へ、メソッドからも", async () => {
    const h = await host(`<template data-wcs="for: columns"><ul><template data-wcs="for: .cards"><li><button data-wcs="onclick: done">{{ .t }}</button></li></template></ul></template>`, {
      cards: [{ id: 1, s: "todo" }, { id: 2, s: "todo" }, { id: 3, s: "done" }],
      $subsets: { cards: ["columns.*.cards"] }, $listKeys: { cards: "id", "columns.*.cards": "id" },
      get columns() { return ["todo", "done"].map((s) => ({ id: s, cards: this.cards.filter((c: any) => c.s === s) })); },
      get "cards.*.label"() { return `#${this["cards.*.id"]}@${this.$1}`; },
      get "columns.*.cards.*.t"() { return this["cards.*.label"]; },
      done() { this["cards.*.s"] = "done"; this.$postUpdate("cards"); },
    });
    expect(h.txt("ul").map((x) => x.replace(/\s+/g, " "))).toEqual(["#1@0#2@1", "#3@2"]);
    (h.root.querySelectorAll("button")[1] as HTMLElement).click(); await flush();
    expect(h.txt("ul")).toEqual(["#1@0", "#2@1#3@2"]);
  });
  it("キーの書き換え・重複・元にない行・自分自身", async () => {
    const st = () => mix(base(), { get "filtered.*.t"() { return this["items.*.total"]; } });
    const h = await host(tpl(".t"), st());
    await h.write((s: any) => { s["items.1.id"] = 20; });
    expect(h.txt()).toEqual(["20", "30"]);
    await h.write((s: any) => { s["items.1.price"] = 4; });
    expect(h.txt()).toEqual(["40", "30"]);
    const o = await host(tpl(".t"), mix(st(), { get filtered() { return [{ id: 99 }]; } }));
    expect(o.txt()).toEqual([""]);
    err.mockImplementation(() => {}); err.mockClear();
    await host(tpl(".t"), mix(st(), { items: [{ id: 1, on: true }, { id: 1, on: true }] }));
    expect(err.mock.calls.flat().map(String).join()).toContain("duplicate key 1");
    });
  it("ランダムな書き込みのあとの画面は、同じデータから描き直した画面と同じ", async () => {
    let seed = 7; const rnd = (k: number) => (seed = (seed * 48271) % 2147483647) % k;
    const mk = (it: any[]) => mix(base(), { items: it, $subsets: { items: ["filtered"], filtered: ["top"] }, $listKeys: { items: "id", filtered: "id", top: "id" },
      get top() { return this.filtered.filter((_: any, i: number) => i % 2 === 0).map((x: any) => ({ id: x.id })); },
      get "filtered.*.t"() { return this["items.*.$1"] + ":" + this["items.*.total"]; },
      get "top.*.t"() { return this["filtered.*.t"] + "/" + this["items.*.name"]; },
      set "top.*.p"(v: any) { this["items.*.price"] = v; } });
    const html = tpl(".t") + tpl(".t", "top").replace(/li>/g, "b>");
    for (let run = 0; run < 60; run++) {
      let id = 100; const h = await host(html, mk(items()));
      for (let k = 0; k < 8; k++) {
        await h.write((s: any) => { for (let j = rnd(2); j >= 0; j--) { const m = s.items.length, i = m ? rnd(m) : 0; switch (rnd(8)) {
          case 0: s.items = s.items.toReversed(); break;
          case 1: s.items = [...s.items, { id: id++, name: "n" + id, price: rnd(9), on: rnd(2) === 0 }]; break;
          case 2: if (m) s.items = s.items.toSpliced(i, 1); break;
          case 3: if (m) s[`items.${i}.price`] = rnd(99); break;
          case 4: if (m) { s[`items.${i}.on`] = rnd(2) === 0; s.$postUpdate("items"); } break;
          case 5: s.items = structuredClone(s.items); break;
          case 6: if (m) s[`items.${i}`] = { id: id++, name: "r" + id, price: 1, on: true }; s.$postUpdate("items"); break;
          case 7: if (s.top.length) s["top.0.p"] = rnd(99); break;
        } } });
        // (行の中の on / id の書き込みで受け取る側が評価し直されない既知の境界をそろえる)
        const fresh = await host(html, mk(structuredClone(h.read((s: any) => s.items))));
        expect([h.txt(), h.txt("b")]).toEqual([fresh.txt(), fresh.txt("b")]);
        fresh.root.host.remove();
      }
      h.root.host.remove();
    }
  }, 60000);
});

describe("$indexOf: 元の一覧での添字", () => {
  const del = (e: any) => mix(base(), { remove() { const i = this.$indexOf("items.*"); e.i = i; this.items = this.items.toSpliced(i, 1); } });
  const btn = (l: string) => `<template data-wcs="for: ${l}"><li><button data-wcs="onclick: remove">{{ .name }}</button></li></template>`;
  it("同じメソッドで、部分集合の行からも元の行からも消せる", async () => {
    const e: any = {};
    const h = await host(btn("filtered") + btn("items").replace(/li>/g, "b>"), del(e));
    (h.root.querySelectorAll("li button")[1] as HTMLElement).click(); await flush();
    expect(e.i).toBe(2); expect(h.txt()).toEqual(["b"]); expect(h.txt("b")).toEqual(["a", "b"]);
    (h.root.querySelectorAll("b button")[0] as HTMLElement).click(); await flush();
    expect(e.i).toBe(0); expect(h.txt()).toEqual(["b"]); expect(h.txt("b")).toEqual(["b"]);
  });
  it("await のあとでは行が無いので失敗し、何も消さない", async () => {
    let caught: any;
    const h = await host(btn("filtered"), mix(base(), { async remove() { await null; try { this.items = this.items.toSpliced(this.$indexOf("items.*"), 1); } catch (x) { caught = x; } } }));
    (h.root.querySelector("button") as HTMLElement).click(); await flush();
    expect(String(caught)).toContain("no row"); expect(h.txt()).toEqual(["b", "c"]);
  });
  it("入れ子の一覧、getter の中（動いたら追う）", async () => {
    const h = await host(`<template data-wcs="for: gs"><ul><template data-wcs="for: .open"><li><button data-wcs="onclick: rm">{{ .n }}</button></li></template></ul></template>`, {
      gs: [0, 1].map((g) => ({ id: g, xs: [1, 2, 3].map((i) => ({ id: g * 10 + i })) })),
      $subsets: { "gs.*.xs": ["gs.*.open"] }, $listKeys: { "gs.*.xs": "id" },
      get "gs.*.open"() { return this["gs.*.xs"].filter((x: any) => x.id % 10 !== 2); },
      get "gs.*.open.*.n"() { return this.$indexOf("gs.*.xs.*"); },
      rm() { this["gs.*.xs"] = this["gs.*.xs"].toSpliced(this.$indexOf("gs.*.xs.*"), 1); },
    });
    expect(h.txt("ul")).toEqual(["02", "02"]);
    (h.root.querySelectorAll("button")[2] as HTMLElement).click(); await flush();
    expect(h.txt("ul")).toEqual(["02", "1"]);
  });
  it("行の外と、行でないパスは失敗する", async () => {
    const h = await host(btn("filtered"), del({}));
    expect(() => h.read((s: any) => s.$indexOf("items.*"))).toThrow("no row");
    expect(() => h.read((s: any) => s.$indexOf("items"))).toThrow("name a row");
  });
});

describe("$subsets: 宣言", () => {
  const ok = () => mix(base(), { get "filtered.*.t"() { return this["items.*.total"]; } });
  /** 読み込みで失敗した文。 */
  async function refused(state: any): Promise<string> {
    err.mockImplementation(() => {}); err.mockClear();
    const h = document.createElement("x-sub" + n++);
    h.attachShadow({ mode: "open" }).innerHTML = "<wcs-state></wcs-state>";
    const el = h.shadowRoot!.querySelector("wcs-state") as any;
    el.setInitialState(state); document.body.appendChild(h);
    const said = await el.connectedCallbackPromise.then(() => "", (x: unknown) => String(x));
    await flush();
    return said + err.mock.calls.flat().map(String).join();
  }
  it("形の誤り、キーの無い元、自分自身の部分集合は、読み込みで失敗する", async () => {
    for (const d of [null, [], "items", { items: "filtered" }, { items: [1] }]) expect(await refused(mix(ok(), { $subsets: d }))).toContain("$subsets must be an object");
    expect(await refused(mix(ok(), { $listKeys: { filtered: "id" } }))).toContain('$subsets "items" needs $listKeys "items"');
    expect(await refused(mix(ok(), { $listKeys: undefined }))).toContain('$subsets "items" needs $listKeys "items"');
    expect(await refused(mix(ok(), { $listKeys: { items: "id", filtered: "id" }, $subsets: { items: ["filtered"], filtered: ["items"] } }))).toContain("is declared a subset of itself");
  });
  it("getter の一覧を $listKeys に挙げても、部分集合なら何も言わない。ほかの getter には今までどおり言う", async () => {
    warn.mockClear();
    await host(tpl(".t"), ok());
    expect(warn).not.toHaveBeenCalled();
    warn.mockImplementation(() => {});
    await host(tpl(".t"), mix(ok(), { $listKeys: { items: "id", other: "id" }, get other() { return []; } }));
    expect(String(warn.mock.calls[0]?.[0])).toContain("[wcs/list-keys-getter]");
    warn.mockClear();
  });
  it("元に無い行は、対ごとに 1 回だけ言う。一覧を読み直す前の、消えた行には言わない", async () => {
    warn.mockImplementation(() => {}); warn.mockClear();
    const h = await host(tpl(".t"), mix(ok(), { get filtered() { return [{ id: 99 }, { id: 98 }]; } }));
    expect(h.txt()).toEqual(["", ""]);
    const said = warn.mock.calls.map((c: any) => String(c[0]));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('[wcs/subset-row-missing] "filtered" is declared a subset of "items"');
    warn.mockClear();
    const g = await host(`<template data-wcs="for: filtered"><li><button data-wcs="onclick: go">{{ .t }}</button></li></template>`, mix(ok(), {
      go() { this.items = []; this.seen = this["items.*.total"]; }, seen: 0 }));
    (g.root.querySelector("button") as HTMLElement).click(); await flush();
    expect(g.read((s: any) => s.seen)).toBe(undefined); expect(g.txt()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });
  it("キーだけの一覧（関数のキー）も部分集合になる。空の値の行は元を持たない", async () => {
    warn.mockImplementation(() => {});
    const h = await host(tpl(".t", "picked"), mix(base(), { picked: [3, null, 1], $subsets: { items: ["picked"] }, $listKeys: { items: "id", picked: (x: any) => x },
      get "picked.*.t"() { return this["items.*.name"]; } }));
    expect(h.txt()).toEqual(["c", "", "a"]);
    warn.mockClear();
  });
  it("元の行にキーが無ければ失敗する", async () => {
    err.mockImplementation(() => {}); err.mockClear();
    await host(tpl(".t"), mix(ok(), { items: [{ on: true }] }));
    expect(err.mock.calls.flat().map(String).join()).toContain("a row has no key");
    err.mockClear();
  });
  it("2 つの一覧の部分集合", async () => {
    const h = await host(tpl(".t", "both"), { a: [{ id: 1, n: "x" }, { id: 2, n: "y" }], b: [{ no: 2, m: "q" }, { no: 1, m: "p" }],
      $subsets: { a: ["both"], b: ["both"] }, $listKeys: { a: "id", b: "no", both: "id" },
      get both() { return this.a.slice(1); }, get "both.*.t"() { return this["a.*.n"] + this["b.*.m"]; } } as any);
    expect(h.txt()).toEqual(["yq"]);
    await h.write((s: any) => { s["b.0.m"] = "Q"; });
    expect(h.txt()).toEqual(["yQ"]);
  });
  it("写しの側の行は、元のキーが変わると元の行を失い、戻ると取り戻す", async () => {
    warn.mockImplementation(() => {});
    const h = await host(tpl(".t", "view"), mix(base(), { view: [{ id: 2 }], $subsets: { items: ["view"] }, $listKeys: { items: "id" }, get "view.*.t"() { return this["items.*.name"]; } }));
    expect(h.txt()).toEqual(["b"]);
    await h.write((s: any) => { s["items.1.id"] = 7; });
    expect(h.txt()).toEqual([""]);
    await h.write((s: any) => { s.items[1].id = 2; s.$postUpdate("items"); });
    expect(h.txt()).toEqual(["b"]);
    warn.mockClear();
  });
  it("再設定: 新しい宣言に従い、宣言の無い state では元の行に届かない", async () => {
    const h = await host(tpl(".t"), ok());
    h.el.setInitialState(mix(ok(), { items: [{ id: 5, price: 5, on: true }] })); await flush();
    expect(h.txt()).toEqual(["50"]);
    await h.write((s: any) => { s["items.0.price"] = 6; });
    expect(h.txt()).toEqual(["60"]);
    h.el.setInitialState(mix(ok(), { $subsets: undefined })); await flush();
    expect(h.txt()).toEqual(["", ""]);
    await h.write((s: any) => { s["items.1.price"] = 6; });
    expect(h.txt()).toEqual(["", ""]);
  });
  it("ボリュームの宣言は、置いた場所からの相対", async () => {
    const h = document.createElement("x-sub" + n++);
    h.attachShadow({ mode: "open" }).innerHTML = `<wcs-state></wcs-state><wcs-state mount="cart"></wcs-state>${tpl(".t", "cart.filtered")}`;
    const [a, b] = h.shadowRoot!.querySelectorAll("wcs-state") as any;
    a.setInitialState({}); b.setInitialState(ok());
    document.body.appendChild(h);
    for (let i = 0; i < 4; i++) await flush();
    const txt = () => [...h.shadowRoot!.querySelectorAll("li")].map((x) => x.textContent);
    expect(txt()).toEqual(["20", "30"]);
    a.createState("writable", (s: any) => { s["cart.items.1.price"] = 8; }); await flush();
    expect(txt()).toEqual(["80", "30"]);
  });
  it("部分集合の行のキーを書くと探し直し、見つからなかった行も、元のキーが合えば見つかる", async () => {
    const h = await host(tpl(".t", "view"), { items: items(), view: [{ id: 1 }, { id: 7 }], $listKeys: { items: "id" }, $subsets: { items: ["view"] },
      get "view.*.t"(): any { return (this as any)["items.*.name"]; } });
    expect(h.txt()).toEqual(["a", ""]);
    await h.write((s: any) => { s["view.0.id"] = 2; });
    expect(h.txt()).toEqual(["b", ""]);
    await h.write((s: any) => { s["items.2.id"] = 7; });
    expect(h.txt()).toEqual(["b", "c"]);
    warn.mockClear();
  });
  it("1 つの状態オブジェクトを 2 つの <wcs-state> に渡しても、それぞれで届く", async () => {
    const state = ok();
    const [a, b] = [await host(tpl(".t"), state), await host(tpl(".t"), state)];
    expect([a.txt(), b.txt()]).toEqual([["20", "30"], ["20", "30"]]);
    await a.write((s: any) => { s["items.1.price"] = 8; });
    await b.write((s: any) => { s["items.2.price"] = 9; });
    expect([a.txt()[0], b.txt()[1]]).toEqual(["80", "90"]);
  });
  it("ボリュームの中の $indexOf も、置いた場所からの相対", async () => {
    const h = document.createElement("x-sub" + n++);
    h.attachShadow({ mode: "open" }).innerHTML = `<wcs-state></wcs-state><wcs-state mount="cart"></wcs-state><template data-wcs="for: cart.filtered"><li data-wcs="textContent: .at; onclick: cart.remove"></li></template>`;
    const [a, b] = h.shadowRoot!.querySelectorAll("wcs-state") as any;
    a.setInitialState({});
    b.setInitialState(mix(base(), {
      get "filtered.*.at"() { return `${this["items.*.name"]}${this.$indexOf("items.*")}`; },
      remove() { this.items = this.items.toSpliced(this.$indexOf("items.*"), 1); },
    }));
    document.body.appendChild(h);
    for (let i = 0; i < 4; i++) await flush();
    const li = () => [...h.shadowRoot!.querySelectorAll("li")];
    expect(li().map((x) => x.textContent)).toEqual(["b1", "c2"]);
    li()[0].click(); await flush();
    expect(li().map((x) => x.textContent)).toEqual(["c1"]);
  });
  it.each([[false], [true]])("マウントしたコンポーネントの中の宣言（一覧がホストのもの: %s）", async (wired) => {
    const tag = `x-part-${n++}`;
    customElements.define(tag, class extends HTMLElement {
      state = ok();
      constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = `<wcs-state bind-component="state"></wcs-state>${tpl(".t")}`; }
    });
    const h = await host(`<${tag}${wired ? ` data-wcs="state.items: list"` : ""}></${tag}>`, { list: items().map((x) => ({ ...x, price: x.price + 1 })) });
    for (let i = 0; i < 4; i++) await flush();
    const part = h.root.querySelector(tag) as any;
    const txt = () => [...part.shadowRoot.querySelectorAll("li")].map((x: any) => x.textContent);
    expect(txt()).toEqual(wired ? ["30", "40"] : ["20", "30"]);
    if (wired) await h.write((s: any) => { s["list.1.price"] = 7; });
    else { part.shadowRoot.querySelector("wcs-state").createState("writable", (s: any) => { s["items.1.price"] = 7; }); await flush(); }
    await flush();
    expect(txt()).toEqual(["70", wired ? "40" : "30"]);
  });
  it("$watch は部分集合の行の getter を追い、ヘッドレスでも同じに動く", async () => {
    const seen: any[] = [];
    const h = await host("", mix(ok(), { $watch: { "filtered.*.t"(v: any) { seen.push(v); } } }));
    await h.write((s: any) => { s["items.1.price"] = 4; });
    expect(seen).toEqual([40]);
    const less = createHeadlessState(ok());
    less.write((s: any) => { s["items.1.price"] = 4; });
    expect(less.read((s: any) => [s["filtered.0.t"], s["filtered.1.t"]])).toEqual([40, 30]);
  });
});

// 壊しても気づかれなかった変異（mutation.yml）への試験
describe("$subsets: 細かい所", () => {
  /** 部分集合の行の getter が 1 つだけのページ。`view` は状態が持つ一覧。 */
  const view = (rows: any[], getters: any, more: any = {}) => mix({ items: items(), view: rows, $listKeys: { items: "id" }, $subsets: { items: ["view"] } }, more, getters);
  const name = { get "view.*.t"() { return (this as any)["items.*.name"]; } };
  const engineOf = (h: any) => h.el.engine;
  /** 途中の warn を受け取り、後の試験に残さない。 */
  const warned = () => { const out = warn.mock.calls.map((c: any) => String(c[0])); warn.mockClear(); return out; };

  it("宣言の一部だけが誤りでも、読み込みで失敗する", async () => {
    for (const d of [{ items: ["view"], others: "view" }, { items: ["view", 1] }]) {
      err.mockImplementation(() => {});
      const el = document.createElement("div"); el.attachShadow({ mode: "open" }).innerHTML = "<wcs-state></wcs-state>";
      const state = el.shadowRoot!.querySelector("wcs-state") as any;
      state.setInitialState(view([], name, { $subsets: d })); document.body.appendChild(el);
      await expect(state.connectedCallbackPromise).rejects.toThrow("$subsets must be an object");
    }
    await flush(); err.mockClear();
  });
  it("$subsets の無いページのエンジンには何も被せず、再設定を重ねても 1 回しか被せない", async () => {
    const plain = await host("", { items: items(), $listKeys: { items: "id" } });
    expect(Object.hasOwn(engineOf(plain), "resolve")).toBe(false);
    const h = await host(tpl(".t", "view"), view([{ id: 1 }], name));
    const { resolve } = engineOf(h);
    expect(Object.hasOwn(engineOf(h), "resolve")).toBe(true);
    h.el.setInitialState(view([{ id: 2 }], name)); await flush();
    expect(h.txt()).toEqual(["b"]);
    expect(engineOf(h).resolve).toBe(resolve);
  });
  it("null の行は、フィールド名のキーでも元を持たないだけ", async () => {
    warn.mockClear();
    const h = await host(tpl(".t", "view"), view([null, { id: 1 }], { get "view.*.t"() { return `[${(this as any)["items.*.name"]}]`; } }));
    expect(h.txt()).toEqual(["[undefined]", "[a]"]);
    expect(warned()).toEqual([expect.stringContaining("[wcs/subset-row-missing]")]);
  });
  it("元が行の中の一覧で、どの行のものか決まらないときも、無い行として言う", async () => {
    warn.mockClear();
    const h = await host(tpl(".t", "view"), { groups: [{ items: items() }], view: [{ id: 1 }], $listKeys: { "groups.*.items": "id" }, $subsets: { "groups.*.items": ["view"] },
      get "view.*.t"() { return `[${(this as any)["groups.*.items.*.name"]}]`; } });
    expect(h.txt()).toEqual(["[undefined]"]);
    expect(warned()).toEqual([expect.stringContaining('"view" is declared a subset of "groups.*.items"')]);
  });
  it("元に無い行は、一覧の組ごとに言う", async () => {
    warn.mockClear();
    await host(tpl(".t", "view") + tpl(".t", "other"), view([{ id: 8 }], name, { other: [{ id: 9 }], $subsets: { items: ["view", "other"] }, get "other.*.t"() { return (this as any)["items.*.name"]; } }));
    expect(warned().map((m: string) => /"(\w+)" is declared/.exec(m)![1]).sort()).toEqual(["other", "view"]);
  });
  it("元ごとにキーの違う 2 つの一覧の部分集合: どちらのキーを書いても探し直す", async () => {
    const h = await host(tpl(".t", "view"), { items: items(), people: [{ code: "x", n: "X" }, { code: "y", n: "Y" }], view: [{ id: 1, code: "x" }],
      $listKeys: { items: "id", people: "code" }, $subsets: { items: ["view"], people: ["view"] },
      get "view.*.t"() { return (this as any)["items.*.name"] + (this as any)["people.*.n"]; } });
    expect(h.txt()).toEqual(["aX"]);
    await h.write((s: any) => { s["view.0.id"] = 2; }); expect(h.txt()).toEqual(["bX"]);
    await h.write((s: any) => { s["view.0.code"] = "y"; }); expect(h.txt()).toEqual(["bY"]);
  });
  it("キーでないフィールドへの書き込みは、ほかのキー付きの一覧があっても、その行だけを評価し直す", async () => {
    let c = 0;
    const h = await host(tpl(".t", "view"), { items: items(), people: [{ code: "x" }], view: [{ id: 1, code: "x" }, { id: 2, code: "x" }, { id: 3, code: "x" }],
      $listKeys: { items: "id", people: "code" }, $subsets: { items: ["view"], people: ["view"] },
      get "view.*.t"() { c++; return (this as any)["items.*.name"]; } });
    c = 0; await h.write((s: any) => { s["items.1.name"] = "B"; });
    expect([h.txt(), c]).toEqual([["a", "B", "c"], 1]);
  });
  it("キーの表は、キーが変わらなければ作り直さない", async () => {
    let c = 0;
    const h = await host(tpl(".t", "view"), view([{ id: 1 }, { id: 2 }], name, { $listKeys: { items: (r: any) => { c++; return r.id; }, view: "id" } }));
    expect(c).toBe(3);
    await h.write((s: any) => { s["items.0.name"] = "A"; });
    expect(h.txt()).toEqual(["A", "b"]);
    expect(c).toBe(4); // 書いた行のキーが変わっていないかを見る 1 回だけ
  });
  it("元の一覧が getter のとき、ほかの値で行が入れ替わっても新しい行に届く", async () => {
    const h = await host(tpl(".t", "view"), { all: items(), min: 2, view: [{ id: 1 }, { id: 3 }], $listKeys: { found: "id" }, $subsets: { found: ["view"] },
      get found() { return (this as any).all.filter((x: any) => x.price >= (this as any).min).map((x: any) => ({ id: x.id, name: x.name + (this as any).min })); },
      get "view.*.t"() { return (this as any)["found.*.name"] + (this as any)["found.*.$1"]; } });
    warned();
    expect(h.txt()[1]).toBe("c21");
    await h.write((s: any) => { s.min = 1; });
    expect(h.txt()).toEqual(["a10", "c12"]);
  });
  it("元の行が消え、戻ると、状態が持つ部分集合の行も追う", async () => {
    warn.mockClear();
    const h = await host(tpl(".t", "view"), view([{ id: 2 }], name));
    await h.write((s: any) => { s.items = s.items.filter((x: any) => x.id !== 2); });
    expect(h.txt()).toEqual([""]);
    await h.write((s: any) => { s.items = [...s.items, { id: 2, name: "B" }]; });
    expect(h.txt()).toEqual(["B"]);
    warned();
  });
  it("元の行の中の一覧を丸ごと書いても、合計が追う", async () => {
    const h = await host(tpl(".t", "view"), view([{ id: 2 }], { get "view.*.t"() { return (this as any).$getAll("items.*.tags.*.v").join("+"); } }, { items: items().map((x) => ({ ...x, tags: [{ v: x.price }] })) }));
    expect(h.txt()).toEqual(["2"]);
    await h.write((s: any) => { s["items.1.tags"] = [{ v: 5 }, { v: 6 }]; });
    expect(h.txt()).toEqual(["5+6"]);
  });
  it("元の行の中の一覧の 1 行を読む getter も、一覧を丸ごと書くと追う", async () => {
    const h = await host(tpl(".t", "view"), view([{ id: 2 }], { get "view.*.t"() { return (this as any)["items.*.tags.0.v"]; } }, { items: items().map((x) => ({ ...x, tags: [{ v: x.price }] })) }));
    expect(h.txt()).toEqual(["2"]);
    await h.write((s: any) => { s["items.1.tags"] = [{ v: 5 }]; });
    expect(h.txt()).toEqual(["5"]);
  });
  it("行の中の一覧どうしの部分集合も、元の一覧を丸ごと書くと追う", async () => {
    warn.mockClear();
    const h = await host(`<template data-wcs="for: items"><template data-wcs="for: .picked"><li>{{ .t }}</li></template></template>`, {
      items: [{ tags: [{ id: 1, v: "a" }, { id: 2, v: "b" }], picked: [{ id: 2 }] }], $listKeys: { "items.*.tags": "id" }, $subsets: { "items.*.tags": ["items.*.picked"] },
      get "items.*.picked.*.t"() { return (this as any)["items.*.tags.*.v"]; } });
    expect(h.txt()).toEqual(["b"]);
    await h.write((s: any) => { s["items.0.tags"] = [{ id: 1, v: "a" }]; });
    expect(h.txt()).toEqual([""]);
    warned();
  });
  it("同じ元のフィールドを読む 2 つの getter が、どちらも追う", async () => {
    const h = await host(tpl(".t", "view") + tpl(".u", "view"), view([{ id: 1 }], mix(name, { get "view.*.u"() { return (this as any)["items.*.name"] + "!"; } })));
    await h.write((s: any) => { s["items.0.name"] = "A"; });
    expect(h.txt()).toEqual(["A", "A!"]);
  });
  it("行の中の一覧は、名前か配列が違えば位置で対応させない", async () => {
    const inner = `<template data-wcs="for: view"><template data-wcs="for: .tags"><li>{{ .t }}</li></template><template data-wcs="for: .labels"><b>{{ .t }}</b></template></template>`;
    const read = (s: any) => `[${s["items.*.tags.*.v"]}]`;
    const st = (copy: (x: any) => any) => mix({ items: [{ id: 1, tags: [{ v: 1 }, { v: 2 }] }], $listKeys: { items: "id" }, $subsets: { items: ["view"] },
      get view() { return (this as any).items.map((x: any) => ({ id: x.id, ...copy(x) })); },
      get "view.*.tags.*.t"() { return read(this); }, get "view.*.labels.*.t"() { return read(this); } });
    expect((await host(inner, st((x) => ({ tags: x.tags })))).txt()).toEqual(["[1]", "[2]"]);
    expect((await host(inner, st((x) => ({ tags: x.tags.toReversed() })))).txt()).toEqual(["[undefined]", "[undefined]"]);
    expect((await host(inner, st((x) => ({ labels: x.tags })))).txt("b")).toEqual(["[undefined]", "[undefined]"]);
  });
  it("$getAll のあとも、行は部分集合の行のまま", async () => {
    const h = await host(tpl(".t", "view"), view([{ id: 2 }], { get "view.*.t"() { const n = (this as any).$getAll("items.*.tags.*.v").length; return `${n}:${(this as any).$1}`; } }, { items: items().map((x) => ({ ...x, tags: [] })) }));
    expect(h.txt()).toEqual(["0:0"]);
  });
  it("メソッドが読んだだけのパスは、エンジンに留め置かない", async () => {
    const h = await host(`<template data-wcs="for: view"><button data-wcs="onclick: peek"></button></template>`, view([{ id: 2 }], name, { seen: null as any, peek() { (this as any).seen = [(this as any)["items.*.extra"], (this as any).$indexOf("items.*")]; } }));
    (h.root.querySelector("button") as HTMLElement).click(); await flush();
    expect(h.read((s: any) => s.seen)).toEqual([undefined, 1]);
    expect(engineOf(h).pattern("items.*.extra", true).pinned).toBe(false);
    expect(() => h.read((s: any) => s.$indexOf("nope.*"))).toThrow();
    expect(engineOf(h).pattern("nope.*", true).pinned).toBe(false);
  });
});

describe("$subsets: ボリューム", () => {
  const page = async (root: any, volume: any, html: string) => {
    const h = document.createElement("x-sub" + n++);
    h.attachShadow({ mode: "open" }).innerHTML = `<wcs-state></wcs-state><wcs-state mount="cart"></wcs-state>${html}`;
    const [a, b] = h.shadowRoot!.querySelectorAll("wcs-state") as any;
    a.setInitialState(root); b.setInitialState(volume);
    document.body.appendChild(h);
    for (let i = 0; i < 4; i++) await flush();
    return { a, txt: (q = "li") => [...h.shadowRoot!.querySelectorAll(q)].map((x) => x.textContent), click: async (q: string) => { (h.shadowRoot!.querySelector(q) as HTMLElement).click(); await flush(); } };
  };
  it("根とボリュームの両方の宣言が働く", async () => {
    const ok = () => mix(base(), { get "filtered.*.t"() { return this["items.*.total"]; } });
    const h = await page(ok(), ok(), tpl(".t") + tpl(".t", "cart.filtered").replace(/li>/g, "b>"));
    expect([h.txt(), h.txt("b")]).toEqual([["20", "30"], ["20", "30"]]);
    h.a.createState("writable", (s: any) => { s["items.1.price"] = 7; s["cart.items.2.price"] = 8; }); await flush();
    expect([h.txt(), h.txt("b")]).toEqual([["70", "30"], ["20", "80"]]);
  });
  it("パスを受け取る API は、どれも置いた場所からの相対", async () => {
    let c = 0;
    const h = await page({ items: [{ id: 0, n: 0 }], sel: 9 }, {
      items: [{ id: 1, n: 1 }, { id: 2, n: 2 }], sel: 2, raw: { v: 1 },
      get "items.*.on"() { return (this as any).$eq("sel", (this as any)["items.*.id"]); },
      get dep() { c++; (this as any).$dependOn("sel"); return c; },
      get seen() { return (this as any).raw.v; },
      all() { (this as any).$setAll("items.*.n", [], 5); },
      touch() { (this as any).raw.v = 3; (this as any).$postUpdate("raw"); },
      pick() { (this as any).sel = 1; },
    }, `${tpl(".n", "cart.items")}<template data-wcs="for: cart.items"><i>{{ .on }}</i></template><u>{{ cart.dep }}</u><s>{{ cart.seen }}</s><p data-wcs="onclick: cart.all"></p><q data-wcs="onclick: cart.touch"></q><b data-wcs="onclick: cart.pick"></b>`);
    expect([h.txt(), h.txt("i"), h.txt("u"), h.txt("s")]).toEqual([["1", "2"], ["false", "true"], ["1"], ["1"]]);
    await h.click("p"); expect(h.txt()).toEqual(["5", "5"]);
    await h.click("q"); expect(h.txt("s")).toEqual(["3"]);
    await h.click("b"); expect([h.txt("i"), h.txt("u")]).toEqual([["true", "false"], ["2"]]);
  });
});
