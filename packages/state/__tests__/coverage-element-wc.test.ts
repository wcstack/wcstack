/**
 * coverage-element-wc.test.ts — wiring to wc-bindable custom elements (src/dom/wc.ts):
 * declaration reading, late definition, echo suppression, input/output filters, initial
 * authority (`#init=`; 5.0 removed `#sync=`), command / event tokens, spread and the attribute mirror.
 * The core alone (no diagnostics add-on): errors read as numbered messages.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFormats } from "../src/index";
import { M } from "../src/messages";

// the core's own message (no diagnostics add-on here): [@wcstack/state] #<number> <values>
const core = (id: M) => new RegExp(String.raw`^\[@wcstack/state\] #${id}( |$)`);

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;
const nextTag = (): string => `cov-wc-${seq++}`;

beforeAll(() => {
  installFormats(); // int / mul (the formats add-on's)
  bootstrapState();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`cov-wc-page-${seq++}`);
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
  return { h, root, el, write, read };
}

/** The message the page's initialization fails with. */
async function failure(html: string, state: Record<string, any>): Promise<string> {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await page(html, state);
    return "(no error)";
  } catch (e) {
    return (e as Error).message;
  } finally {
    error.mockRestore();
  }
}

/**
 * What a custom element's class refused: the page initializes, and the one binding fails alone — reported once, as
 * `#12` (binding failed to apply) with the refusal as its cause, whose message this returns. Up to 4.x a class defined
 * before the page was bound failed the page for it, and one defined after failed the binding (#834).
 */
async function refusal(html: string, state: Record<string, any>): Promise<string> {
  const reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  try {
    await page(html, state);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(reported).toHaveBeenCalledTimes(1);
  const error = reported.mock.calls[0][0] as Error;
  expect(error.message).toMatch(core(M.BindingFailed));
  return (error.cause as Error).message;
}

/** A two-way member `value` (declared in properties and inputs). */
function defineTwoWay(tag: string, initial: unknown = "own"): void {
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: [{ name: "value", event: `${tag}:change` }],
      inputs: [{ name: "value" }],
    };
    value: unknown = initial;
  });
}

/** An output-only member `status` (declared in properties only). */
function defineOutput(tag: string, initial: unknown = "own"): void {
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "status", event: `${tag}:status` }] };
    status: unknown = initial;
  });
}

/** An element with `go` / `stop` commands that records the calls. */
function defineCommands(tag: string): void {
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], commands: [{ name: "go" }, { name: "stop" }] };
    got: unknown[] = [];
    go(n: number): number {
      this.got.push(n);
      return n * 2;
    }
    stop(): void {
      this.got.push("stop");
    }
  });
}

describe("wc-bindable の宣言の読み取り", () => {
  it("properties の無い宣言は入力だけのメンバーとして扱い、状態の値を要素のプロパティに書く（属性には書かない）", async () => {
    const tag = nextTag();
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, inputs: [{ name: "label", attribute: "label" }] };
      label: unknown = "own";
    });
    const { root, write } = await page(`<${tag} data-wcs="label: title"></${tag}>`, { title: "hello" });
    const c = root.querySelector(tag) as any;
    expect(c.label).toBe("hello");
    await write((s) => { s.title = "bye"; });
    expect(c.label).toBe("bye");
    expect(c.hasAttribute("label")).toBe(false);
  });

  it("commands の要素のうち name が文字列のものだけがコマンドになる（null・文字列・数値の name は無視）", async () => {
    const tag = nextTag();
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], commands: [null, "go", { name: 1 }, { name: "run" }] };
      got: unknown[] = [];
      run(...args: unknown[]): string {
        this.got.push(args);
        return "ran";
      }
      go(): void {
        this.got.push("go");
      }
    });
    const { root, el } = await page(`<${tag} data-wcs="command.run: $command.t"></${tag}>`, { $commandTokens: ["t"] });
    let results: unknown;
    el.createState("writable", (s: any) => { results = s.$command.t.emit(1, 2); });
    expect(results).toEqual(["ran"]);
    expect((root.querySelector(tag) as any).got).toEqual([[1, 2]]);
    // "go" is a method of the class but a bare string in commands: not a declared command
    const message = await refusal(`<${tag} data-wcs="command.go: $command.t"></${tag}>`, { $commandTokens: ["t"] });
    expect(message).toMatch(core(M.NoCommand));
    expect(message).toBe(`[@wcstack/state] #1203 "${tag}" "go"`);
  });
});

