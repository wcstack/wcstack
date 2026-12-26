import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, ssr } from "../src/index";
import { installBuilder } from "../src/ssr/ssr";
import { define, registries } from "../src/element";

const flush = () => new Promise((r) => setTimeout(r, 0));
const BUILDER = Symbol.for("wcstack.ssr.snapshotBuilder");
const IMPL = Symbol.for("wcstack.state.ssr.impl");
let seq = 0;

let definedBefore: unknown = "unset";
beforeAll(() => {
  // <wcs-state> is defined first: installing the add-on afterwards defines <wcs-ssr> in that registry too
  bootstrapState();
  definedBefore = customElements.get("wcs-ssr");
  installFeatures([ssr]);
});

const builder = (): any => (globalThis as any)[BUILDER];

/** Renders `html` as the server does (an orchestrated render, then the snapshot builder); its HTML. */
async function serverRender(html: string, state: Record<string, any>, before?: (root: ShadowRoot) => void): Promise<string> {
  document.documentElement.setAttribute("data-wcs-server", "orchestrated");
  try {
    const h = document.createElement(`cov-ssr-server-${seq++}`);
    const root = h.attachShadow({ mode: "open" });
    root.innerHTML = html;
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState(state);
    document.body.appendChild(h);
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    await flush();
    before?.(root);
    builder().build(root);
    const out = root.innerHTML;
    h.remove();
    return out;
  } finally {
    document.documentElement.removeAttribute("data-wcs-server");
  }
}

