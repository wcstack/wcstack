/**
 * undefined-input.test.ts — 5.0: an input a custom element declares (wc-bindable) is written `undefined` when its path goes
 * from a value to `undefined`, as it is, so the element restores what it started with — the applier profile's A2 (wc-bindable
 * 0.10.0; dom/view.ts Binding.apply。docs/v5-direction-2026-11.md §4.4・§8 の 7、2026-11-28 の著者の決定。
 * docs/migration-v5.md#undefined-input)。値の前の `undefined` は「まだ値が無い」で、書かない。4.x は値の後でも書かず、要素は
 * 前の値を持ち続けた。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, diagnostics, getBindingsReady, installFeatures, registerFilters, scopes } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([scopes, diagnostics]);
  registerFilters({ positive: { factory: () => (v: unknown) => (typeof v === "number" && v > 0 ? v : undefined), arity: [0, 0] } });
  bootstrapState();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An element like an I/O node: `undefined` restores what it started with (P1), and every write is recorded. */
function node(initial: unknown = 0.5): string {
  const tag = `undef-node-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, inputs: [{ name: "mix" }, { name: "time" }] };
    writes: unknown[] = [];
    #mix: unknown = initial;
    time: unknown = 0;
    get mix(): unknown {
      return this.#mix;
    }
    set mix(v: unknown) {
      this.writes.push(v);
      this.#mix = v === undefined ? initial : v;
    }
  });
  return tag;
}

/** A two-way member: its setter dispatches what it took, as a DCC's does. */
function twoWay(): string {
  const tag = `undef-two-way-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: [{ name: "value", event: `${tag}:change`, getter: (e: Event) => (e.target as any).value }], inputs: [{ name: "value" }],
    };
    writes: unknown[] = [];
    #value: unknown = "own";
    get value(): unknown {
      return this.#value;
    }
    set value(v: unknown) {
      this.writes.push(v);
      this.#value = v === undefined ? "own" : v;
      this.dispatchEvent(new CustomEvent(`${tag}:change`, { detail: this.#value }));
    }
    /** The user edits it. */
    edit(v: unknown): void {
      this.#value = v;
      this.dispatchEvent(new CustomEvent(`${tag}:change`, { detail: v }));
    }
  });
  return tag;
}

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`undef-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  const write = async (fn: (s: any) => void) => {
    el.createState("writable", fn);
    await flush();
  };
  const read = (path: string): unknown => {
    let v: unknown;
    el.createState("readonly", (s: any) => { v = s[path]; });
    return v;
  };
  return { root, el, write, read };
}

describe("値の後の undefined（A2: そのまま書く）", () => {
  it("要素が始めに持っていた値に戻る。書くのは undefined そのもので、ほかの値に置き換えない", async () => {
    const tag = node();
    const { root, write } = await page(`<${tag} data-wcs="mix: mix"></${tag}>`, { mix: 0.3 });
    const el = root.querySelector(tag) as any;
    expect(el.writes).toEqual([0.3]);
    await write((s) => { s.mix = undefined; });
    expect(el.writes).toEqual([0.3, undefined]);
    expect(el.mix).toBe(0.5);
    // 続く undefined は書かず、値が来ればまた書く
    await write((s) => { s.mix = undefined; });
    expect(el.writes).toHaveLength(2);
    await write((s) => { s.mix = 0.7; });
    expect(el.writes).toEqual([0.3, undefined, 0.7]);
  });

  it("親をキーの無いオブジェクトで置き換えたとき・getter が undefined を返し始めたとき・フィルタが undefined を返したとき・スプレッドのメンバーも同じ", async () => {
    const tag = node();
    const { root, write } = await page(
      `<${tag} class="parent" data-wcs="mix: sound.mix"></${tag}><${tag} class="getter" data-wcs="mix: wet"></${tag}>`
      + `<${tag} class="filter" data-wcs="mix: level|positive"></${tag}><${tag} class="spread" data-wcs="...: patch"></${tag}>`,
      { sound: { mix: 0.3 }, on: true, get wet() { return this.on ? 0.6 : undefined; }, level: 2, patch: { mix: 0.7, time: 1 } },
    );
    await write((s) => { s.sound = { time: 0.2 }; s.on = false; s.level = -1; s.patch = { time: 2 }; });
    for (const [cls, first] of [["parent", 0.3], ["getter", 0.6], ["filter", 2], ["spread", 0.7]] as const) {
      const el = root.querySelector(`.${cls}`) as any;
      expect(el.writes, cls).toEqual([first, undefined]);
      expect(el.mix, cls).toBe(0.5);
    }
    expect((root.querySelector(".spread") as any).time).toBe(2);
  });

  it("null は普通の値で、その後の undefined は書く", async () => {
    const tag = node();
    const { root, write } = await page(`<${tag} data-wcs="mix: mix"></${tag}>`, { mix: 0.3 });
    await write((s) => { s.mix = null; });
    await write((s) => { s.mix = undefined; });
    expect((root.querySelector(tag) as any).writes).toEqual([0.3, null, undefined]);
  });

  it("読めない（getter の無い）入力にも書く", async () => {
    const tag = `undef-sink-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, inputs: [{ name: "level" }] };
      writes: unknown[] = [];
      set level(v: unknown) {
        this.writes.push(v);
      }
    });
    const { root, write } = await page(`<${tag} data-wcs="level: level"></${tag}>`, { level: 3 });
    await write((s) => { s.level = undefined; });
    expect((root.querySelector(tag) as any).writes).toEqual([3, undefined]);
  });

  it("setInitialState で state を入れ替えて値が無くなったときも書く", async () => {
    const tag = node();
    const { root, el } = await page(`<${tag} data-wcs="mix: sound.mix"></${tag}>`, { sound: { mix: 0.3 } });
    el.setInitialState({ sound: {} });
    expect((root.querySelector(tag) as any).writes).toEqual([0.3, undefined]);
  });

  it("行の束縛も同じ: 行の値が無くなったとき、同じ id の行がキーの無いオブジェクトになったとき（行は残る）", async () => {
    const tag = node();
    const { root, write } = await page(`<template data-wcs="for: rows"><${tag} data-wcs="mix: .mix"></${tag}></template>`, {
      rows: [{ id: 1, mix: 0.1 }, { id: 2, mix: 0.2 }],
    });
    const [a, b] = [...root.querySelectorAll(tag)] as any[];
    await write((s) => { s["rows.0.mix"] = undefined; });
    await write((s) => { s.rows = [{ id: 1, mix: 0.4 }, { id: 2 }]; });
    expect([...root.querySelectorAll(tag)]).toEqual([a, b]);
    expect(a.writes).toEqual([0.1, undefined, 0.4]);
    expect(b.writes).toEqual([0.2, undefined]);
  });

  it("コンソールには何も言わない（4.x の [wcs/input-undefined] は無くなった）", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tag = node();
    const { write } = await page(`<${tag} data-wcs="mix: mix"></${tag}>`, { mix: 0.3 });
    await write((s) => { s.mix = undefined; });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("値の前の undefined（書かない — 要素は自分の値を保つ）", () => {
  it("一度も値を持ったことの無い束縛は、undefined が続いても書かない。#init=none も", async () => {
    const tag = node("authored");
    const { root, write } = await page(
      `<${tag} class="never" data-wcs="mix: later.mix"></${tag}><${tag} class="none" data-wcs="mix#init=none: mix"></${tag}>`,
      { later: {}, mix: undefined },
    );
    await write((s) => { s.later = { other: 1 }; s.mix = undefined; });
    expect((root.querySelector(".never") as any).writes).toEqual([]);
    expect((root.querySelector(".never") as any).mix).toBe("authored");
    expect((root.querySelector(".none") as any).writes).toEqual([]);
  });

  it("スプレッドの、state に無いメンバーは書かない", async () => {
    const tag = node();
    const { root } = await page(`<${tag} data-wcs="...: patch"></${tag}>`, { patch: { time: 1 } });
    expect((root.querySelector(tag) as any).writes).toEqual([]);
  });
});

describe("双方向のメンバー", () => {
  it("要素が初期値に戻して出すイベントは書き戻さない（パスは undefined のまま）。後の要素自身の変化は届く", async () => {
    const tag = twoWay();
    const { root, write, read } = await page(`<${tag} data-wcs="value: form.value"></${tag}>`, { form: { value: "a" } });
    const el = root.querySelector(tag) as any;
    expect(el.writes).toEqual(["a"]);
    await write((s) => { s.form = {}; });
    expect(el.writes).toEqual(["a", undefined]);
    expect(el.value).toBe("own");
    expect(read("form.value")).toBeUndefined();
    expect("value" in (read("form") as object)).toBe(false);
    el.edit("typed");
    await flush();
    expect(read("form.value")).toBe("typed");
    expect(el.writes).toHaveLength(2);
  });

  it("setter の無い getter に束ねていても、初期値に戻すイベントは失敗にならない", async () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const tag = twoWay();
    const { root, write } = await page(`<${tag} data-wcs="value: shown"></${tag}>`, { on: true, get shown() { return this.on ? "a" : undefined; } });
    await write((s) => { s.on = false; });
    expect((root.querySelector(tag) as any).value).toBe("own");
    expect(reported).not.toHaveBeenCalled();
  });

  it("要素が書き戻した値も「前の値」で、その後の undefined を書く。要素自身が undefined を書き戻したときは書かない", async () => {
    const tag = twoWay();
    const { root, write, read } = await page(`<${tag} data-wcs="value: v"></${tag}>`, { v: undefined });
    const el = root.querySelector(tag) as any;
    el.edit("typed");
    await flush();
    expect(read("v")).toBe("typed");
    await write((s) => { s.v = undefined; });
    expect(el.writes).toEqual([undefined]);
    expect(el.value).toBe("own");
    el.edit("again");
    await flush();
    el.edit(undefined);
    await flush();
    expect(read("v")).toBeUndefined();
    expect(el.writes).toEqual([undefined]);
  });

  it("#init=element で要素が種を入れた値も「前の値」", async () => {
    const tag = twoWay();
    const { root, write, read } = await page(`<${tag} data-wcs="value#init=element: v"></${tag}>`, { v: null });
    expect(read("v")).toBe("own");
    await write((s) => { s.v = undefined; });
    expect((root.querySelector(tag) as any).writes).toEqual([undefined]);
  });
});

