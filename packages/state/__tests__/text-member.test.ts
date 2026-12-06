/**
 * text-member.test.ts — 5.0 (#843): `text:` on a custom element whose `static wcBindable` declares a member named `text`
 * binds that member (dom/plan.ts specFor, dom/view.ts attachCustomOrPlain).
 *
 * `text:` is the short form of `textContent:`. Up to 4.x it was read so on every element, before the element's class
 * was looked at: on an element with a declaration `textContent` is not a member, so the binding was refused (#38, naming
 * a `textContent` the page did not write), and a member named `text` could be bound only through a spread.
 * `<wcs-clipboard>` declares one — its README's `text: pasted` could not be written.
 *
 *   - the class declares `text`            → the member is bound, with its direction and authority
 *   - the class declares, without a `text` → refused as any undeclared member is (#38, naming `text`)
 *   - the class has no declaration         → `textContent`, as on a native element
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, diagnostics, getBindingsReady, installFeatures } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([diagnostics]);
  bootstrapState();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** An element whose `text` is an output and an input: what it was given, in order. */
function twoWay(tag: string): CustomElementConstructor {
  return class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: [{ name: "text", event: `${tag}:text` }],
      inputs: [{ name: "text" }],
    };
    writes: unknown[] = [];
    _text: unknown = "from the element";
    get text(): unknown {
      return this._text;
    }
    set text(v: unknown) {
      this.writes.push(v);
      this._text = v;
    }
    say(v: string): void {
      this._text = v;
      this.dispatchEvent(new CustomEvent(`${tag}:text`, { detail: v }));
    }
  };
}

/** An element whose `text` is an output only — `<wcs-clipboard>`'s shape. */
function outputOnly(tag: string): CustomElementConstructor {
  return class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "text", event: `${tag}:text` }] };
    text = "";
    read(v: string): void {
      this.text = v;
      this.dispatchEvent(new CustomEvent(`${tag}:text`, { detail: v }));
    }
  };
}

/** An element with a declaration that has no `text`. */
function withoutText(): CustomElementConstructor {
  return class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], inputs: [{ name: "label" }] };
    label = "";
  };
}

