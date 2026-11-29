/**
 * v5-migration.test.ts — 5.0 で変わることの予告（後付け v5-migration、4.34。docs/v5-direction-2026-11.md §4.1、
 * docs/migration-v5.md）。変わることをしたページに、種類と対象ごとに 1 回 `[wcs/v5-migration]` を出す。
 * 1 回の記録はモジュールの集合に残るので、テストごとに対象の名前を変える。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, v5Migration } from "../src/index";
import { hooks } from "../src/hooks";
import { engines } from "../src/dom/mount";
import { K_ATTR, K_PROP } from "../src/dom/view";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([v5Migration]);
  bootstrapState();
});

async function page(html: string, state: Record<string, any>, before?: (root: ShadowRoot) => void) {
  const h = document.createElement(`v5-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  before?.(root);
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
  return { h, root, el, write };
}

/** The `[wcs/v5-migration]` warnings `run` leads to, each cut to its section (`#kind`) and its text. */
async function notices(run: () => Promise<unknown>): Promise<string[]> {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await run();
    await flush();
    return warn.mock.calls.map((c) => String(c[0])).filter((w) => w.includes("[wcs/v5-migration]"));
  } finally {
    warn.mockRestore();
    error.mockRestore();
  }
}

const kinds = (list: string[]): string[] => list.map((w) => /migration-v5\.md#([a-z-]+)\)$/.exec(w)?.[1] ?? "?");

/** A wc-bindable element like `<wcs-storage>`: `value` in both directions, a `trigger`, and a handle. */
function storageLike(): string {
  const tag = `v5-storage-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "value", event: `${tag}:value-changed` },
        { name: "trigger", event: `${tag}:trigger-changed` },
        { name: "stream", event: `${tag}:stream`, semantics: "handle" },
      ],
      inputs: [{ name: "storageKey" }, { name: "value" }, { name: "trigger" }],
      commands: [{ name: "save" }],
    };
    value: unknown = null;
    trigger = false;
    stream: unknown = null;
    storageKey = "";
    save(): void {}
  });
  return tag;
}

describe("一覧の取り直し: 同じ id の別のオブジェクト（rows-by-id）", () => {
  const LIST = `<ul><template data-wcs="for: LIST"><li data-wcs="textContent: .name"></li></template></ul>`;
  const html = (name: string) => LIST.replace("LIST", name);

  it("同じ id の別のオブジェクトを代入すると、作り直した行の数と $listKeys の書き方を 1 回だけ言う", async () => {
    const { write } = await page(html("people"), { people: [{ id: 1, name: "a" }, { id: 2, name: "b" }] });
    const first = await notices(() => write((s) => { s.people = [{ id: 1, name: "a2" }, { id: 2, name: "b2" }]; }));
    expect(kinds(first)).toEqual(["rows-by-id"]);
    expect(first[0]).toContain(`The list "people" got 2 other objects`);
    expect(first[0]).toContain(`$listKeys: { "people": "id" }`);
    const again = await notices(() => write((s) => { s.people = [{ id: 1, name: "a3" }, { id: 2, name: "b3" }]; }));
    expect(again).toEqual([]);
  });

  it("1 行だけなら単数で言う。プロトタイプの無いオブジェクトも行に数える", async () => {
    const bare = (id: number, name: string) => Object.assign(Object.create(null), { id, name });
    const { write } = await page(html("pets"), { pets: [bare(1, "a"), bare(2, "b")] });
    const told = await notices(() => write((s) => { s.pets = [bare(1, "a2"), bare(3, "c")]; }));
    expect(told[0]).toContain(`The list "pets" got another object with an id a row had, and 4.x made that row again`);
  });

  it("同じオブジェクトの並べ替え、新しい id、空からの代入、空への代入は言わない", async () => {
    const a = { id: 1, name: "a" };
    const b = { id: 2, name: "b" };
    const { write } = await page(html("kept"), { kept: [a, b] });
    expect(await notices(() => write((s) => { s.kept = [b, a]; }))).toEqual([]);
    expect(await notices(() => write((s) => { s.kept = [{ id: 8, name: "x" }, { id: 9, name: "y" }]; }))).toEqual([]);
    expect(await notices(() => write((s) => { s.kept = []; }))).toEqual([]);
    expect(await notices(() => write((s) => { s.kept = [{ id: 8, name: "z" }]; }))).toEqual([]);
  });

  it("5.0 が id で合わせない一覧は言わない: id の無い行、重複する id、plain でない行、オブジェクトでない行", async () => {
    class Row { constructor(public id: number, public name: string) {} }
    for (const [name, before, after] of [
      ["noid", [{ name: "a" }], [{ name: "a" }]],
      ["nullid", [{ id: null, name: "a" }], [{ id: null, name: "a" }]],
      ["dup", [{ id: 1, name: "a" }, { id: 1, name: "b" }], [{ id: 1, name: "c" }, { id: 1, name: "d" }]],
      ["dupnew", [{ id: 1, name: "a" }, { id: 2, name: "b" }], [{ id: 1, name: "c" }, { id: 1, name: "d" }]],
      ["inst", [new Row(1, "a")], [new Row(1, "b")]],
      ["prim", ["a", "b"], ["a", "c"]],
    ] as const) {
      const { write } = await page(html(name), { [name]: before });
      expect(await notices(() => write((s) => { s[name] = after; })), name).toEqual([]);
    }
  });

  // getter が返す一覧の行も 5.0 では残るが、4.x で書けるものが無い（$listKeys は代入される一覧にしか効かない:
  // [wcs/list-keys-getter]）。最初の版は $listKeys を勧めて言っていた — 例のアプリで鳴った 13 本のうち 12 本が getter だった
  it("getter が返す一覧（同じ id の新しいオブジェクトを毎回返す）は言わない", async () => {
    const { write } = await page(html("shown"), {
      source: [{ id: 1, name: "a" }, { id: 2, name: "b" }],
      suffix: "",
      get shown() { return this.source.map((each: any) => ({ id: each.id, name: each.name + this.suffix })); },
    });
    expect(await notices(() => write((s) => { s.suffix = "!"; }))).toEqual([]);
  });
});

describe("$postUpdate の *（post-update-wildcard）", () => {
  it("* を含むパスで呼ぶと、今の行だけ・すべての行の書き方を言う", async () => {
    const { write } = await page(`<template data-wcs="for: grid"><i data-wcs="textContent: .text"></i></template>`, {
      grid: [{ text: "a" }],
      touch() { this.$postUpdate("grid.*.text"); },
      deep() { this.$postUpdate("grid.*.cells.*.text"); },
      whole() { this.$postUpdate("grid"); },
    });
    const told = await notices(() => write((s) => { s.touch(); }));
    expect(kinds(told)).toEqual(["post-update-wildcard"]);
    expect(told[0]).toContain(`$postUpdate("grid.*.text")`);
    expect(told[0]).toContain(`$postUpdate("grid." + index + ".text")`);
    expect(told[0]).toContain(`For every row in both: $postUpdate("grid").`);
    expect(await notices(() => write((s) => { s.touch(); }))).toEqual([]);
    expect(await notices(() => write((s) => { s.whole(); }))).toEqual([]);
    const nested = await notices(() => write((s) => { try { s.deep(); } catch { /* cells is not there */ } }));
    expect(nested[0]).toContain(`$postUpdate("grid." + index + ".cells.*.text")`);
  });

  it("文字列でないパスと * で始まるパスは、今までどおり core が言う（予告は出さない）", async () => {
    const { write } = await page(`<p></p>`, {
      n: 1,
      bad(path: any) { this.$postUpdate(path); },
    });
    const told = await notices(() => write((s) => {
      for (const path of [123, "*.n"]) {
        try { s.bad(path); } catch { /* whatever the core does with it, it does as before */ }
      }
    }));
    expect(told).toEqual([]);
  });
});

describe("$behavior の 2 つと $errorCallback", () => {
  it("sameValueGuard: false と enableDirectionalInitialSync: false は、5.0 で外れると言う", async () => {
    const told = await notices(() => page(`<p></p>`, { $behavior: { sameValueGuard: false, enableDirectionalInitialSync: false } }));
    expect(kinds(told)).toEqual(["behavior-removed", "behavior-removed"]);
    expect(told[0]).toContain("$behavior: { sameValueGuard: false }");
    expect(told[0]).toContain("always skipped");
    expect(told[1]).toContain("$behavior: { enableDirectionalInitialSync: false }");
    expect(told[1]).toContain("authority, #init=");
  });

  it("ほかの $behavior と、オブジェクトでない $behavior は言わない", async () => {
    expect(await notices(() => page(`<p></p>`, { $behavior: { enableMustache: true, sameValueGuard: true } }))).toEqual([]);
    expect(await notices(() => page(`<p></p>`, { n: 1 }))).toEqual([]);
  });

  it("$errorCallback のある state で束縛が失敗すると、5.0 は reportError() にも届けると言う", async () => {
    const failing = `<template data-wcs="for: items"><input data-wcs="command.stepUp: $command.t"></template>`;
    const errors: string[] = [];
    const told = await notices(() => page(failing, { $commandTokens: ["t"], items: ["a"], $errorCallback(e: Error) { errors.push(e.message); } }));
    expect(errors.length).toBe(1);
    expect(kinds(told)).toEqual(["error-callback"]);
    expect(told[0]).toContain("reportError()");
  });

  it("$errorCallback の無い state の失敗は言わない", async () => {
    const failing = `<template data-wcs="for: items"><input data-wcs="command.stepUp: $command.t"></template>`;
    expect(await notices(() => page(failing, { $commandTokens: ["t"], items: ["a"] }))).toEqual([]);
  });
});

describe("束ねる前のページ: 保存値の最初の同期", () => {
  const stored = (tag: string, value: unknown) => (root: ShadowRoot) => { (root.querySelector(tag) as any).value = value; };

  it("保存値を state の種が上書きするとき、失われる値と #init=element を言う（既定と #init=auto）", async () => {
    const tag = storageLike();
    const told = await notices(() => page(
      `<${tag} data-wcs="value: prefs"></${tag}><${tag} id="auto" data-wcs="value#init=auto: draft"></${tag}>`,
      { prefs: { theme: "light" }, draft: { text: "seed" } },
      (root) => {
        (root.querySelector(tag) as any).value = { theme: "dark" };
        (root.querySelector("#auto") as any).value = { text: "stored" };
      },
    ));
    expect(kinds(told)).toEqual(["storage-first-sync", "storage-first-sync"]);
    expect(told[0]).toContain(`had loaded {"theme":"dark"}`);
    expect(told[0]).toContain(`what "prefs" started with ({"theme":"light"})`);
    expect(told[0]).toContain("value#init=element: prefs");
    expect(told[1]).toContain(`what "draft" started with`);
  });

  it("同じ値、何も保存されていない、state の側が undefined、#init=none のときは言わない", async () => {
    const tag = storageLike();
    const told = await notices(() => page(
      `<${tag} id="same" data-wcs="value: same"></${tag}><${tag} id="empty" data-wcs="value: empty"></${tag}>` +
      `<${tag} id="undef" data-wcs="value: undef"></${tag}><${tag} id="none" data-wcs="value#init=none: none"></${tag}>`,
      { same: { a: 1 }, empty: { a: 1 }, undef: undefined, none: { a: 1 } },
      (root) => {
        (root.querySelector("#same") as any).value = { a: 1 };
        (root.querySelector("#undef") as any).value = { a: 2 };
        (root.querySelector("#none") as any).value = { a: 2 };
      },
    ));
    expect(told).toEqual([]);
  });

  it("#init=element で、保存の無いキーが種を null に置き換えるとき、5.0 は種を残すと言う", async () => {
    const tag = storageLike();
    const told = await notices(() => page(
      `<${tag} data-wcs="value#init=element: cart"></${tag}><${tag} data-wcs="value#init=element: wishlist"></${tag}>`,
      { cart: [], wishlist: ["tea"] },
      stored(tag, null),
    ));
    expect(kinds(told)).toEqual(["storage-missing-key", "storage-missing-key"]);
    expect(told[0]).toContain(`what "cart" started with ([])`);
    expect(told[1]).toContain(`what "wishlist" started with (["tea"])`);
    expect(told[0]).toContain("give the default where it is read");
  });

  // いくつかの欄を 1 つの値として保存する書き方（getter が欄をまとめ、setter が配り直す）。例のアプリ 5 本がこう書いていて、
  // 最初の版はそれに「種を null に置き換えた」と言っていた — setter が null を無視するので、何も置き換わっていない
  it("#init=element のパスが getter と setter の対で、setter が null を取り合わないなら言わない（5.0 でも同じに動く）", async () => {
    const tag = storageLike();
    const told = await notices(() => page(
      `<${tag} data-wcs="value#init=element: savedPair"></${tag}>`,
      {
        steps: 3,
        get savedPair() { return { count: this.steps }; },
        set savedPair(v: any) { if (v && typeof v.count === "number") this.steps = v.count; },
      },
      stored(tag, null),
    ));
    expect(told).toEqual([]);
  });

  // setter の書き込みは、前の値も書いた値も後付けに伝わらない。getter を読めば分かるが、後付けはページより先に getter を
  // 評価しない（評価すると diagnostics の [wcs/setter-unobserved] が、黙っていたページで鳴った）
  it("setter のあるパスは、setter が null をそのまま置いても言わない", async () => {
    const tag = storageLike();
    const told = await notices(() => page(
      `<${tag} data-wcs="value#init=element: savedSlot"></${tag}>`,
      {
        slot: { a: 1 } as unknown,
        get savedSlot() { return this.slot; },
        set savedSlot(v: unknown) { this.slot = v; },
      },
      stored(tag, null),
    ));
    expect(told).toEqual([]);
  });

  it("#init=element の getter は、後付けが先に評価しない（束縛より前に読まれた回数は 0）", async () => {
    const tag = storageLike();
    let reads = 0;
    let readsAtFirstWrite = -1;
    await notices(() => page(
      `<${tag} data-wcs="value#init=element: savedOnce"></${tag}>`,
      {
        kept: 1,
        get savedOnce() { reads += 1; return { kept: this.kept }; },
        set savedOnce(_v: unknown) { if (readsAtFirstWrite < 0) readsAtFirstWrite = reads; },
      },
      stored(tag, null),
    ));
    // 要素の値（null）が setter に届いた時点で、getter はまだ一度も評価されていない
    expect(readsAtFirstWrite).toBe(0);
  });

  it("最初の同期が済んだ後で要素が null を書いても（保存を消した）、種を置き換えたとは言わない", async () => {
    const tag = storageLike();
    let root!: ShadowRoot;
    const first = await notices(async () => {
      ({ root } = await page(`<${tag} data-wcs="value#init=element: later"></${tag}>`, { later: null }, stored(tag, null)));
    });
    expect(first).toEqual([]);
    const told = await notices(async () => {
      const el = root.querySelector(tag) as any;
      el.value = { a: 1 };
      el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: { a: 1 } }));
      await flush();
      el.value = null;
      el.dispatchEvent(new CustomEvent(`${tag}:value-changed`, { detail: null }));
    });
    expect(told).toEqual([]);
  });

  it("#init=element で、保存値がある・種が null のときは言わない", async () => {
    const tag = storageLike();
    const told = await notices(() => page(
      `<${tag} id="has" data-wcs="value#init=element: has"></${tag}><${tag} id="nul" data-wcs="value#init=element: nul"></${tag}>`,
      { has: [], nul: null },
      (root) => {
        (root.querySelector("#has") as any).value = [1];
        (root.querySelector("#nul") as any).value = null;
      },
    ));
    expect(told).toEqual([]);
  });

  it("パッケージがページの束縛より後に読み込まれる要素は、定義されたときに見る（state の束縛が書く前）", async () => {
    // (happy-dom は後からの定義を既存の要素に適用しない: 読み込み済みの値は、テストが要素に置く)
    const tag = `v5-late-${seq++}`;
    let root!: ShadowRoot;
    const before = await notices(async () => { ({ root } = await page(`<${tag} data-wcs="value: lateOne"></${tag}>`, { lateOne: { theme: "light" } })); });
    expect(before).toEqual([]);
    const told = await notices(async () => {
      (root.querySelector(tag) as any).value = { theme: "dark" };
      customElements.define(tag, class extends HTMLElement {
        static wcBindable = {
          protocol: "wc-bindable", version: 1,
          properties: [{ name: "value", event: `${tag}:value-changed` }],
          inputs: [{ name: "storageKey" }, { name: "value" }],
        };
      });
      await customElements.whenDefined(tag);
    });
    expect(kinds(told)).toEqual(["storage-first-sync"]);
    expect(told[0]).toContain(`had loaded {"theme":"dark"}`);
    expect(told[0]).toContain(`what "lateOne" started with ({"theme":"light"})`);
  });

  it("定義の来ない要素と、定義されることのない名前（予約された名前）の要素は、そのままにする", async () => {
    const told = await notices(async () => {
      await page(`<v5-never-${seq++} data-wcs="value: label"></v5-never-${seq}>`, { label: "x" });
      // (予約された名前の要素にプロパティを束ねたページでは、core 自身の定義待ちも拒まれる: ここは後付けだけを呼ぶ)
      const reserved = document.createElement("font-face");
      hooks.ssrMark!({} as any, reserved, [{ kind: K_PROP, custom: true, name: "value", init: null, pattern: { path: "label" } } as any]);
      await flush();
    });
    expect(told).toEqual([]);
  });

  it("JSON にできない値と、長い値も、落ちずに短くして言う。束縛は書いたとおりに（#init= も）言う", async () => {
    const tag = storageLike();
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    const long = "x".repeat(80);
    const told = await notices(() => page(
      `<${tag} id="loop" data-wcs="value: looped"></${tag}><${tag} id="fn" data-wcs="value: fn"></${tag}>` +
      `<${tag} id="long" data-wcs="value#init=state: longOne; trigger#init=element: unusedTrigger"></${tag}>`,
      { looped: { a: 1 }, fn: { a: 1 }, longOne: "short", unusedTrigger: false },
      (root) => {
        (root.querySelector("#loop") as any).value = loop;
        (root.querySelector("#fn") as any).value = () => 1;
        (root.querySelector("#long") as any).value = long;
      },
    ));
    expect(kinds(told)).toEqual(["storage-first-sync", "storage-first-sync", "storage-first-sync"]);
    expect(told[0]).toContain("had loaded [object Object]");
    expect(told[1]).toContain("had loaded () => 1");
    expect(told[2]).toContain(`had loaded "${"x".repeat(36)}...`);
    expect(told[0]).toContain(`<${tag}>'s "value: looped" had loaded`);
    expect(told[2]).toContain(`<${tag}>'s "value#init=state: longOne" had loaded`);
  });

  it("まだ読めないパス（投げる getter、行のパス）は言わない", async () => {
    const tag = storageLike();
    const told = await notices(async () => {
      try {
        await page(
          `<${tag} id="bad" data-wcs="value: bad"></${tag}>`,
          { get bad() { throw new Error("not yet"); } },
          stored("#bad", { a: 1 }),
        );
      } catch { /* the binding of the throwing getter fails as it does without the add-on */ }
    });
    expect(told).toEqual([]);
  });
});