/** Loads the server's HTML in a page and hydrates it; `before` sees the page before the state loads. */
async function clientLoad(html: string, state: Record<string, any>, before?: (root: ShadowRoot) => void) {
  const h = document.createElement(`cov-ssr-client-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = html;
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

/** The snapshot's JSON replaced (escaped as the server does). */
const withData = (html: string, data: unknown) => {
  const json = JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return html.replace(/<script type="application\/json">[^<]*<\/script>/, () => `<script type="application/json">${json}</script>`);
};

const texts = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).map((n) => n.textContent);

const page = `<wcs-state enable-ssr></wcs-state>`
  + `<dl><template data-wcs="for: groups"><dt>{{ .name }}</dt><template data-wcs="for: .items"><dd>{{ .label }}</dd></template></template></dl>`
  + `<template data-wcs="if: open"><p class="open">open</p></template><template data-wcs="else:"><p class="closed">closed</p></template>`
  + `<template data-wcs="if: never"><b class="never">never</b></template>`
  + `<ul><template data-wcs="for: groups"><li>{{ .name }}</li></template></ul>`
  + `<p class="text">{{ text }}</p><p class="count">{{ count }}</p>`;

const TEXT = "</script><b>&\u2028\u2029";

const state = (calls: string[] = []) => ({
  open: true,
  never: false,
  text: TEXT,
  groups: [{ name: "a", items: [{ label: "a1" }, { label: "a2" }] }, { name: "b", items: [] as { label: string }[] }],
  tags: ["x", "y", "z"],
  get count() { return (this as any).$getAll("tags.*", []).length; },
  $connectedCallback() { calls.push("connected"); },
  $disconnectedCallback() { calls.push("disconnected"); },
});

describe("SSR の add-on の導入", () => {
  it("<wcs-state> の定義の後に入れても、その registry に <wcs-ssr> を定義する", () => {
    expect(definedBefore).toBeUndefined();
    expect(customElements.get("wcs-ssr")).toBeDefined();
  });
});

describe("サーバのスナップショット", () => {
  it("複数ノードの行と行の直下の入れ子の for、if の枝、同じリストの 2 つ目の for をそのまま引き取る", async () => {
    const calls: string[] = [];
    const html = await serverRender(page, state(calls));
    // (the server's page is removed after the render)
    expect(calls).toEqual(["connected", "disconnected"]);
    calls.length = 0;
    // the state's data, script-safe (no <, >, &, U+2028, U+2029 in the JSON)
    const json = /<script type="application\/json">([^<]*)<\/script>/.exec(html)![1];
    expect(json).toContain("\\u003c/script\\u003e\\u003cb\\u003e\\u0026\\u2028\\u2029");
    expect(JSON.parse(json).text).toBe(TEXT);
    // a nested region sits inside its row's region; an if with nothing rendered has no region
    expect(html).toContain("<!--wcs-|--><dt>b</dt><!--wcs-for--><!--wcs-[--><!--wcs-]-->");
    expect(html).toContain("<!--wcs-[:0--><p class=\"open\">open</p><!--wcs-]-->");
    expect(html).not.toContain("class=\"never\">never</b><!--wcs-]");

    let server: Node[] = [];
    const { h, root, write } = await clientLoad(html, state(calls), (r) => {
      server = Array.from(r.querySelectorAll("dt, dd, li, p.open"));
    });
    // the server's very nodes, bound
    expect(server).toHaveLength(7);
    for (const n of server) expect(n.isConnected).toBe(true);
    expect(texts(root, "dt")).toEqual(["a", "b"]);
    expect(texts(root, "dd")).toEqual(["a1", "a2"]);
    expect(texts(root, "li")).toEqual(["a", "b"]);
    expect(root.querySelector("p.open")).not.toBeNull();
    expect(root.querySelector("p.closed")).toBeNull();
    expect(root.querySelector("b.never")).toBeNull();
    expect(root.querySelector("p.text")!.textContent).toBe(TEXT);
    expect(root.querySelector("p.count")!.textContent).toBe("3");
    expect(root.innerHTML).not.toContain("wcs-[");
    expect(root.innerHTML).not.toContain("wcs-p:");
    // $connectedCallback ran on the server only
    expect(calls).toEqual([]);

    await write((s) => {
      s["groups.1.items"] = [{ label: "b1" }];
      s["groups.0.name"] = "A";
      s.open = false;
      s.never = true;
    });
    expect(texts(root, "dt")).toEqual(["A", "b"]);
    expect(texts(root, "dd")).toEqual(["a1", "a2", "b1"]);
    expect(texts(root, "li")).toEqual(["A", "b"]);
    expect(root.querySelector("p.closed")).not.toBeNull();
    expect(root.querySelector("b.never")).not.toBeNull();
    // the other hooks still run on the client
    h.remove();
    expect(calls).toEqual(["disconnected"]);
  });

  it("描いた後にページから外れた錨はスナップショットに入れない", async () => {
    const html = await serverRender(
      `<wcs-state enable-ssr></wcs-state><div class="gone"><template data-wcs="for: xs"><i>{{ . }}</i></template></div><ul><template data-wcs="for: xs"><li>{{ . }}</li></template></ul>`,
      { xs: [1, 2] },
      (root) => root.querySelector("div.gone")!.remove(),
    );
    expect(html.match(/<template id=/g)).toHaveLength(1);
    expect(html).toContain("<li>1</li>");
    expect(html).not.toContain("<i>");
    const { root } = await clientLoad(html, { xs: [] });
    expect(texts(root, "li")).toEqual(["1", "2"]);
  });

  it("スナップショットの作り直しはせず、ルートでない状態・始まっていない状態は飛ばす", async () => {
    document.documentElement.setAttribute("data-wcs-server", "orchestrated");
    const h = document.createElement(`cov-ssr-server-${seq++}`);
    try {
      const root = h.attachShadow({ mode: "open" });
      root.innerHTML = `<wcs-state enable-ssr></wcs-state><p>{{ n }}</p>`;
      const el = root.querySelector("wcs-state") as any;
      el.setInitialState({ n: 1 });
      document.body.appendChild(h);
      await el.connectedCallbackPromise;
      builder().build(root);
      builder().build(root);
      expect(root.querySelectorAll("wcs-ssr")).toHaveLength(1);
      // a volume, a component's state, and one that never started (no engine): no snapshot
      const other = document.createElement("div");
      other.innerHTML = `<wcs-state enable-ssr mount="a"></wcs-state><wcs-state enable-ssr bind-component="s"></wcs-state><wcs-state enable-ssr></wcs-state>`;
      builder().build(other);
      expect(other.querySelectorAll("wcs-ssr")).toHaveLength(0);
      expect(other.children).toHaveLength(3);
    } finally {
      h.remove();
      document.documentElement.removeAttribute("data-wcs-server");
    }
  });

  it("テンプレートの id は文書ごとに 0 から数える（reset を待たず、同時に進むほかの描画にも左右されない）", async () => {
    const src = `<wcs-state enable-ssr></wcs-state><ul><template data-wcs="for: xs"><li>{{ . }}</li></template></ul>`;
    const first = await serverRender(src, { xs: [1] });
    const second = await serverRender(src, { xs: [1] });
    expect(first).toContain('<template id="wcs-t0"');
    expect(second).toBe(first);
  });

  it("reset は <wcs-state> を定義した登録簿も忘れる（サーバーは描画ごとに登録簿を作り、reset は描画の終わりに呼ばれる）", () => {
    const defined = new Map<string, CustomElementConstructor>();
    const registry = {
      get: (n: string) => defined.get(n),
      define: (n: string, c: CustomElementConstructor) => { defined.set(n, c); },
    } as unknown as CustomElementRegistry;
    define(registry);
    expect(registries()).toContain(registry);
    builder().reset();
    expect(registries()).not.toContain(registry);
    // the global registry back, for the tests after this one
    define(customElements);
  });

  it("reset は、早く渡されて待つうちにページから外れた部分木を手放す（ページにあるものは待ち続ける）", async () => {
    const h = document.createElement("div");
    const root = h.attachShadow({ mode: "open" });
    root.innerHTML = "<wcs-state></wcs-state>";
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState({ msg: "hi" });
    document.body.appendChild(h);
    await el.connectedCallbackPromise;
    // the root is out of the page: what is handed over waits for it
    el.remove();
    const [left, stayed] = ["left", "stayed"].map((id) => {
      const p = document.createElement("p");
      p.id = id;
      p.setAttribute("data-wcs", "textContent: msg");
      root.appendChild(p);
      (globalThis as any)[Symbol.for("wcstack.binder")].bind(p);
      return p;
    });
    left.remove();
    builder().reset();
    root.appendChild(left);
    root.appendChild(el);
    expect([left.textContent, stayed.textContent]).toEqual(["", "hi"]);
    h.remove();
    define(customElements);
  });

  it("別のエンジンのビルダーがあれば置き換えず、実装だけを最新にする", () => {
    const g = globalThis as any;
    const ours = g[BUILDER];
    const foreign = { protocol: "wcs-ssr-snapshot", version: 1, build: vi.fn(), reset: vi.fn() };
    g[BUILDER] = foreign;
    try {
      installBuilder();
      expect(g[BUILDER]).toBe(foreign);
      expect(typeof g[IMPL].build).toBe("function");
      expect(typeof g[IMPL].reset).toBe("function");
    } finally {
      g[BUILDER] = ours;
    }
  });

  it("document 直下の <wcs-state enable-ssr> も描き、引き取る", async () => {
    const src = `<wcs-state enable-ssr></wcs-state><p class="doc">{{ msg }}</p><ul class="doc"><template data-wcs="for: xs"><li>{{ . }}</li></template></ul>`;
    document.documentElement.setAttribute("data-wcs-server", "orchestrated");
    const server = document.createElement("div");
    let html: string;
    try {
      server.innerHTML = src;
      document.body.appendChild(server);
      const el = server.querySelector("wcs-state") as any;
      el.setInitialState({ msg: "hi", xs: ["a", "b"] });
      await el.connectedCallbackPromise;
      await flush();
      builder().build(document);
      html = server.innerHTML;
    } finally {
      server.remove();
      document.documentElement.removeAttribute("data-wcs-server");
    }
    expect(html).toContain("<wcs-ssr");
    expect(html).toContain("<!--wcs-t:msg-->hi<!--wcs-/t-->");
    const client = document.createElement("div");
    client.innerHTML = html;
    const serverLi = Array.from(client.querySelectorAll("li"));
    try {
      const el = client.querySelector("wcs-state") as any;
      el.setInitialState({ msg: "", xs: [] });
      document.body.appendChild(client);
      await el.connectedCallbackPromise;
      await flush();
      expect(client.querySelector("p.doc")!.textContent).toBe("hi");
      expect(texts(client, "li")).toEqual(["a", "b"]);
      for (const li of serverLi) expect(li.isConnected).toBe(true);
      expect(client.querySelector("wcs-ssr")).toBeNull();
      el.createState("writable", (s: any) => { s.msg = "bye"; });
      await flush();
      expect(client.querySelector("p.doc")!.textContent).toBe("bye");
    } finally {
      client.remove();
    }
  });
});

describe("クライアントでの引き取り", () => {
  it("スナップショットの無い enable-ssr のルートはクライアントで描き、$connectedCallback は走らせない", async () => {
    const calls: string[] = [];
    const first = await clientLoad(`<wcs-state enable-ssr></wcs-state><p>{{ n }}</p>`, { n: 1, $connectedCallback() { calls.push("a"); } });
    expect(first.root.querySelector("p")!.textContent).toBe("1");
    const second = await clientLoad(`<div></div><wcs-state enable-ssr></wcs-state><p>{{ n }}</p>`, { n: 2, $connectedCallback() { calls.push("b"); } });
    expect(second.root.querySelector("p")!.textContent).toBe("2");
    expect(calls).toEqual([]);
  });

  it("クライアントの状態の getter・メソッドはスナップショットの値で上書きしない", async () => {
    const html = await serverRender(`<wcs-state enable-ssr></wcs-state><p class="t">{{ title }}</p><p class="n">{{ n }}</p>`, { title: "S", n: 5, label: "x" });
    const { root, el } = await clientLoad(html, {
      n: 0,
      get title() { return "C"; },
      label() { return "method"; },
    });
    expect(root.querySelector("p.t")!.textContent).toBe("C");
    expect(root.querySelector("p.n")!.textContent).toBe("5");
    el.createState("readonly", (s: any) => { expect(s.label()).toBe("method"); });
  });

  it("データの <script> が無い・空のスナップショットではクライアントの状態のまま引き取る", async () => {
    const html = await serverRender(`<wcs-state enable-ssr></wcs-state><ul><template data-wcs="for: xs"><li>{{ . }}</li></template></ul>`, { xs: ["a", "b"] });
    let server: Element[] = [];
    const none = await clientLoad(html.replace(/<script type="application\/json">[^<]*<\/script>/, ""), { xs: ["a", "b"] }, (r) => {
      server = Array.from(r.querySelectorAll("li"));
    });
    expect(texts(none.root, "li")).toEqual(["a", "b"]);
    for (const li of server) expect(li.isConnected).toBe(true);
    const empty = await clientLoad(html.replace(/(<script type="application\/json">)[^<]*(<\/script>)/, "$1$2"), { xs: ["c"] });
    expect(texts(empty.root, "li")).toEqual(["c"]);
  });

  it("スナップショットにテンプレートが無ければその目印は残し、ほかは引き取る", async () => {
    const html = await serverRender(
      `<wcs-state enable-ssr></wcs-state><ul><template data-wcs="for: xs"><li>{{ . }}</li></template></ul><p>{{ title }}</p>`,
      { xs: ["a"], title: "T" },
    );
    const broken = html.replace(/<template id="wcs-t\d+"[^>]*>.*?<\/template>/, "");
    const { root, write } = await clientLoad(broken, { xs: [], title: "" });
    expect(root.querySelector("ul")!.innerHTML).toMatch(/^<!--wcs-p:wcs-t\d+-->$/);
    expect(root.querySelector("li")).toBeNull();
    expect(root.querySelector("p")!.textContent).toBe("T");
    await write((s) => { s.title = "U"; });
    expect(root.querySelector("p")!.textContent).toBe("U");
  });

  it("サーバと違う枝・形の合わない行・空だったリストの行は、サーバのノードを捨ててクライアントで作る", async () => {
    const html = await serverRender(page, state());
    const data = { ...JSON.parse(/<script type="application\/json">([^<]*)<\/script>/.exec(html)![1]) };
    // the client's data differs: the other branch, and a row in the list the server rendered empty
    data.open = false;
    data.groups = [{ name: "a", items: [{ label: "a1" }, { label: "a2" }] }, { name: "b", items: [{ label: "b1" }] }];
    // a single-node row with an extra node, and a two-node row missing its first node
    const tampered = withData(html, data)
      .replace("<!--wcs-|--><li>b</li>", "<!--wcs-|--><li>b</li><li>junk</li>")
      .replace("<!--wcs-|--><dt>a</dt>", "<!--wcs-|-->");
    let serverOpen: Element | null = null;
    let junk: Element | null = null;
    const { root } = await clientLoad(tampered, state(), (r) => {
      serverOpen = r.querySelector("p.open");
      junk = Array.from(r.querySelectorAll("li")).find((li) => li.textContent === "junk") ?? null;
    });
    expect(serverOpen!.isConnected).toBe(false);
    expect(junk!.isConnected).toBe(false);
    expect(root.querySelector("p.closed")).not.toBeNull();
    expect(texts(root, "li")).toEqual(["a", "b"]);
    expect(texts(root, "dt")).toEqual(["a", "b"]);
    expect(texts(root, "dd")).toEqual(["a1", "a2", "b1"]);
    expect(root.innerHTML).not.toContain("junk");
  });

  it.each([
    ["真ん中", "b", 1],
    ["最後", "c", 2],
  ] as const)("中身の無いサーバの行（壊れた出力、%sの行）は、その場所でクライアントが作る（ほかの行はサーバのノードのまま）", async (_name, x, at) => {
    const html = await serverRender(`<wcs-state enable-ssr></wcs-state><ul><template data-wcs="for: xs"><li>{{ . }}</li></template></ul>`, { xs: ["a", "b", "c"] });
    let server: Element[] = [];
    const { root } = await clientLoad(html.replace(`<!--wcs-|--><li>${x}</li>`, "<!--wcs-|-->"), { xs: [] }, (r) => {
      server = Array.from(r.querySelectorAll("li"));
    });
    expect(texts(root, "li")).toEqual(["a", "b", "c"]);
    const lis = Array.from(root.querySelectorAll("li"));
    expect(lis.filter((_, i) => i !== at)).toEqual(server);
  });

  it("どのビューも取らなかったサーバの行は、束縛ができた時（initializePromise）にはもうページに無い", async () => {
    const html = await serverRender(`<wcs-state enable-ssr></wcs-state><ul><template data-wcs="for: xs"><li>{{ . }}</li></template></ul>`
      + `<template data-wcs="if: on"><p>on</p></template>`, { xs: ["a", "b", "c"], on: true });
    let atReady: string[] = [];
    const { root } = await clientLoad(withData(html, { xs: ["a"], on: false }), {}, (r) => {
      void (r.querySelector("wcs-state") as any).initializePromise.then(() => {
        atReady = Array.from(r.querySelectorAll("li, p"), (n) => n.textContent!);
      });
    });
    expect(atReady).toEqual(["a"]);
    expect(texts(root, "li, p")).toEqual(["a"]);
  });

  it("版が違えば、行の直下の入れ子の for の領域ごとサーバのノードを捨てて描き直す", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const html = (await serverRender(page, state())).replace(/<wcs-ssr version="[^"]*"/, '<wcs-ssr version="99.0.0"');
      let server: Element[] = [];
      const { root } = await clientLoad(html, state(), (r) => { server = Array.from(r.querySelectorAll("dt, dd")); });
      expect(server.length).toBe(4);
      for (const n of server) expect(n.isConnected).toBe(false);
      expect(texts(root, "dt")).toEqual(["a", "b"]);
      expect(texts(root, "dd")).toEqual(["a1", "a2"]);
      expect(root.innerHTML).not.toContain("wcs-]");
    } finally {
      warn.mockRestore();
    }
  });
});