/** The page, and what its bindings reported as they failed (`reportError()`: the cause's message). */
async function page(html: string, state: Record<string, any>, define?: () => void) {
  const reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  const h = document.createElement(`text-member-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  if (define) {
    define();
    await flush();
  }
  const read = (path: string): unknown => {
    let v: unknown;
    el.createState("readonly", (s: any) => { v = s[path]; });
    return v;
  };
  const write = async (fn: (s: any) => void) => {
    el.createState("writable", fn);
    await flush();
  };
  return { root, read, write, refusals: () => reported.mock.calls.map((c) => String(((c[0] as Error).cause as Error).message)) };
}

describe("text: — 要素のクラスが text というメンバーを宣言している", () => {
  it("両方向のメンバー: state の値が要素の text に書かれ、要素のイベントが state に戻る。textContent には触れない", async () => {
    const tag = `text-two-way-${seq++}`;
    customElements.define(tag, twoWay(tag));
    const { root, read, write, refusals } = await page(`<${tag} data-wcs="text: said"></${tag}>`, { said: "from the state" });
    const box = root.querySelector(tag) as any;
    expect(refusals()).toEqual([]);
    expect(box.writes).toEqual(["from the state"]);
    expect(box.textContent).toBe("");
    box.say("spoken");
    await flush();
    expect(read("said")).toBe("spoken");
    await write((s) => { s.said = "again"; });
    expect(box.writes).toEqual(["from the state", "again"]);
    expect(box.textContent).toBe("");
  });

  it("出力だけのメンバー（<wcs-clipboard> の text の形）: 要素の値が state に届く", async () => {
    const tag = `text-output-${seq++}`;
    customElements.define(tag, outputOnly(tag));
    const { root, read, refusals } = await page(`<${tag} data-wcs="text: pasted"></${tag}><p data-wcs="textContent: pasted"></p>`, { pasted: "seed" });
    const clip = root.querySelector(tag) as any;
    expect(refusals()).toEqual([]);
    // (an output's first sync is the element's: its empty string)
    expect(read("pasted")).toBe("");
    clip.read("from the clipboard");
    await flush();
    expect(read("pasted")).toBe("from the clipboard");
    expect(root.querySelector("p")!.textContent).toBe("from the clipboard");
    expect(clip.textContent).toBe("");
  });

  it("修飾子はメンバーのもの: #init=element は要素の値を読み、#ro は書き戻さない", async () => {
    const tag = `text-two-way-${seq++}`;
    customElements.define(tag, twoWay(tag));
    const { root, read } = await page(
      `<${tag} class="a" data-wcs="text#init=element: a"></${tag}><${tag} class="b" data-wcs="text#ro: b"></${tag}>`,
      { a: "from the state", b: "from the state" },
    );
    expect(read("a")).toBe("from the element");
    expect((root.querySelector(".a") as any).writes).toEqual([]);
    const b = root.querySelector(".b") as any;
    expect(b.writes).toEqual(["from the state"]);
    b.say("spoken");
    await flush();
    expect(read("b")).toBe("from the state");
  });

  it("クラスが後から定義されても同じ", async () => {
    const tag = `text-two-way-${seq++}`;
    const { root, read, refusals } = await page(`<${tag} data-wcs="text: said"></${tag}>`, { said: "from the state" }, () => customElements.define(tag, twoWay(tag)));
    const box = root.querySelector(tag) as any;
    expect(refusals()).toEqual([]);
    expect(box.writes).toEqual(["from the state"]);
    expect(box.textContent).toBe("");
    box.say("spoken");
    await flush();
    expect(read("said")).toBe("spoken");
  });

  it("for: の行の中でも、行のパスに束ねられる", async () => {
    const tag = `text-two-way-${seq++}`;
    customElements.define(tag, twoWay(tag));
    const { root, read, refusals } = await page(`<template data-wcs="for: rows"><${tag} data-wcs="text: .said"></${tag}></template>`, { rows: [{ said: "a" }, { said: "b" }] });
    const boxes = [...root.querySelectorAll(tag)] as any[];
    expect(refusals()).toEqual([]);
    expect(boxes.map((b) => b.writes)).toEqual([["a"], ["b"]]);
    boxes[1].say("B");
    await flush();
    expect(read("rows.1.said")).toBe("B");
  });

  it("スプレッドの後に書いた text: は、スプレッドの text より優先される（後が勝つ）", async () => {
    const tag = `text-two-way-${seq++}`;
    customElements.define(tag, twoWay(tag));
    const { root, read, write } = await page(`<${tag} data-wcs="...: box; text: said"></${tag}>`, { box: { text: "from the spread" }, said: "from the name" });
    const box = root.querySelector(tag) as any;
    expect(box.writes).toEqual(["from the name"]);
    await write((s) => { s["box.text"] = "the spread, later"; });
    expect(box.writes).toEqual(["from the name"]);
    box.say("spoken");
    await flush();
    expect([read("said"), read("box.text")]).toEqual(["spoken", "the spread, later"]);
  });

  it("textContent: と書いた束縛は、text を宣言した要素でも今までどおり拒む（#38。メンバーの名前ではない）", async () => {
    const tag = `text-two-way-${seq++}`;
    customElements.define(tag, twoWay(tag));
    const { root, refusals } = await page(`<${tag} data-wcs="textContent: said"></${tag}>`, { said: "from the state" });
    expect(refusals()).toEqual([expect.stringContaining(`[wcs/tag-member-unknown] "textContent" is not a wcBindable member of <${tag}>.`)]);
    expect((root.querySelector(tag) as any).writes).toEqual([]);
  });
});

describe("text: — 宣言はあるが、text というメンバーが無い", () => {
  it("宣言に無いメンバーとして拒む（#38）。文面は、ページに書いた text を名指す（4.x は textContent と言った）", async () => {
    const tag = `text-absent-${seq++}`;
    customElements.define(tag, withoutText());
    const { root, refusals } = await page(`<${tag} data-wcs="text: said; label: said"></${tag}>`, { said: "from the state" });
    const el = root.querySelector(tag) as any;
    expect(refusals()).toEqual([
      `[@wcstack/state] [wcs/tag-member-unknown] "text" is not a wcBindable member of <${tag}>. Bind a property or an input its static wcBindable declares; an attribute of the tag is written in the markup (text="…") or bound as attr.text:. ` +
      `If the element does take "text", its declaration is what lacks it: the element's author adds { name: "text" } to inputs. ` +
      "text: is textContent: only on an element without a declaration. Validate statically: npx @wcstack/lint <file>.",
    ]);
    // (the element's other binding is made, and nothing is written as its content)
    expect(el.label).toBe("from the state");
    expect(el.textContent).toBe("");
  });

  it("クラスが後から定義されても同じ文面", async () => {
    const tag = `text-absent-${seq++}`;
    const { refusals } = await page(`<${tag} data-wcs="text: said"></${tag}>`, { said: "x" }, () => customElements.define(tag, withoutText()));
    expect(refusals()).toEqual([expect.stringContaining(`[wcs/tag-member-unknown] "text" is not a wcBindable member of <${tag}>.`)]);
  });
});