describe("後から定義される要素", () => {
  it("マウント時に未定義の要素は触らず、定義された時点で配線して初期同期する（以後は双方向）", async () => {
    const tag = nextTag();
    const { root, read } = await page(`<${tag} data-wcs="value: v"></${tag}><p>{{ v }}</p>`, { v: "state" });
    const c = root.querySelector(tag) as any;
    expect(c.value).toBeUndefined();
    defineTwoWay(tag);
    await flush();
    expect(c.value).toBe("state");
    c.dispatchEvent(new CustomEvent(`${tag}:change`, { detail: "typed" }));
    await flush();
    expect(read("v")).toBe("typed");
    expect(root.querySelector("p")!.textContent).toBe("typed");
  });

  it("定義を待つ間にブロックが消えた要素は、定義されても配線しない（生きているブロックの要素だけが同期する）", async () => {
    const tag = nextTag();
    const html = `<template data-wcs="if: show"><${tag} data-wcs="status: st"></${tag}></template>`;
    const gone = await page(html, { show: true, st: "seed" });
    const live = await page(html, { show: true, st: "seed" });
    const orphan = gone.root.querySelector(tag) as any;
    await gone.write((s) => { s.show = false; });
    expect(gone.root.querySelector(tag)).toBeNull();
    defineOutput(tag, "element");
    await flush();
    // the orphan's block went away: it is neither upgraded nor read
    expect(orphan.status).toBeUndefined();
    expect(gone.read("st")).toBe("seed");
    // an output-only member of a live block seeds state from the element
    expect(live.read("st")).toBe("element");
  });
});

describe("要素 → 状態の書き戻し", () => {
  it("状態の書き込みで要素が同期的に返すイベント（同じ値）は書き戻さず、正規化して返した値は書き戻す", async () => {
    const tag = nextTag();
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable", version: 1,
        properties: [{ name: "value", event: `${tag}:change` }],
        inputs: [{ name: "value" }],
      };
      private v: unknown = 0;
      get value(): unknown {
        return this.v;
      }
      // the element announces every change, its own clamping included (at most 10)
      set value(x: unknown) {
        this.v = Math.min(Number(x), 10);
        this.dispatchEvent(new CustomEvent(`${tag}:change`, { detail: this.v }));
      }
    });
    const writes: unknown[] = [];
    const { root, write, read } = await page(`<${tag} data-wcs="value: v"></${tag}>`, {
      raw: 1,
      get v() { return (this as any).raw; },
      set v(x: unknown) { writes.push(x); (this as any).raw = x; },
    });
    const c = root.querySelector(tag) as any;
    expect(c.value).toBe(1);
    expect(writes).toEqual([]);
    await write((s) => { s.v = 5; });
    expect(c.value).toBe(5);
    expect(writes).toEqual([5]);
    await write((s) => { s.v = 50; });
    expect(writes).toEqual([5, 50, 10]);
    expect(read("v")).toBe(10);
    expect(c.value).toBe(10);
  });

  it("入力フィルタ（value|int）は要素の値を変換してから状態に書く", async () => {
    const tag = nextTag();
    defineTwoWay(tag, "0");
    const { root, read } = await page(`<${tag} data-wcs="value|int: n"></${tag}>`, { n: 1 });
    root.querySelector(tag)!.dispatchEvent(new CustomEvent(`${tag}:change`, { detail: "7" }));
    await flush();
    expect(read("n")).toBe(7);
  });

  it("出力フィルタのあるバインディングは、要素から来た値を状態に書き、要素には出力フィルタを通した値が返る", async () => {
    const tag = nextTag();
    defineTwoWay(tag, 0);
    const { root, read } = await page(`<${tag} data-wcs="value: n|mul(2)"></${tag}>`, { n: 1 });
    const c = root.querySelector(tag) as any;
    expect(c.value).toBe(2);
    c.value = 3;
    c.dispatchEvent(new CustomEvent(`${tag}:change`, { detail: 3 }));
    await flush();
    expect(read("n")).toBe(3);
    expect(c.value).toBe(6);
  });

  it("#ro の付いたバインディングは要素のイベントを状態に書かない", async () => {
    const tag = nextTag();
    defineTwoWay(tag);
    const { root, read } = await page(`<${tag} data-wcs="value#ro: v"></${tag}>`, { v: "state" });
    const c = root.querySelector(tag) as any;
    expect(c.value).toBe("state");
    c.dispatchEvent(new CustomEvent(`${tag}:change`, { detail: "typed" }));
    await flush();
    expect(read("v")).toBe("state");
  });
});

