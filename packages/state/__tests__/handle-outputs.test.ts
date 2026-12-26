/**
 * handle-outputs.test.ts — 5.0: an output declared `semantics: "handle"` (a live resource: `<wcs-camera>`'s
 * `streamReady`) is not bound to a path of the state (dom/wc.ts `members`; docs/v5-direction-2026-11.md §3.1.6、
 * 2026-11-28 の著者の決定。docs/migration-v5.md#handle-as-value)。4.x は束ね、スナップショットも DevTools も SSR も
 * 運べないオブジェクトが state に入った。`eventToken.<出力>:` では受け取れる。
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
  vi.restoreAllMocks();
});

/** A live resource: what no snapshot carries. */
class Stream {}

/** The class of an element like `<wcs-camera>`: a handle, a value and an input. */
function cameraClass(tag: string): CustomElementConstructor {
  return class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: [
        { name: "stream", event: `${tag}:stream`, semantics: "handle" },
        { name: "active", event: `${tag}:active` },
      ],
      inputs: [{ name: "label" }],
    };
    stream: unknown = new Stream();
    active = true;
    label = "";
    /** The stream is ready: the element's two events. */
    ready(stream: Stream): void {
      this.stream = stream;
      this.dispatchEvent(new CustomEvent(`${tag}:stream`, { detail: stream }));
      this.dispatchEvent(new CustomEvent(`${tag}:active`, { detail: true }));
    }
  };
}

function camera(): string {
  const tag = `handle-cam-${seq++}`;
  customElements.define(tag, cameraClass(tag));
  return tag;
}

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`handle-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  const read = (path: string): unknown => {
    let v: unknown;
    el.createState("readonly", (s: any) => { v = s[path]; });
    return v;
  };
  const write = async (fn: (s: any) => void) => {
    el.createState("writable", fn);
    await flush();
  };
  return { root, el, read, write };
}

/**
 * The page, which initializes, and what its refused bindings reported (the failure of a binding goes to
 * `reportError()` as `binding "…" failed to apply. Error: <the cause's message>`).
 */
async function refused(html: string, state: Record<string, any>) {
  const reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  const p = await page(html, state);
  return { ...p, messages: () => reported.mock.calls.map((c) => String((c[0] as Error).message)) };
}

const text = (tag: string): string =>
  `[@wcstack/state] [wcs/handle-bound-as-value] "stream" of <${tag}> is a live resource (a handle), not a value: it is not bound to a path of the state (5.0). ` +
  "Receive it with eventToken.stream: and hand it to the next element as a command argument. Validate statically: npx @wcstack/lint <file>.";

describe("handle の出力をパスに束ねる（5.0 は拒む）", () => {
  // 5.0 の初めの版と 4.x の「宣言に無いメンバー」は、クラスが先に定義されているとページの初期化ごと失敗した（#834）:
  // スクリプトの届く順で、ページが描かれるかどうかが変わった
  it("要素のクラスが先に定義されていても、その束縛だけが失敗して報告され、ページは初期化される。eventToken で受けるよう言う", async () => {
    const tag = camera();
    const { root, read, messages } = await refused(
      `<${tag} data-wcs="stream: cam.stream; active: cam.active; label: cam.label"></${tag}><p data-wcs="textContent: cam.label"></p>`,
      { cam: { stream: "seed", active: false, label: "front" } },
    );
    expect(messages()).toEqual([expect.stringContaining(text(tag))]);
    expect(messages()[0]).toContain('binding "prop: cam.stream" failed to apply.');
    // the element's other bindings, and the page's, are made
    expect((root.querySelector(tag) as any).label).toBe("front");
    expect(read("cam.active")).toBe(true);
    expect(read("cam.stream")).toBe("seed");
    expect(root.querySelector("p")!.textContent).toBe("front");
  });

  it("修飾子（#ro・#init=）を付けても、同じ", async () => {
    const tag = camera();
    for (const left of ["stream#ro", "stream#init=element", "stream#init=none"]) {
      const { read, messages } = await refused(`<${tag} data-wcs="${left}: s"></${tag}>`, { s: null });
      expect(messages(), left).toEqual([expect.stringContaining(text(tag))]);
      expect(read("s"), left).toBeNull();
      vi.unstubAllGlobals();
    }
  });

  it("クラスが後から定義されても同じ: その束縛だけが失敗して報告され、ほかの束縛とパスの値はそのまま", async () => {
    const tag = `handle-late-${seq++}`;
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const { root, read, write } = await page(
      `<${tag} data-wcs="stream: cam.stream; active: cam.active; label: cam.label"></${tag}><p data-wcs="textContent: cam.label"></p>`,
      { cam: { stream: "seed", active: false, label: "front" } },
    );
    customElements.define(tag, cameraClass(tag));
    await flush();
    const el = root.querySelector(tag) as any;
    expect(reported.mock.calls.map((c) => String((c[0] as Error).message))).toEqual([expect.stringContaining(`[wcs/handle-bound-as-value] "stream" of <${tag}>`)]);
    expect(el.label).toBe("front");
    expect(read("cam.active")).toBe(true);
    el.ready(new Stream());
    await flush();
    expect(read("cam.stream")).toBe("seed");
    await write((s) => { s["cam.label"] = "back"; });
    expect(el.label).toBe("back");
    expect(root.querySelector("p")!.textContent).toBe("back");
  });

  it("for: の行では、その束縛が行ごとに失敗して報告され、行のほかの束縛は当たる", async () => {
    const tag = camera();
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const { root, read } = await page(
      `<template data-wcs="for: cams"><div><${tag} data-wcs="stream: .stream; label: .label"></${tag}><b data-wcs="textContent: .label"></b></div></template>`,
      { cams: [{ label: "a", stream: null }, { label: "b", stream: null }] },
    );
    expect([...root.querySelectorAll("b")].map((b) => b.textContent)).toEqual(["a", "b"]);
    expect([...root.querySelectorAll(tag)].map((c) => (c as any).label)).toEqual(["a", "b"]);
    expect(reported.mock.calls.every((c) => String((c[0] as Error).message).includes("[wcs/handle-bound-as-value]"))).toBe(true);
    expect(reported).toHaveBeenCalled();
    expect(read("cams")).toEqual([{ label: "a", stream: null }, { label: "b", stream: null }]);
  });
});