describe("text: — 宣言の無い要素では、今までどおり textContent", () => {
  it("宣言の無いカスタム要素: textContent に書く（クラスが先でも後でも）", async () => {
    const first = `text-plain-${seq++}`;
    customElements.define(first, class extends HTMLElement {});
    const later = `text-plain-${seq++}`;
    const { root, write, refusals } = await page(
      `<${first} data-wcs="text: said"></${first}><${later} data-wcs="text: said"></${later}>`,
      { said: "from the state" },
      () => customElements.define(later, class extends HTMLElement {}),
    );
    expect(refusals()).toEqual([]);
    expect([first, later].map((tag) => root.querySelector(tag)!.textContent)).toEqual(["from the state", "from the state"]);
    await write((s) => { s.said = "again"; });
    expect([first, later].map((tag) => root.querySelector(tag)!.textContent)).toEqual(["again", "again"]);
    // (not a property named `text`)
    expect("text" in root.querySelector(first)!).toBe(false);
  });

  it("ネイティブ要素: textContent に書く", async () => {
    const { root } = await page(`<p data-wcs="text: said"></p>`, { said: "from the state" });
    expect(root.querySelector("p")!.textContent).toBe("from the state");
  });
});

describe("text: を書いた要素の子", () => {
  // `text:` は、要素のクラスを見る前に「中身を書く束縛」として読む（子を束ねるかは、マークアップを読む時点で決まる）。
  // text がメンバーだった場合も、子は束ねられないまま: 子に束縛を持たせるなら、メンバーはスプレッドで束ねる
  it("text がメンバーでも textContent でも、子は束ねない（textContent: と同じ）。スプレッドで束ねた要素の子は束ねる", async () => {
    const member = `text-two-way-${seq++}`;
    customElements.define(member, twoWay(member));
    const plain = `text-plain-${seq++}`;
    customElements.define(plain, class extends HTMLElement {});
    const { root } = await page(
      `<${member} class="named" data-wcs="text: said"><i data-wcs="textContent: other"></i></${member}>` +
      `<${member} class="spread" data-wcs="...: box"><i data-wcs="textContent: other"></i></${member}>` +
      `<${plain} data-wcs="text: said"><i data-wcs="textContent: other"></i></${plain}>`,
      { said: "from the state", other: "child", box: { text: "from the spread" } },
    );
    expect(root.querySelector(".named i")!.textContent).toBe("");
    expect(root.querySelector(".spread i")!.textContent).toBe("child");
    expect((root.querySelector(".spread") as any).writes).toEqual(["from the spread"]);
    // (the content was replaced)
    expect(root.querySelector(plain)!.innerHTML).toBe("from the state");
  });
});