describe("初期同期の権限（#init=）", () => {
  it("init=auto は状態に値があれば状態が勝ち、undefined なら要素の値で状態を埋める", async () => {
    const tag = nextTag();
    defineTwoWay(tag, "element");
    const { root, read } = await page(
      `<${tag} class="filled" data-wcs="value#init=auto: filled"></${tag}><${tag} class="empty" data-wcs="value#init=auto: empty"></${tag}>`,
      { filled: "state", empty: undefined },
    );
    expect((root.querySelector(".filled") as any).value).toBe("state");
    expect(read("filled")).toBe("state");
    expect((root.querySelector(".empty") as any).value).toBe("element");
    expect(read("empty")).toBe("element");
  });

  it("出力専用メンバーは状態から書かれず、要素 → 状態は流れる", async () => {
    const tag = nextTag();
    defineOutput(tag, "element");
    const { root, read, write } = await page(`<${tag} data-wcs="status: st"></${tag}>`, { st: "state" });
    const c = root.querySelector(tag) as any;
    expect(read("st")).toBe("element");
    await write((s) => { s.st = "changed"; });
    expect(c.status).toBe("element");
    c.dispatchEvent(new CustomEvent(`${tag}:status`, { detail: "emitted" }));
    await flush();
    expect(read("st")).toBe("emitted");
  });

  describe("誤った #init= と宣言に無いメンバー: 書き方の誤りとネイティブ要素は初期化を失敗させ、カスタム要素のクラスが断るものはその束縛だけが失敗する（5.0）", () => {
    const out = nextTag();
    const both = nextTag();
    const input = nextTag();
    const handle = nextTag();
    beforeAll(() => {
      defineOutput(out);
      defineTwoWay(both);
      customElements.define(input, class extends HTMLElement {
        static wcBindable = { protocol: "wc-bindable", version: 1, inputs: [{ name: "label" }] };
        label: unknown = "own";
      });
      customElements.define(handle, class extends HTMLElement {
        static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "stream", event: `${handle}:stream`, semantics: "handle" }] };
      });
    });
    // what the element's class decides: known only once the class is there, so the binding fails alone whenever it
    // arrives (up to 4.x these failed the page, when the class was defined before the page was bound: #834)
    it.each<[string, M, string]>([
      [`<${out} data-wcs="status#init=auto: st"></${out}>`, M.InitIncompatible, '"auto" "status"'],
      [`<${out} data-wcs="status#init=state: st"></${out}>`, M.InitIncompatible, '"state" "status"'],
      [`<${input} data-wcs="label#init=element: st"></${input}>`, M.InitIncompatible, '"element" "label"'],
      [`<${input} data-wcs="label#init=auto: st"></${input}>`, M.InitIncompatible, '"auto" "label"'],
      [`<${both} data-wcs="title: st"></${both}>`, M.MemberUndeclared, `"title" "${both}"`],
      [`<${handle} data-wcs="stream: st"></${handle}>`, M.HandleBound, `"stream" "${handle}"`],
    ])("その束縛だけ: %s", async (html, id, values) => {
      // (the page's own binding beside it is made)
      const reported = vi.fn();
      vi.stubGlobal("reportError", reported);
      let root!: ShadowRoot;
      try {
        ({ root } = await page(`${html}<p data-wcs="textContent: st"></p>`, { st: "x" }));
      } finally {
        vi.unstubAllGlobals();
      }
      expect(root.querySelector("p")!.textContent).toBe("x");
      expect(reported).toHaveBeenCalledTimes(1);
      const error = reported.mock.calls[0][0] as Error;
      expect(error.message).toMatch(core(M.BindingFailed));
      const message = (error.cause as Error).message;
      expect(message).toMatch(core(id));
      expect(message.replace(core(id), "")).toBe(values);
    });

    // what the markup alone decides (the modifier list, a native element): the page fails to initialize, as in 3.3
    it.each<[string, M, string]>([
      // (5.0 removed #sync=: 4.x refused this one as #40, "sync=connect requires observable property")
      [`<${input} data-wcs="label#sync=connect: st"></${input}>`, M.ModifierUnknown, '"sync" "sync=connect"'],
      [`<button data-wcs="onclick#init=state: go"></button>`, M.EventInitNone, ""],
      [`<input data-wcs="value#foo=1: st">`, M.ModifierUnknown, '"foo" "foo=1"'],
      [`<input data-wcs="value#init=none,init=state: st">`, M.ModifierTwice, '"init"'],
      [`<input data-wcs="value#init=later: st">`, M.ModifierValue, '"init" "later"'],
      [`<${both} data-wcs="value#init=element,sync=call: st"></${both}>`, M.ModifierUnknown, '"sync" "sync=call"'],
      [`<input type="radio" value="a" data-wcs="radio#init=element: st">`, M.InitUnsupported, '"radio" "element"'],
      [`<input type="checkbox" value="a" data-wcs="checkbox#init=auto: arr">`, M.InitUnsupported, '"checkbox" "auto"'],
    ])("初期化の失敗: %s", async (html, id, values) => {
      const message = await failure(html, { st: "x", arr: [], go() {} });
      expect(message).toMatch(core(id));
      expect(message.replace(core(id), "")).toBe(values);
    });

    it("許される組み合わせは通る（両方向のメンバーの init=auto、イベントの init=none、ネイティブ要素の init=none）", async () => {
      const { root } = await page(
        `<${both} data-wcs="value#init=auto: st"></${both}><button data-wcs="onclick#init=none: go"></button><input data-wcs="value#init=none: st">`,
        { st: "x", go() {} },
      );
      expect((root.querySelector(both) as any).value).toBe("x");
    });
  });

  it("init=none は初期同期をせず、次の変化から流れる", async () => {
    const tag = nextTag();
    defineTwoWay(tag, "element");
    const { root, read, write } = await page(`<${tag} data-wcs="value#init=none: n"></${tag}>`, { n: 1 });
    const c = root.querySelector(tag) as any;
    expect(c.value).toBe("element");
    expect(read("n")).toBe(1);
    await write((s) => { s.n = 2; });
    expect(c.value).toBe(2);
  });

  it("init=element に出力フィルタがあると、要素の値で状態を埋めたあと要素にはフィルタを通した値が返る", async () => {
    const tag = nextTag();
    defineTwoWay(tag, 4);
    const { root, read } = await page(`<${tag} data-wcs="value#init=element: n|mul(2)"></${tag}><p>{{ n }}</p>`, { n: 1 });
    expect(read("n")).toBe(4);
    expect(root.querySelector("p")!.textContent).toBe("4");
    expect((root.querySelector(tag) as any).value).toBe(8);
  });

  /** A two-way `value` that the element replaces with its persisted value when it connects. */
  function defineLoader(tag: string): void {
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable", version: 1,
        properties: [{ name: "value", event: `${tag}:change` }],
        inputs: [{ name: "value" }],
      };
      reads = 0;
      private v: unknown = "initial";
      get value(): unknown {
        this.reads++;
        return this.v;
      }
      set value(x: unknown) {
        this.v = x;
      }
      connectedCallback(): void {
        if (this.v === "initial") this.v = "persisted";
      }
    });
  }

  it("init=element は要素の値をその場で一度だけ読む。5.0 では行の要素も束ねる時には接続済みなので、接続後の値を読む（4.x は接続前の値で、待つには外れた sync=connect が要った）", async () => {
    const tag = nextTag();
    defineLoader(tag);
    const { read, root } = await page(
      `<${tag} data-wcs="value#init=element: top"></${tag}>`
      + `<template data-wcs="for: rows"><${tag} data-wcs="value#init=element: .call"></${tag}></template>`,
      { top: null, rows: [{ call: null }] },
    );
    await flush();
    expect(read("top")).toBe("persisted");
    expect(read("rows.0.call")).toBe("persisted");
    for (const c of root.querySelectorAll(tag)) expect((c as any).reads).toBe(1);
  });
});

