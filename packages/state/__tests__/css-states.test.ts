import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import "../src/auto";

// happy-dom に ElementInternals は無い: 要素が受け取る states を Set で代える（`:state()` の一致は実ブラウザの e2e が見る）
const states = new WeakMap<Element, Set<string>>();
const of = (el: Element): string[] => [...(states.get(el) ?? [])];
const proto = HTMLElement.prototype as any;
const before = proto.attachInternals;
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function add(attrs: Record<string, string>, parent: Node = document.body): any {
  const el = document.createElement("wcs-state") as any;
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  parent.appendChild(el);
  return el;
}

describe("<wcs-state> の :state(loading) と :state(error)（#1004）", () => {
  beforeAll(() => {
    proto.attachInternals = function (this: Element) {
      if (states.has(this)) throw new Error("attachInternals was called twice");
      const s = new Set<string>();
      states.set(this, s);
      return { states: s };
    };
  });
  afterAll(() => {
    if (before) proto.attachInternals = before;
    else delete proto.attachInternals;
  });
  afterEach(async () => {
    document.body.innerHTML = "";
    await settle();
    vi.restoreAllMocks();
  });
  const quiet = () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    (globalThis as any).reportError = vi.fn();
  };

  it("ルートは、つながってから束縛ができるまで loading で、その後は何も持たないこと", async () => {
    const el = add({});
    expect(of(el)).toEqual(["loading"]);
    await settle();
    expect(of(el)).toEqual(["loading"]); // setInitialState() を待っている
    el.setInitialState({ a: 1 });
    await el.connectedCallbackPromise;
    expect(of(el)).toEqual([]);
  });

  it("$connectedCallback を待つ間は、束縛ができているので loading でないこと", async () => {
    const el = add({});
    let go!: () => void;
    el.setInitialState({ $connectedCallback: () => new Promise<void>((r) => { go = r; }) });
    await el.initializePromise;
    expect(of(el)).toEqual([]);
    go();
  });

  it("初期化に失敗したルートは error になること", async () => {
    quiet();
    const el = add({ json: "{" });
    await el.connectedCallbackPromise.catch(() => {});
    expect(of(el)).toEqual(["error"]);
  });

  it("$connectedCallback だけが失敗したルートは error にならないこと（ページは束ねられている）", async () => {
    quiet();
    const el = add({});
    el.setInitialState({ $connectedCallback() { throw new Error("boom"); } });
    await el.connectedCallbackPromise.catch(() => {});
    expect(of(el)).toEqual([]);
  });

  it("ボリュームは、ルートに接ぎ木されるまで loading であること", async () => {
    const v = add({ mount: "cart", json: '{"n":1}' });
    await settle();
    expect(of(v)).toEqual(["loading"]);
    add({ json: "{}" });
    await v.connectedCallbackPromise;
    expect(of(v)).toEqual([]);
  });

  it("読み込めないボリュームと、拒否されたボリュームは error になること", async () => {
    quiet();
    add({ json: '{"taken":[]}' });
    const broken = add({ mount: "cart", json: "{" });
    const refused = add({ mount: "taken", json: '{"n":1}' });
    await Promise.all([broken.connectedCallbackPromise, refused.connectedCallbackPromise]);
    await settle();
    expect(of(broken)).toEqual(["error"]);
    expect(of(refused)).toEqual(["error"]);
  });

  it("接ぎ木されても、$listKeys が正しくなかったボリュームは error になること（5.7）", async () => {
    quiet();
    const root = add({ json: "{}" }), v = add({ mount: "cart" });
    v.setInitialState({ $listKeys: { rows: 1 }, rows: [] });
    await v.connectedCallbackPromise;
    expect(of(v)).toEqual(["error"]);
    root.createState("readonly", (x: any) => expect(x["cart.rows"]).toEqual([]));
  });

  it("ルートが失敗したら、待っていたボリュームも error になること", async () => {
    quiet();
    const v = add({ mount: "cart", json: '{"n":1}' });
    await settle();
    add({ json: "{" });
    await v.connectedCallbackPromise;
    await settle();
    expect(of(v)).toEqual(["error"]);
  });

  it("カスタム状態の無い環境と、名前を拒む環境でも動くこと", async () => {
    const mine = proto.attachInternals;
    try {
      proto.attachInternals = () => ({ states: { delete() {}, add() { throw new SyntaxError("dashed names only"); } } });
      const a = add({ json: "{}" });
      await a.connectedCallbackPromise;
      a.remove();
      delete proto.attachInternals;
      const b = add({ json: "{}" });
      await b.connectedCallbackPromise;
    } finally {
      proto.attachInternals = mine;
    }
  });
});
