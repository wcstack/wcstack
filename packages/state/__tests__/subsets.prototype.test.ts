// @ts-nocheck — a prototype: accessors here declare `this`, which TypeScript refuses
import { describe, it, expect, beforeAll, vi } from "vitest";
import { getBindingsReady } from "../src/index";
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
  get "items.*.total"(this: any) { ev.total = (ev.total ?? 0) + 1; return this["items.*.price"] * 10; },
  get filtered(this: any) { return this.items.filter((x: any) => x.on); },
});
const tpl = (x: string, l = "filtered") => `<template data-wcs="for: ${l}"><li>{{ ${x} }}</li></template>`;
let warn: any, err: any;
beforeAll(() => { warn = vi.spyOn(console, "warn"); err = vi.spyOn(console, "error"); });

it("提示の例: getter と setter", async () => {
  const h = await host(tpl(".name") + tpl(".name", "items").replace(/li>/g, "b>"), mix(base(), {
    get "filtered.*.name"(this: any) { return this["items.*.name"]; },
    set "filtered.*.name"(this: any, v: any) { this["items.*.name"] = v; },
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
    get "filtered.*.t"(this: any) { return `${this.$1}/${this["items.*.$1"]}:${this["items.*.total"]}`; },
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
    get "filtered.*.t"(this: any) { c++; return this["items.*.total"]; } }));
  expect(c).toBe(100); c = 0;
  await h.write((s: any) => { s["items.7.price"] = 1000; });
  expect(h.txt()[7]).toBe("10000"); expect(c).toBe(1);
});
it("写し（map）でもキーで元の行へ。取り直し（新しいオブジェクト）でも", async () => {
  const h = await host(`<template data-wcs="for: view"><li><input data-wcs="value: .price"><b>{{ .t }}</b></li></template>`, mix(base(), {
    $subsets: { items: ["view"] }, $listKeys: { items: "id" },
    get view(this: any) { return this.items.filter((x: any) => x.on).map((x: any) => ({ id: x.id, label: x.name })); },
    get "view.*.t"(this: any) { return this["items.*.total"]; },
    get "view.*.price"(this: any) { return this["items.*.price"]; },
    set "view.*.price"(this: any, v: any) { this["items.*.price"] = Number(v); },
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
    get top(this: any) { return this.filtered.slice(-1); },
    get "items.*.sum"(this: any) { return this.$getAll("items.*.tags.*.v").join("+"); },
    get "top.*.x"(this: any) { return this["items.*.sum"] + "|" + this.$getAll("items.*.tags.*.v").join(","); },
    get "items.*.tags.*.up"(this: any) { return this["items.*.name"] + this["items.*.tags.*.v"]; },
    get "filtered.*.tags.*.x"(this: any) { return this["items.*.tags.*.up"]; },
  }));
  expect(h.txt()).toEqual(["3+6|3,6"]); expect(h.txt("i")).toEqual(["b2", "b4", "c3", "c6"]);
  await h.write((s: any) => { s["items.2.tags.1.v"] = 7; });
  expect(h.txt()).toEqual(["3+7|3,7"]); expect(h.txt("i")).toEqual(["b2", "b4", "c3", "c7"]);
});
it("かんばん: 列の中の部分集合（深さ 2）から深さ 1 の元へ、メソッドからも", async () => {
  const h = await host(`<template data-wcs="for: columns"><ul><template data-wcs="for: .cards"><li><button data-wcs="onclick: done">{{ .t }}</button></li></template></ul></template>`, {
    cards: [{ id: 1, s: "todo" }, { id: 2, s: "todo" }, { id: 3, s: "done" }],
    $subsets: { cards: ["columns.*.cards"] }, $listKeys: { cards: "id", "columns.*.cards": "id" },
    get columns(this: any) { return ["todo", "done"].map((s) => ({ id: s, cards: this.cards.filter((c: any) => c.s === s) })); },
    get "cards.*.label"(this: any) { return `#${this["cards.*.id"]}@${this.$1}`; },
    get "columns.*.cards.*.t"(this: any) { return this["cards.*.label"]; },
    done(this: any) { this["cards.*.s"] = "done"; this.$postUpdate("cards"); },
  });
  expect(h.txt("ul").map((x) => x.replace(/\s+/g, " "))).toEqual(["#1@0#2@1", "#3@2"]);
  (h.root.querySelectorAll("button")[1] as HTMLElement).click(); await flush();
  expect(h.txt("ul")).toEqual(["#1@0", "#2@1#3@2"]);
});
it("キーの書き換え・重複・元にない行・自分自身", async () => {
  const st = () => mix(base(), { get "filtered.*.t"(this: any) { return this["items.*.total"]; } });
  const h = await host(tpl(".t"), st());
  await h.write((s: any) => { s["items.1.id"] = 20; });
  expect(h.txt()).toEqual(["20", "30"]);
  await h.write((s: any) => { s["items.1.price"] = 4; });
  expect(h.txt()).toEqual(["40", "30"]);
  const o = await host(tpl(".t"), mix(st(), { get filtered() { return [{ id: 99 }]; } }));
  expect(o.txt()).toEqual([""]);
  const e = vi.spyOn(console, "error").mockImplementation(() => {});
  await host(tpl(".t"), mix(st(), { items: [{ id: 1, on: true }, { id: 1, on: true }] }));
  expect(e.mock.calls.flat().map(String).join()).toContain("duplicate key 1");
  e.mockRestore();
});
it("ランダムな書き込みのあとの画面は、同じデータから描き直した画面と同じ", async () => {
  let seed = 7; const rnd = (k: number) => (seed = (seed * 48271) % 2147483647) % k;
  const mk = (it: any[]) => mix(base(), { items: it, $subsets: { items: ["filtered"], filtered: ["top"] }, $listKeys: { items: "id", filtered: "id", top: "id" },
    get top(this: any) { return this.filtered.filter((_: any, i: number) => i % 2 === 0).map((x: any) => ({ id: x.id })); },
    get "filtered.*.t"(this: any) { return this["items.*.$1"] + ":" + this["items.*.total"]; },
    get "top.*.t"(this: any) { return this["filtered.*.t"] + "/" + this["items.*.name"]; },
    set "top.*.p"(this: any, v: any) { this["items.*.price"] = v; } });
  const html = tpl(".t") + tpl(".t", "top").replace(/li>/g, "b>");
  for (let run = 0; run < 300; run++) {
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

describe("$indexOf: 元の一覧での添字", () => {
  const del = (e: any) => mix(base(), { remove(this: any) { const i = this.$indexOf("items.*"); e.i = i; this.items = this.items.toSpliced(i, 1); } });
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
    const h = await host(btn("filtered"), mix(base(), { async remove(this: any) { await null; try { this.items = this.items.toSpliced(this.$indexOf("items.*"), 1); } catch (x) { caught = x; } } }));
    (h.root.querySelector("button") as HTMLElement).click(); await flush();
    expect(String(caught)).toContain("no row"); expect(h.txt()).toEqual(["b", "c"]);
  });
  it("入れ子の一覧、getter の中（動いたら追う）", async () => {
    const h = await host(`<template data-wcs="for: gs"><ul><template data-wcs="for: .open"><li><button data-wcs="onclick: rm">{{ .n }}</button></li></template></ul></template>`, {
      gs: [0, 1].map((g) => ({ id: g, xs: [1, 2, 3].map((i) => ({ id: g * 10 + i })) })),
      $subsets: { "gs.*.xs": ["gs.*.open"] }, $listKeys: { "gs.*.xs": "id" },
      get "gs.*.open"(this: any) { return this["gs.*.xs"].filter((x: any) => x.id % 10 !== 2); },
      get "gs.*.open.*.n"(this: any) { return this.$indexOf("gs.*.xs.*"); },
      rm(this: any) { this["gs.*.xs"] = this["gs.*.xs"].toSpliced(this.$indexOf("gs.*.xs.*"), 1); },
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