describe("コマンドトークン（command.<method>:）", () => {
  it("wcBindable の無い要素への command. は wcs/token-misconfigured で、その束縛だけが失敗する", async () => {
    const tag = nextTag();
    customElements.define(tag, class extends HTMLElement {});
    const message = await refusal(`<${tag} data-wcs="command.go: $command.t"></${tag}>`, { $commandTokens: ["t"] });
    expect(message).toMatch(core(M.NoBindable));
    expect(message).toBe(`[@wcstack/state] #1202 "${tag}" "command.go"`);
  });

  it("native-commands の後付けが無ければ、ネイティブ要素の command. もその場で #1202", async () => {
    const message = await failure(`<dialog data-wcs="command.showModal: $command.t"></dialog>`, { $commandTokens: ["t"] });
    expect(message).toBe(`[@wcstack/state] #1202 "dialog" "command.showModal"`);
  });

  it("文書から外れている間の emit は要素を呼ばずに購読を保ち、同じ要素が戻ればまた呼ぶ", async () => {
    const tag = nextTag();
    defineCommands(tag);
    const { root, el } = await page(`<main><${tag} data-wcs="command.go: $command.t"></${tag}></main>`, { $commandTokens: ["t"] });
    const c = root.querySelector(tag) as any;
    const main = root.querySelector("main")!;
    const emit = (n: number): unknown => {
      let r: unknown;
      el.createState("writable", (s: any) => { r = s.$command.t.emit(n); });
      return r;
    };
    const size = (): number => {
      let n = -1;
      el.createState("readonly", (s: any) => { n = s.$command.t.size; });
      return n;
    };
    expect(emit(1)).toEqual([2]);
    // a route hidden with its nodes kept, then shown again
    c.remove();
    expect(emit(2)).toEqual([undefined]);
    expect(c.got).toEqual([1]);
    expect(size()).toBe(1);
    main.appendChild(c);
    expect(emit(3)).toEqual([6]);
    expect(c.got).toEqual([1, 3]);
  });

  it("回収された要素の購読は、次の emit で外す", async () => {
    const tag = nextTag();
    defineCommands(tag);
    // stands in for a garbage collection: the reference the subscription keeps is already dead
    vi.stubGlobal("WeakRef", class { deref(): undefined { return undefined; } });
    let p: Awaited<ReturnType<typeof page>>;
    try {
      p = await page(`<${tag} data-wcs="command.go: $command.t"></${tag}>`, { $commandTokens: ["t"] });
    } finally {
      vi.unstubAllGlobals();
    }
    let r: unknown;
    let size = -1;
    p.el.createState("writable", (s: any) => { r = s.$command.t.emit(1); size = s.$command.t.size; });
    expect(r).toEqual([undefined]);
    expect(size).toBe(0);
    expect((p.root.querySelector(tag) as any).got).toEqual([]);
  });

  it("行の中のコマンドは行ごとに購読し、行が消えるとその場で購読を外す（1 要素に複数のコマンド）", async () => {
    const tag = nextTag();
    defineCommands(tag);
    const { root, el, write } = await page(
      `<template data-wcs="for: items"><${tag} data-wcs="command.go: $command.t; command.stop: $command.u"></${tag}></template>`,
      { $commandTokens: ["t", "u"], items: [1, 2] },
    );
    const size = (name: string): number => {
      let n = -1;
      el.createState("readonly", (s: any) => { n = s.$command[name].size; });
      return n;
    };
    expect([size("t"), size("u")]).toEqual([2, 2]);
    el.createState("writable", (s: any) => { s.$command.u.emit(); });
    expect(Array.from(root.querySelectorAll(tag)).map((c: any) => c.got)).toEqual([["stop"], ["stop"]]);
    await write((s) => { s.items = [1]; });
    expect(root.querySelectorAll(tag)).toHaveLength(1);
    expect([size("t"), size("u")]).toEqual([1, 1]);
  });
});