describe("handle の受け取り方", () => {
  it("eventToken.<出力>: が $on のハンドラに届け、コマンドの引数として次の要素へ渡せる（state には入らない）", async () => {
    const tag = camera();
    const sink = `handle-sink-${seq++}`;
    const got: unknown[] = [];
    customElements.define(sink, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], commands: [{ name: "attachStream" }] };
      attachStream(stream: unknown): void {
        got.push(stream);
      }
    });
    const { root, read } = await page(
      `<${tag} data-wcs="eventToken.stream: gotStream; active: active"></${tag}><${sink} data-wcs="command.attachStream: $command.feed"></${sink}>`,
      {
        $eventTokens: ["gotStream"],
        $commandTokens: ["feed"],
        active: false,
        $on: { gotStream(s: any, e: CustomEvent) { s.$command.feed.emit(e.detail); } },
      },
    );
    const stream = new Stream();
    (root.querySelector(tag) as any).ready(stream);
    await flush();
    expect(got).toEqual([stream]);
    expect(got[0]).toBe(stream);
    expect(read("active")).toBe(true);
  });

  it("スプレッドは handle を除いて束ね、ほかの出力と入力は今までどおり。handle のスロットには何も書かない", async () => {
    const tag = camera();
    const { root, read, write } = await page(`<${tag} data-wcs="...: cam"></${tag}>`, { cam: { active: false, label: "front" } });
    const el = root.querySelector(tag) as any;
    expect(el.label).toBe("front");
    expect(read("cam.active")).toBe(true);
    el.active = false;
    el.ready(new Stream());
    await flush();
    expect(read("cam")).toEqual({ active: true, label: "front" });
    expect("stream" in (read("cam") as object)).toBe(false);
    await write((s) => { s["cam.label"] = "back"; });
    expect(el.label).toBe("back");
  });

  it("スプレッドと eventToken を並べて書ける", async () => {
    const tag = camera();
    const seen: unknown[] = [];
    const { root, read } = await page(`<${tag} data-wcs="...: cam; eventToken.stream: gotStream"></${tag}>`, {
      $eventTokens: ["gotStream"],
      cam: { active: false, label: "front" },
      $on: { gotStream(_s: any, e: CustomEvent) { seen.push(e.detail); } },
    });
    const stream = new Stream();
    (root.querySelector(tag) as any).ready(stream);
    await flush();
    expect(seen).toEqual([stream]);
    expect(read("cam")).toEqual({ active: true, label: "front" });
  });
});

describe("拒まないもの", () => {
  it("同じ名前の入力でもある handle は、入力として束ねられる（スプレッドでも）", async () => {
    const tag = `handle-two-way-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable", version: 1,
        properties: [{ name: "stream", event: `${tag}:stream`, semantics: "handle" }],
        inputs: [{ name: "stream" }],
      };
      stream: unknown = null;
    });
    const stream = new Stream();
    const { root } = await page(`<${tag} class="a" data-wcs="stream: s"></${tag}><${tag} class="b" data-wcs="...: box"></${tag}>`, { s: stream, box: { stream } });
    expect((root.querySelector(".a") as any).stream).toBe(stream);
    expect((root.querySelector(".b") as any).stream).toBe(stream);
  });

  it("semantics が state・event・無しの出力は、今までどおり束ねる", async () => {
    const tag = `handle-others-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable", version: 1,
        properties: [
          { name: "a", event: `${tag}:a`, semantics: "state" },
          { name: "b", event: `${tag}:b`, semantics: "event" },
          { name: "c", event: `${tag}:c` },
        ],
      };
      a = 1;
      b = 2;
      c = 3;
    });
    const { read } = await page(`<${tag} data-wcs="a: va; b: vb; c: vc"></${tag}>`, { va: 0, vb: 0, vc: 0 });
    expect([read("va"), read("vb"), read("vc")]).toEqual([1, 2, 3]);
  });

  it("宣言に無いメンバーは、今までどおり #38（wcs/tag-member-unknown）", async () => {
    const tag = camera();
    const { messages } = await refused(`<${tag} data-wcs="strem: s"></${tag}>`, { s: null });
    expect(messages()).toEqual([expect.stringContaining(`[wcs/tag-member-unknown] "strem" is not a wcBindable member of <${tag}>.`)]);
  });
});
