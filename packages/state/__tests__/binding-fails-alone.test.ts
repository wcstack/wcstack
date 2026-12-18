/**
 * binding-fails-alone.test.ts — 5.0 (#834): what a custom element's class refuses — a member it does not declare, an
 * `#init=` its shape does not allow, a handle bound as a value, a command or a property it lacks, a spread or a token on
 * a class without a declaration — fails that binding alone, whenever the class arrives (dom/wc.ts `whenDefined`).
 *
 * Up to 4.x the scope of the failure followed the order the scripts arrived in: a class defined before the page was
 * bound failed the whole page for it (nothing was drawn, the unrelated elements included), and one defined after failed
 * the binding. The law here is that both orders end the same, at the root, in a row and in a branch.
 * What the markup alone decides (a modifier list, a native element) still fails the page to initialize.
 * The core alone (no diagnostics add-on): errors read as numbered messages.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";
import { M } from "../src/messages";

const flush = () => new Promise((r) => setTimeout(r, 0));
const BINDER_KEY = Symbol.for("wcstack.binder");
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface Refusal {
  /** The class's `static wcBindable`; null for a class that has none. */
  bindable: Record<string, unknown> | null;
  /** The binding the class refuses. */
  wiring: string;
  /** The refusal, as the core words it. */
  message: (tag: string) => string;
}

const declaration = (more: Record<string, unknown>): Record<string, unknown> =>
  ({ protocol: "wc-bindable", version: 1, properties: [], inputs: [{ name: "label" }], ...more });

const REFUSALS: Record<string, Refusal> = {
  "宣言に無いメンバー": {
    bindable: declaration({}),
    wiring: "prompt: text",
    message: (tag) => `[@wcstack/state] #${M.MemberUndeclared} "prompt" "${tag}"`,
  },
  "出力だけのメンバーへの #init=state": {
    bindable: declaration({ properties: [{ name: "status", event: "fails-alone:status" }] }),
    wiring: "status#init=state: text",
    message: () => `[@wcstack/state] #${M.InitIncompatible} "state" "status"`,
  },
  "handle の出力をパスに束ねる": {
    bindable: declaration({ properties: [{ name: "stream", event: "fails-alone:stream", semantics: "handle" }] }),
    wiring: "stream: text",
    message: (tag) => `[@wcstack/state] #${M.HandleBound} "stream" "${tag}"`,
  },
  "宣言の無いクラスへの command.": {
    bindable: null,
    wiring: "command.go: $command.t",
    message: (tag) => `[@wcstack/state] #${M.NoBindable} "${tag}" "command.go"`,
  },
  "宣言に無いコマンド": {
    bindable: declaration({ commands: [{ name: "go" }] }),
    wiring: "command.stop: $command.t",
    message: (tag) => `[@wcstack/state] #${M.NoCommand} "${tag}" "stop"`,
  },
  // (not the class's refusal, but found where the class's are: once the binding is attached, after the wait for the class)
  "state が宣言していないトークンを右辺に書いた command.": {
    bindable: declaration({ commands: [{ name: "go" }] }),
    wiring: "command.go: $command.nope",
    message: () => `[@wcstack/state] #${M.CommandTokenUndeclared} "nope"`,
  },
  "宣言の無いクラスへの eventToken.": {
    bindable: null,
    wiring: "eventToken.value: made",
    message: (tag) => `[@wcstack/state] #${M.NoBindable} "${tag}" "eventToken.value"`,
  },
  "宣言に無いプロパティへの eventToken.": {
    bindable: declaration({}),
    wiring: "eventToken.nope: made",
    message: (tag) => `[@wcstack/state] #${M.NoProperty} "${tag}" "nope"`,
  },
  "宣言の無いクラスへのスプレッド": {
    bindable: null,
    wiring: "...: obj",
    message: (tag) => `[@wcstack/state] #${M.SpreadNoBindable} "${tag}" ${JSON.stringify('"...: obj"')}`,
  },
};

/** Where the element is, with how many of it the page draws. */
const PLACES: Record<string, [(el: string) => string, number]> = {
  "ルート直下": [(el) => el, 1],
  "for: の行": [(el) => `<template data-wcs="for: rows">${el}</template>`, 2],
  "if: の分岐": [(el) => `<template data-wcs="if: shown">${el}</template>`, 1],
};

function classOf(r: Refusal): CustomElementConstructor {
  const cls = class extends HTMLElement {
    label = "";
    status = "own";
    stream: unknown = null;
    go(): void {}
  };
  if (r.bindable) (cls as any).wcBindable = r.bindable;
  return cls;
}

interface Outcome {
  /** The page's own binding, beside the element: drawn, and still following the state. */
  drawn: string | null;
  /** The element's other binding (a declared input), per element. */
  labels: unknown[];
  /** What `reportError()` heard: the cause of each failed binding. */
  reports: string[];
  /** What `$errorCallback` heard: the message, the path and the binding's type. */
  heard: [string, string, string][];
}

/**
 * Draws the page with the class defined before it is bound, or after, and writes to the state once both are there.
 * The tag is written `<tag>` in what comes back, so that two runs compare.
 */