describe("イベントトークン（eventToken.<property>:）", () => {
  /** Emits `created` (an output-only property) with a cancelable, bubbling event. */
  function defineNotifier(tag: string): void {
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "created", event: `${tag}:created` }] };
      created: unknown = null;
      fire(detail: unknown): CustomEvent {
        const e = new CustomEvent(`${tag}:created`, { detail, bubbles: true, cancelable: true });
        this.dispatchEvent(e);
        return e;
      }
    });
  }

  it("wcBindable の無い要素・宣言に無いプロパティへの eventToken. は、その束縛だけが失敗する", async () => {
    const plain = nextTag();
    customElements.define(plain, class extends HTMLElement {});
    const noBindable = await refusal(`<${plain} data-wcs="eventToken.value: made"></${plain}>`, { $eventTokens: ["made"] });
    expect(noBindable).toBe(`[@wcstack/state] #1202 "${plain}" "eventToken.value"`);
    const tag = nextTag();
    defineNotifier(tag);
    const noProperty = await refusal(`<${tag} data-wcs="eventToken.nope: made"></${tag}>`, { $eventTokens: ["made"] });
    expect(noProperty).toMatch(core(M.NoProperty));
    expect(noProperty).toBe(`[@wcstack/state] #1204 "${tag}" "nope"`);
  });

  it("#prevent・#stop はトークンを発火する前にイベントの既定動作と伝播を止める", async () => {
    const tag = nextTag();
    defineNotifier(tag);
    const got: unknown[] = [];
    const { root } = await page(
      `<div class="a"><${tag} data-wcs="eventToken.created#prevent,stop: made"></${tag}></div>`
      + `<div class="b"><${tag} data-wcs="eventToken.created: made"></${tag}></div>`,
      { $eventTokens: ["made"], $on: { made(_s: unknown, e: CustomEvent) { got.push(e.detail); } } },
    );
    const outer: string[] = [];
    for (const cls of ["a", "b"]) root.querySelector(`.${cls}`)!.addEventListener(`${tag}:created`, () => outer.push(cls));
    const stopped = (root.querySelector(`.a ${tag}`) as any).fire("x");
    const passed = (root.querySelector(`.b ${tag}`) as any).fire("y");
    expect(got).toEqual(["x", "y"]);
    expect(stopped.defaultPrevented).toBe(true);
    expect(passed.defaultPrevented).toBe(false);
    expect(outer).toEqual(["b"]);
  });

  it("宣言されていないトークン名は発火の時点で console.error に報告し、イベントの送り手には投げない", async () => {
    const tag = nextTag();
    defineNotifier(tag);
    const { root } = await page(`<${tag} data-wcs="eventToken.created: nosuch"></${tag}>`, { $eventTokens: ["made"] });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => (root.querySelector(tag) as any).fire("x")).not.toThrow();
      expect(error).toHaveBeenCalledTimes(1);
      const reported = error.mock.calls[0][0] as Error;
      expect(reported.message).toMatch(core(M.EventTokenUndeclared));
      expect(reported.message).toBe('[@wcstack/state] #1301 "nosuch"');
    } finally {
      error.mockRestore();
    }
  });

  it("入れ子にした同じ要素の bubble するイベントでは、外側のトークンは発火せず、#prevent も効かない（town-archive）", async () => {
    const tag = nextTag();
    defineNotifier(tag);
    const got: string[] = [];
    const { root } = await page(
      `<${tag} class="outer" data-wcs="eventToken.created#prevent: outerMade"><${tag} class="inner" data-wcs="eventToken.created: innerMade"></${tag}></${tag}>`,
      { $eventTokens: ["outerMade", "innerMade"], $on: { outerMade(_s: unknown, e: CustomEvent) { got.push(`outer:${e.detail}`); }, innerMade(_s: unknown, e: CustomEvent) { got.push(`inner:${e.detail}`); } } },
    );
    const fromInner = (root.querySelector(".inner") as any).fire("i");
    expect(got).toEqual(["inner:i"]);
    expect(fromInner.defaultPrevented).toBe(false);
    (root.querySelector(".outer") as any).fire("o");
    expect(got).toEqual(["inner:i", "outer:o"]);
  });
});