describe("束ねる前のページ: trigger・handle・attr.on*", () => {
  it("束ねた時点で真の trigger は、5.0 では要素が勝つと言う。偽・#init= 付きは言わない", async () => {
    const tag = storageLike();
    const told = await notices(() => page(
      `<${tag} data-wcs="trigger: goNow"></${tag}><${tag} data-wcs="trigger: later"></${tag}><${tag} data-wcs="trigger#init=state: pinned"></${tag}>`,
      { goNow: true, later: false, pinned: true },
    ));
    expect(kinds(told)).toEqual(["trigger-first-sync"]);
    expect(told[0]).toContain(`"goNow" is true when the page is bound`);
  });

  it("handle の出力を state のパスに束ねると、5.0 は拒むと言う（タグと出力ごとに 1 回）", async () => {
    const tag = storageLike();
    const told = await notices(() => page(
      `<${tag} data-wcs="stream: cam"></${tag}><${tag} data-wcs="stream: cam2"></${tag}>`,
      { cam: null, cam2: null },
    ));
    expect(kinds(told)).toEqual(["handle-as-value"]);
    expect(told[0]).toContain(`stream is a handle`);
  });

  it("attr.on*: は、ネイティブ要素でもカスタム要素でも、イベントの束縛に書くよう言う", async () => {
    const told = await notices(() => page(`<button data-wcs="attr.onClick: code">x</button>`, { code: "alert(1)" }));
    expect(kinds(told)).toEqual(["attr-on"]);
    expect(told[0]).toContain("Bind the event: onclick: with a method of the state");
  });

  it("ほかの束縛（属性・イベントのトークン・コマンド・テキスト）と、宣言の無い要素・ネイティブ要素は見ない", async () => {
    const tag = storageLike();
    const plainTag = `v5-plain-${seq++}`;
    customElements.define(plainTag, class extends HTMLElement {});
    const scoped = storageLike();
    const told = await notices(() => page(
      `<${tag} data-wcs="attr.title: label; command.save: $command.keep; eventToken.value: got"></${tag}>` +
      `<${plainTag} data-wcs="title: label"></${plainTag}><v5-undefined-${seq++} data-wcs="attr.title: label"></v5-undefined-${seq}>` +
      `<p data-wcs="textContent: label"></p><${scoped} id="scoped" data-wcs="value: scopedOne"></${scoped}>`,
      { label: "x", scopedOne: null, $commandTokens: ["keep"], $eventTokens: ["got"], $on: { got() {} } },
      // (a scoped registry's element names its registry)
      (root) => { (root.querySelector("#scoped") as any).customElementRegistry = customElements; },
    ));
    expect(told).toEqual([]);
  });

  it("配列でない宣言・空の項目のある宣言の要素も、落とさずに読み飛ばす", async () => {
    const bare = `v5-bare-${seq++}`;
    customElements.define(bare, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1 };
    });
    const holes = `v5-holes-${seq++}`;
    customElements.define(holes, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [null], inputs: [null] };
    });
    const told = await notices(async () => {
      for (const tag of [bare, holes]) {
        try {
          await page(`<${tag} data-wcs="value: label; trigger: label; stream: label"></${tag}>`, { label: "x" });
        } catch { /* a declaration the core refuses is refused as before */ }
      }
    });
    expect(told).toEqual([]);
  });

  it("ルートから読めないパス（行のパス、$ の名前）に束ねたものは、後付けでは見ない", async () => {
    const tag = storageLike();
    const told = await notices(async () => {
      try {
        await page(`<${tag} data-wcs="value: .row"></${tag}><${tag} id="dollar" data-wcs="trigger: $1"></${tag}>`, { a: 1 }, (root) => { (root.querySelector(tag) as any).value = { a: 2 }; });
      } catch { /* a row path outside a row fails as before */ }
    });
    expect(told).toEqual([]);
  });

  it("同じエンジンが state をもう一度受け取っても、$postUpdate を包むのは 1 回", () => {
    const calls: string[] = [];
    const engine = { api: { $postUpdate: (path: string) => { calls.push(path); } } } as any;
    hooks.declare!(engine, {});
    const once = engine.api.$postUpdate;
    hooks.declare!(engine, {});
    expect(engine.api.$postUpdate).toBe(once);
    engine.api.$postUpdate("plain");
    expect(calls).toEqual(["plain"]);
  });

  it("書き損じた data-wcs は、後付けでは落とさない（ページは今までどおり束縛で失敗する）", async () => {
    const tag = storageLike();
    const told = await notices(async () => {
      try {
        await page(`<${tag} data-wcs="value: a; value"></${tag}>`, { a: 1 });
      } catch { /* the page fails as it does without the add-on */ }
    });
    expect(told).toEqual([]);
  });

  it("ルートでないエンジン（要素を持たない）と、ほかの段階では何もしない", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      hooks.element!({ element: null } as any, "mounting");
      hooks.element!({ element: null } as any, "connected");
      hooks.element!({ element: document.createElement("wcs-state") } as any, "disconnected");
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("束ねる所が渡すのが束縛の一覧でないとき（テキストの束縛、テンプレートの目印）は何もしない", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      hooks.ssrMark!({} as any, document.createTextNode("{{ a }}"), "a");
      hooks.ssrMark!({} as any, document.createComment("for"), document.createElement("template"));
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  // src/features/v5-migration.ts は dom/view.ts を import しない（分割ビルドの core が 1 チャンク増える）ので、
  // 束縛の種類の番号を自分で持つ。番号を変えるなら両方を変える
  it("束縛の種類の番号は dom/view.ts のものと同じ", () => {
    expect([K_PROP, K_ATTR]).toEqual([1, 3]);
  });
});