describe("A2 の外（今までどおり書かない）", () => {
  it("ネイティブ要素のプロパティと、宣言の無いカスタム要素のプロパティは、値の後でも undefined を書かない", async () => {
    const plain = `undef-plain-${seq++}`;
    customElements.define(plain, class extends HTMLElement {
      level: unknown = "own";
    });
    const { root, write } = await page(`<input data-wcs="value: v"><a data-wcs="href: v">x</a><${plain} data-wcs="level: v"></${plain}>`, { v: "a" });
    await write((s) => { s.v = undefined; });
    expect(root.querySelector("input")!.value).toBe("a");
    expect(root.querySelector("a")!.getAttribute("href")).toBe("a");
    expect((root.querySelector(plain) as any).level).toBe("a");
  });

  it("出力だけのメンバーには、何も書かない", async () => {
    const tag = `undef-output-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "status", event: `${tag}:status` }] };
      status: unknown = "ready";
    });
    const { root, write } = await page(`<${tag} data-wcs="status: st"></${tag}>`, { st: null });
    await write((s) => { s.st = undefined; });
    expect((root.querySelector(tag) as any).status).toBe("ready");
  });
});

/** A DCC's tag, defined from `state` (happy-dom has no declarative shadow DOM). */
async function dcc(state: () => Record<string, any>): Promise<string> {
  const tag = `undef-dcc-${seq++}`;
  const def = document.createElement(tag);
  def.setAttribute("data-wc-definition", "");
  const shadow = def.attachShadow({ mode: "open" });
  shadow.innerHTML = `<p>{{ count }}</p><wcs-state></wcs-state>`;
  const own = shadow.querySelector("wcs-state") as any;
  own.setInitialState(state());
  document.body.appendChild(def);
  await own.connectedCallbackPromise;
  return tag;
}

/** Gives an instance its own state (each loads its own), and waits until its bindings are built. */
async function start(el: any, state: Record<string, any>): Promise<void> {
  el.stateElement.setInitialState(state);
  await el.stateElement.connectedCallbackPromise;
  await flush();
}

const counter = () => ({
  count: 1,
  filter: { text: "", tags: ["a"] },
  other: "x",
  increment(this: any) { this.count++; },
  type(this: any, text: string) { this["filter.text"] = text; this["filter.tags"] = [...this.filter.tags, text]; },
  $bindables: ["count", "filter"],
  $commands: ["increment", "type"],
});

describe("DCC のインスタンス（自分の state の始めの値に戻る）", () => {
  it("親のパスが値の後に undefined になると始めの値に戻る。親のパスは undefined のままで、後のインスタンスの変化は届く", async () => {
    const tag = await dcc(counter);
    const { root, write, read } = await page(`<${tag} data-wcs="count: n"></${tag}>`, { n: 5 });
    const el = root.querySelector(tag) as any;
    await start(el, { ...counter(), count: 2 });
    expect(el.count).toBe(5);
    await write((s) => { s.n = undefined; });
    expect(el.count).toBe(2); // the instance's own, not the definition's
    expect(el.shadowRoot.querySelector("p").textContent).toBe("2");
    expect(read("n")).toBeUndefined();
    await el.increment();
    await flush();
    expect(read("n")).toBe(3);
  });

  it("オブジェクトの始めの値は、その場で書き換えた後でも始めの中身に戻る（戻すたびに新しい写し）", async () => {
    const tag = await dcc(counter);
    const { root, write, read } = await page(`<${tag} data-wcs="filter: filter"></${tag}>`, { filter: undefined });
    const el = root.querySelector(tag) as any;
    await start(el, counter());
    for (const text of ["b", "c"]) {
      await el.type(text);
      await flush();
      expect(read("filter")).toEqual({ text, tags: ["a", text] });
      await write((s) => { s.filter = undefined; });
      expect(el.filter).toEqual({ text: "", tags: ["a"] });
      expect(read("filter")).toBeUndefined();
    }
  });

  it("state が用意される前に 値 → undefined と来たときは、何も渡されなかったのと同じ（先の値が親に書き戻ることもない）", async () => {
    const tag = await dcc(counter);
    const { root, write, read } = await page(`<${tag} data-wcs="count: n; filter: f"></${tag}>`, { n: 7, f: { text: "early", tags: [] } });
    const el = root.querySelector(tag) as any;
    await write((s) => { s.n = undefined; });
    await start(el, counter());
    expect(el.count).toBe(1);
    expect(read("n")).toBeUndefined();
    expect(el.filter.text).toBe("early"); // what was given and not taken back
  });

  it("コードからの undefined の代入でも戻る。$bindables に無いメンバーはそのまま undefined になる", async () => {
    const tag = await dcc(counter);
    const el = document.createElement(tag) as any;
    el.other = undefined;
    document.body.appendChild(el);
    await start(el, counter());
    expect(el.other).toBeUndefined();
    el.count = 9;
    el.count = undefined;
    expect(el.count).toBe(1);
    el.other = "y";
    el.other = undefined;
    expect(el.other).toBeUndefined();
  });

  it("インスタンス自身が書く undefined は、そのまま自分の値（親にも届く）", async () => {
    const tag = await dcc(counter);
    const { root, read } = await page(`<${tag} data-wcs="count: n"></${tag}>`, { n: 5 });
    const el = root.querySelector(tag) as any;
    await start(el, counter());
    el.stateElement.createState("writable", (s: any) => { s.count = undefined; });
    await flush();
    expect(el.count).toBeUndefined();
    expect(read("n")).toBeUndefined();
  });

  it("アクセサのメンバーには戻す値が無く、setter が undefined を受け取る", async () => {
    const seen: unknown[] = [];
    const state = () => ({ raw: 0, get level(): unknown { return this.raw; }, set level(v: unknown) { seen.push(v); this.raw = v as number; }, $bindables: ["level"] });
    const tag = await dcc(state);
    const { root, write } = await page(`<${tag} data-wcs="level: v"></${tag}>`, { v: 4 });
    await start(root.querySelector(tag), state());
    await write((s) => { s.v = undefined; });
    expect(seen).toEqual([4, undefined]);
  });

  it("写すのは素のデータだけ: 循環は循環のまま、クラスのインスタンスと関数は同じもの、中の getter は getter のまま", async () => {
    class Money {
      constructor(readonly yen: number) {}
    }
    const cost = new Money(3);
    const format = () => "f";
    const shape = () => {
      const data: any = { cost, format, list: [[1]], get total() { return this.list[0][0] + 1; } };
      data.self = data;
      return { data, $bindables: ["data"] };
    };
    const tag = await dcc(shape);
    const { root, write } = await page(`<${tag} data-wcs="data: d"></${tag}>`, { d: 1 });
    const el = root.querySelector(tag) as any;
    const own = shape();
    const { data } = own;
    await start(el, own);
    data.list[0][0] = 100; // an edit inside the instance's own, in place
    await write((s) => { s.d = undefined; });
    expect(el.data.self).toBe(el.data);
    expect(el.data.cost).toBe(cost);
    expect(el.data.format).toBe(format);
    expect(el.data.list).toEqual([[1]]);
    el.data.list[0][0] = 5;
    expect(el.data.total).toBe(6);
  });
});