async function run(r: Refusal, place: string, order: "before" | "after"): Promise<Outcome & { tag: string; count: number }> {
  const tag = `fails-alone-${seq++}`;
  const [around, count] = PLACES[place];
  const reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  const heard: [string, string, string][] = [];
  const named = (text: string): string => text.replaceAll(tag, "<tag>");
  if (order === "before") customElements.define(tag, classOf(r));
  // (a declared input beside the refused binding, where the class declares one)
  const wiring = r.bindable ? `${r.wiring}; label: label` : r.wiring;
  const h = document.createElement(`fails-alone-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${around(`<${tag} data-wcs="${wiring}"></${tag}>`)}<p data-wcs="textContent: other"></p>`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState({
    $commandTokens: ["t"],
    $eventTokens: ["made"],
    text: "t", label: "L", other: "ok", obj: {}, rows: [1, 2], shown: true,
    $errorCallback(e: Error, info: { path: string; bindingType: string }) { heard.push([named(e.message), info.path, info.bindingType]); },
  });
  document.body.appendChild(h);
  // the page initializes, in both orders
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  if (order === "after") {
    customElements.define(tag, classOf(r));
    await flush();
  }
  el.createState("writable", (s: any) => { s.other = "ok 2"; s.label = "L 2"; });
  await flush();
  return {
    tag, count,
    drawn: root.querySelector("p")!.textContent,
    labels: [...root.querySelectorAll(tag)].map((c) => (c as any).label),
    reports: reported.mock.calls.map((c) => named(((c[0] as Error).cause as Error).message)),
    heard,
  };
}

describe.each(Object.keys(REFUSALS))("カスタム要素のクラスが断る束縛: %s", (name) => {
  const r = REFUSALS[name];

  it.each(Object.keys(PLACES))("%s: その束縛だけが失敗して報告され、ページは初期化される。クラスが先に定義されても後でも同じ", async (place) => {
    const before = await run(r, place, "before");
    vi.unstubAllGlobals();
    const after = await run(r, place, "after");
    const message = r.message("<tag>");
    for (const { tag: _tag, count, ...outcome } of [before, after]) {
      expect(outcome.drawn).toBe("ok 2");
      expect(outcome.labels).toEqual(Array(count).fill(r.bindable ? "L 2" : ""));
      expect(outcome.reports).toEqual(Array(count).fill(message));
      expect(outcome.heard.map((x) => x[0])).toEqual(Array(count).fill(message));
    }
    // the same end, whichever arrived first
    const { tag: _b, ...first } = before;
    const { tag: _a, ...second } = after;
    expect(first).toEqual(second);
  });
});

describe("後から挿入された内容（binder の bind()）", () => {
  it("断られた束縛より後ろの束縛も当たる（4.x は、そこで残りを束ねるのをやめた）", async () => {
    const tag = `fails-alone-${seq++}`;
    customElements.define(tag, classOf(REFUSALS["宣言に無いメンバー"]));
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const h = document.createElement(`fails-alone-page-${seq++}`);
    const root = h.attachShadow({ mode: "open" });
    root.innerHTML = `<wcs-state></wcs-state><main></main>`;
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState({ text: "t", label: "L", other: "ok" });
    document.body.appendChild(h);
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    const section = document.createElement("section");
    section.innerHTML = `<${tag} data-wcs="prompt: text; label: label"></${tag}><p data-wcs="textContent: other"></p>`;
    root.querySelector("main")!.appendChild(section);
    expect(() => (globalThis as any)[BINDER_KEY].bind(section)).not.toThrow();
    // (reported by the time bind() returns: nothing waits for a later drain)
    expect(reported.mock.calls.map((c) => ((c[0] as Error).cause as Error).message)).toEqual([`[@wcstack/state] #${M.MemberUndeclared} "prompt" "${tag}"`]);
    expect((section.querySelector(tag) as any).label).toBe("L");
    expect(section.querySelector("p")!.textContent).toBe("ok");
  });
});

describe("今までどおりページの初期化が失敗するもの（マークアップだけで決まる誤り）", () => {
  /** The message the page fails to initialize with ("(initialized)" when it does not fail). */
  async function failure(html: string, define?: () => void): Promise<string> {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("reportError", vi.fn());
    const h = document.createElement(`fails-alone-page-${seq++}`);
    const root = h.attachShadow({ mode: "open" });
    root.innerHTML = `<wcs-state></wcs-state>${html}`;
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState({ text: "t", $commandTokens: ["t"] });
    define?.();
    document.body.appendChild(h);
    try {
      await el.connectedCallbackPromise;
      return "(initialized)";
    } catch (e) {
      return (e as Error).message;
    }
  }

  it("カスタム要素でも、修飾子の書き方の誤りはクラスの有無に関わらず初期化の失敗（どちらの順でも同じ）", async () => {
    const defined = `fails-alone-${seq++}`;
    const never = `fails-alone-${seq++}`;
    const html = (tag: string): string => `<${tag} data-wcs="label#foo=1: text"></${tag}>`;
    const message = `[@wcstack/state] #${M.ModifierUnknown} "foo" "foo=1"`;
    expect(await failure(html(defined), () => customElements.define(defined, classOf(REFUSALS["宣言に無いメンバー"])))).toBe(message);
    expect(await failure(html(never))).toBe(message);
  });

  it("ネイティブ要素が断る束縛（後付けの無い command.）は、初期化の失敗", async () => {
    expect(await failure(`<dialog data-wcs="command.showModal: $command.t"></dialog>`)).toBe(`[@wcstack/state] #${M.NoBindable} "dialog" "command.showModal"`);
  });
});