describe("入れ子にした要素の出力（自分のイベントだけを読む）", () => {
  it("内側の同じ要素の bubble するイベントは、外側の出力の束縛に書き込まない", async () => {
    const tag = nextTag();
    defineOutput(tag);
    const { root, read } = await page(
      `<${tag} class="outer" data-wcs="status: outerStatus"><${tag} class="inner" data-wcs="status: innerStatus"></${tag}></${tag}>`,
      { outerStatus: "o0", innerStatus: "i0" },
    );
    const fire = (cls: string, detail: string) => root.querySelector(`.${cls}`)!.dispatchEvent(new CustomEvent(`${tag}:status`, { detail, bubbles: true }));
    fire("inner", "i1");
    await flush();
    expect([read("outerStatus"), read("innerStatus")]).toEqual(["own", "i1"]);
    fire("outer", "o1");
    await flush();
    expect([read("outerStatus"), read("innerStatus")]).toEqual(["o1", "i1"]);
  });
});

describe("スプレッド（...:）", () => {
  /** A fetch-like element: two outputs, one input. */
  function defineFetch(tag: string): void {
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable", version: 1,
        properties: [{ name: "value", event: `${tag}:value` }, { name: "loading", event: `${tag}:loading` }],
        inputs: [{ name: "url" }],
      };
      value: unknown = null;
      loading = false;
      url = "";
      load(): void {
        this.value = `data from ${this.url}`;
        this.dispatchEvent(new CustomEvent(`${tag}:value`, { detail: this.value }));
      }
    });
  }

  it("wcBindable の無い要素へのスプレッドは wcs/spread-no-bindable で、その束縛だけが失敗する", async () => {
    const tag = nextTag();
    customElements.define(tag, class extends HTMLElement {});
    const message = await refusal(`<${tag} data-wcs="...: obj"></${tag}>`, { obj: {} });
    expect(message).toMatch(core(M.SpreadNoBindable));
    expect(message).toBe(`[@wcstack/state] #1501 "${tag}" ${JSON.stringify('"...: obj"')}`);
  });

  it("for の中の `...: .` は行ごとにその行のオブジェクトへ展開する", async () => {
    const tag = nextTag();
    defineFetch(tag);
    const { root, read } = await page(`<template data-wcs="for: fetches"><${tag} data-wcs="...: ."></${tag}></template>`, {
      fetches: [{ url: "/a", value: null, loading: false }, { url: "/b", value: null, loading: false }],
    });
    const cs = Array.from(root.querySelectorAll(tag)) as any[];
    expect(cs.map((c) => c.url)).toEqual(["/a", "/b"]);
    cs[1].load();
    await flush();
    expect(read("fetches.1.value")).toBe("data from /b");
    expect(read("fetches.0.value")).toBeNull();
  });
});

