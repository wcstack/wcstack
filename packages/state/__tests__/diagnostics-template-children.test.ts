import { describe, it, expect, beforeAll, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { bootstrapState, diagnostics, getBindingsReady, installFeatures, ssr } from "../src/index";

// 中身が .content でなく要素の直下にある for: / if: のテンプレート（wcs/template-children — #878）。
//
// React の JSX と Vue のテンプレートは createElement と appendChild で <template> を作るので、子は直下に入る。空の
// テンプレートもふつうのプランになるので、行も枝も中身なしで描かれ、何も失敗しない。実ブラウザでの確認は
// e2e/tests/state-template-children.spec.ts にある: happy-dom は appendChild した子を .content に入れるので、
// ここではブラウザでの形（空の .content と、直下の子）を作って渡す。

const flush = () => new Promise((r) => setTimeout(r, 0));
const BIND = Symbol.for("wcstack.binder");
let seq = 0;

beforeAll(() => {
  // 全部入りのビルドの順（diagnostics が先、ssr が後）: ssr も同じ hook を使う
  installFeatures([diagnostics, ssr]);
  bootstrapState();
});

/** ブラウザで createElement("template") に appendChild した形 */
function built(binding: string, ...children: Node[]): HTMLTemplateElement {
  const t = document.createElement("template");
  t.setAttribute("data-wcs", binding);
  Object.defineProperty(t, "childNodes", { value: children });
  return t;
}

const element = (text: string): HTMLElement => {
  const e = document.createElement("li");
  e.setAttribute("data-wcs", text);
  return e;
};

async function page(state: Record<string, any>, ...content: Node[]) {
  const h = document.createElement(`template-children-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state><main></main>`;
  root.querySelector("main")!.append(...content);
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  return { root, el, main: root.querySelector("main")! };
}

describe("中身が要素の直下にあるテンプレート（wcs/template-children — #878）", () => {
  let warn: MockInstance<typeof console.warn>;
  const said = () => warn.mock.calls.map((c) => String(c[0])).filter((w) => w.includes("template-children"));
  beforeEach(() => { warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { warn.mockRestore(); });

  const tail = "draws nothing: its markup is on the element itself, not in its .content. createElement and appendChild put it there, which is how React's JSX and Vue's templates build a <template>; the HTML parser and innerHTML fill .content. Write this markup as an HTML string, set it with innerHTML, and hand the new nodes over. See https://github.com/wcstack/wcstack/blob/main/docs/islands.md";

  it("最初の走査が歩いた for: のテンプレートを、何も描かないことと直し方を添えて知らせる", async () => {
    const { main } = await page({ first: ["a", "b"] }, built("for: first", element("textContent: .")));
    expect(main.querySelectorAll("li")).toHaveLength(0);
    expect(said()).toEqual([`[@wcstack/state] [wcs/template-children] <template data-wcs="for: first"> ${tail}`]);
  });

  it("後から binder に渡したものも知らせる。同じ束縛のテンプレートは言い直さず（部品は描くたびに作り直す）、別の束縛は言う", async () => {
    const { main } = await page({ later: ["a"], other: ["b"] });
    const hand = (binding: string) => {
      const ul = document.createElement("ul");
      ul.append(built(binding, element("textContent: .")));
      main.append(ul);
      (globalThis as any)[BIND].bind(ul);
    };
    hand("for: later");
    hand("for: later");
    expect(said()).toHaveLength(1);
    hand("for: other");
    expect(said()).toEqual([
      expect.stringContaining(`<template data-wcs="for: later"> draws nothing`),
      expect.stringContaining(`<template data-wcs="for: other"> draws nothing`),
    ]);
  });

  it("if: の連鎖は、枝ごとに知らせる。中身が文字だけでも知らせる", async () => {
    await page({ open: true }, built("if: open", document.createTextNode("open")), built("else:", element("textContent: open")));
    expect(said()).toEqual([
      expect.stringContaining(`<template data-wcs="if: open"> draws nothing`),
      expect.stringContaining(`<template data-wcs="else:"> draws nothing`),
    ]);
  });

  it("長い束縛は途中まで書く", async () => {
    const path = "aVeryLongNameForAListThatDoesNotFitInTheMessageOfAWarning";
    await page({ [path]: [] }, built(`for: ${path}`, element("textContent: .")));
    expect(said()).toEqual([expect.stringContaining(`<template data-wcs="${`for: ${path}`.slice(0, 57)}..."> draws nothing`)]);
  });

  it("HTML で書いたテンプレート、本当に空のもの、直下が空白とコメントだけのもの、{{ }} や要素の束縛では黙る", async () => {
    const box = document.createElement("div");
    box.innerHTML = `<template data-wcs="for: parsed"><li data-wcs="textContent: ."></li></template><b data-wcs="title: text">{{ text }}</b>`;
    const { main } = await page(
      { parsed: ["a", "b"], none: ["a"], blank: ["a"], text: "t" },
      box,
      built("for: none"),
      built("for: blank", document.createTextNode("\n  "), document.createComment("v-if")),
    );
    expect(main.querySelectorAll("li")).toHaveLength(2);
    expect(main.querySelector("b")!.textContent).toBe("t");
    expect(said()).toEqual([]);
  });

  it("同じ hook を使う ssr の印付けは、そのまま働く（サーバは行に印を付け、クライアントは引き取る）", async () => {
    const load = async (html: string) => {
      const h = document.createElement(`template-children-${seq++}`);
      const root = h.attachShadow({ mode: "open" });
      root.innerHTML = html;
      const el = root.querySelector("wcs-state") as any;
      el.setInitialState({ rows: ["a", "b"] });
      document.body.appendChild(h);
      await el.connectedCallbackPromise;
      await getBindingsReady(root);
      await flush();
      return root;
    };
    document.documentElement.setAttribute("data-wcs-server", "orchestrated");
    let out: string;
    try {
      const server = await load(`<wcs-state enable-ssr></wcs-state><ul><template data-wcs="for: rows"><li data-wcs="textContent: ."></li></template></ul>`);
      (globalThis as any)[Symbol.for("wcstack.ssr.snapshotBuilder")].build(server);
      out = server.innerHTML;
    } finally {
      document.documentElement.removeAttribute("data-wcs-server");
    }
    // ssr の hook がテンプレートを書き残し、その場所に印を置いた
    expect(out).toContain(`<template id="wcs-t0" data-wcs="for: rows">`);
    expect(out).toContain(`<!--wcs-p:wcs-t0-->`);
    const client = await load(out);
    expect([...client.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["a", "b"]);
    expect(said()).toEqual([]);
  });
});