describe("要素が書くもの: 数値の入力と javascript: の URL", () => {
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  };

  it("type=\"number\" の欄が数値を文字列に書き換えると、5.0 は数値を書くと言う", async () => {
    const { root } = await page(`<input type="number" data-wcs="value: quantity">`, { quantity: 5 });
    const told = await notices(async () => { type(root.querySelector("input")!, "7"); });
    expect(kinds(told)).toEqual(["number-input"]);
    expect(told[0]).toContain(`"quantity" held the number 5, and <input type="number"> wrote the string "7"`);
    expect(told[0]).toContain("valueAsNumber: quantity");
  });

  it("文字の欄、もとが文字列のパス、コードからの書き込みは言わない", async () => {
    const { root, write } = await page(
      `<input id="text" type="text" data-wcs="value: asText"><input id="num" type="number" data-wcs="value: wasString">`,
      { asText: 5, wasString: "5", byCode: 5 },
    );
    expect(await notices(async () => { type(root.querySelector("#text")!, "7"); })).toEqual([]);
    expect(await notices(async () => { type(root.querySelector("#num")!, "7"); })).toEqual([]);
    expect(await notices(() => write((s) => { s.byCode = "7"; }))).toEqual([]);
  });

  it("束ねた href / src が javascript: の URL を持つと、5.0 は拒むと言う（種でも、後からの書き込みでも）", async () => {
    const seeded = await notices(() => page(`<a data-wcs="href: link">x</a>`, { link: "javascript:alert(1)" }));
    expect(kinds(seeded)).toEqual(["javascript-url"]);
    expect(seeded[0]).toContain(`got a javascript: URL ("javascript:alert(1)")`);
    const { write } = await page(`<img data-wcs="attr.src: pic">`, { pic: "/a.png" });
    const later = await notices(() => write((s) => { s.pic = " JavaScript:void(0)"; }));
    expect(kinds(later)).toEqual(["javascript-url"]);
  });

  it("束ねていない javascript: のリンク、ふつうの URL、URL でない所への書き込みは言わない", async () => {
    const { write } = await page(
      `<a href="javascript:void(0)" data-wcs="textContent: label">x</a><area data-wcs="href: ok"><p data-wcs="textContent: note"></p>`,
      { label: "open", ok: "/page", note: "" },
    );
    expect(await notices(() => write((s) => { s.note = "javascript:alert(1)"; }))).toEqual([]);
    expect(await notices(() => write((s) => { s.ok = "/other"; }))).toEqual([]);
    // 途中に javascript: を含むだけの URL は、javascript: の URL ではない
    expect(await notices(() => write((s) => { s.ok = "/go?next=javascript:alert(1)"; s.note = "javascript:x"; }))).toEqual([]);
  });

  it("src だけが javascript: の URL でも、長い data-wcs は短くして言う", async () => {
    const text = "attr.src: frameUrl; attr.alt: aVeryLongPathNameThatMakesTheBindingTextLongerThanSixty";
    const told = await notices(() => page(
      `<source href="/ok" data-wcs="${text}">`,
      { frameUrl: "javascript:void(0)", aVeryLongPathNameThatMakesTheBindingTextLongerThanSixty: "" },
    ));
    expect(kinds(told)).toEqual(["javascript-url"]);
    expect(told[0]).toContain(`<source data-wcs="${text.slice(0, 57)}...">`);
    expect(told[0]).toContain(`got a javascript: URL ("javascript:void(0)")`);
  });

  it("要素を持たないエンジンの drain の後は何もしない", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const engine = { element: null } as any;
      hooks.written!(engine, { path: "x" } as any, null, undefined, "javascript:x", true);
      hooks.drained!(engine);
      hooks.drained!(engine);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("ブラウザが送るフォーム（submit-default）", () => {
  // (a submit does not leave a shadow root: these pages are the document's)
  let host: HTMLElement | null = null;
  async function light(html: string, state: Record<string, any>) {
    host = document.createElement("div");
    host.innerHTML = `<wcs-state></wcs-state>${html}`;
    const el = host.querySelector("wcs-state") as any;
    el.setInitialState(state);
    document.body.appendChild(host);
    await el.connectedCallbackPromise;
    await getBindingsReady(document);
    await flush();
    return host;
  }
  afterEach(() => {
    host?.remove();
    host = null;
    engines.delete(document);
    sessionStorage.clear();
  });
  const submit = (form: Element, init: Record<string, unknown> = {}) =>
    form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true, ...init }));

  it("action も method も無いフォームが防がれずに送られると、#prevent を言い、次の読み込みのために覚えておく", async () => {
    const page = await light(`<form id="send-a" data-wcs="onsubmit: save"><button>go</button></form>`, { saved: 0, save() { this.saved++; } });
    const told = await notices(async () => { submit(page.querySelector("form")!); });
    expect(kinds(told)).toEqual(["submit-default"]);
    expect(told[0]).toContain(`<form data-wcs="onsubmit: save">: nothing prevented the submission`);
    expect(told[0]).toContain("onsubmit#prevent:");
    expect(sessionStorage.getItem("wcs:v5-migration:submit")).toBe(`<form data-wcs="onsubmit: save">`);
  });

  it("#prevent、ハンドラの preventDefault、action、method、formaction のあるものは言わない", async () => {
    const page = await light(
      `<form id="p" data-wcs="onsubmit#prevent: keep"></form><form id="h" data-wcs="onsubmit: stop"></form>` +
      `<form id="a" action="/x" data-wcs="onsubmit: keep"></form><form id="m" method="get" data-wcs="onsubmit: keep"></form>` +
      `<form id="f" data-wcs="onsubmit: keep"><button id="fa" formaction="/y">a</button><button id="fm" formmethod="post">m</button></form>` +
      `<form id="plain"></form><div id="not-a-form" data-wcs="onsubmit: keep"></div>`,
      { keep() {}, stop(e: Event) { e.preventDefault(); } },
    );
    const told = await notices(async () => {
      for (const id of ["p", "h", "a", "m", "plain", "not-a-form"]) submit(page.querySelector(`#${id}`)!);
      submit(page.querySelector("#f")!, { submitter: page.querySelector("#fa") });
      submit(page.querySelector("#f")!, { submitter: page.querySelector("#fm") });
    });
    expect(told).toEqual([]);
    expect(sessionStorage.getItem("wcs:v5-migration:submit")).toBeNull();
  });

  it("保存できないフレームでも、その場の警告は出る", async () => {
    const page = await light(`<form data-wcs="onsubmit: saveToo"></form>`, { saveToo() {} });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    try {
      const told = await notices(async () => { submit(page.querySelector("form")!); });
      expect(kinds(told)).toEqual(["submit-default"]);
    } finally {
      set.mockRestore();
    }
  });
});