describe("入力の attribute ヒント（属性は要素が反映する）", () => {
  it("状態は入力のプロパティだけを書き、attribute ヒントの属性には書かない（オブジェクト・文字列・boolean・null）", async () => {
    const tag = nextTag();
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], inputs: [{ name: "data", attribute: "data" }, { name: "label", attribute: "label" }, { name: "enabled", attribute: "enabled" }] };
      data: unknown = null;
      label: unknown = null;
      enabled: unknown = null;
    });
    const payload: Record<string, unknown> = { id: 1 };
    payload.self = payload;
    const { root, write } = await page(`<${tag} data-wcs="data: payload; label: text; enabled: flag"></${tag}>`, { payload, text: "true", flag: false });
    const c = root.querySelector(tag) as any;
    expect([c.data, c.label, c.enabled]).toEqual([payload, "true", false]);
    expect(["data", "label", "enabled"].map((a) => c.hasAttribute(a))).toEqual([false, false, false]);
    await write((s) => { s.payload = { id: 2 }; s.text = null; s.flag = true; });
    expect([c.data, c.label, c.enabled]).toEqual([{ id: 2 }, null, true]);
    expect(["data", "label", "enabled"].map((a) => c.hasAttribute(a))).toEqual([false, false, false]);
  });

  it("要素の setter が自分の書き方で反映した属性を、状態は上書きしない（属性の有無で読む boolean・\"on\" / \"off\" で読む既定 on の入力）", async () => {
    const tag = nextTag();
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], inputs: [{ name: "active", attribute: "active" }, { name: "limiter", attribute: "limiter" }] };
      // reads the attribute by its presence, as the I/O nodes do (<wcs-wakelock active>)
      get active(): boolean { return this.hasAttribute("active"); }
      set active(v: boolean) { this.toggleAttribute("active", v); }
      // on unless "off", as <wcs-audio limiter> is
      get limiter(): boolean { return this.getAttribute("limiter") !== "off"; }
      set limiter(v: boolean) { this.setAttribute("limiter", v ? "on" : "off"); }
    });
    // false on the first apply: the attribute written in the markup goes
    const { root, write } = await page(`<${tag} active data-wcs="active: on; limiter: lim"></${tag}>`, { on: false, lim: false });
    const c = root.querySelector(tag) as any;
    expect([c.hasAttribute("active"), c.active, c.getAttribute("limiter"), c.limiter]).toEqual([false, false, "off", false]);
    await write((s) => { s.on = true; s.lim = true; });
    expect([c.getAttribute("active"), c.active, c.getAttribute("limiter"), c.limiter]).toEqual(["", true, "on", true]);
    await write((s) => { s.on = false; s.lim = false; });
    expect([c.hasAttribute("active"), c.active, c.getAttribute("limiter"), c.limiter]).toEqual([false, false, "off", false]);
  });
});
