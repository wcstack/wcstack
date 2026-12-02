/**
 * script-guard.test.ts — the script-guard add-on (src/features/script-guard.ts): 5.0 refuses `attr.on*:` as the
 * bindings are planned, and does not write a `javascript:` URL to `href` / `src` (docs/v5-direction-2026-11.md §3.4 C、
 * 2026-11-28 の著者の決定。docs/migration-v5.md#javascript-url・#attr-on)。4.x はどちらもそのまま書いた。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, registerFilters, scriptGuard } from "../src/index";
import { bind } from "../src/dom/binder";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([scriptGuard]);
  bootstrapState();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`guard-page-${seq++}`);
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
  return { h, root, el, write };
}

/** A page whose initialization fails: the error it rejects with. */
async function refused(html: string, state: Record<string, any>): Promise<string> {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("reportError", vi.fn());
  const h = document.createElement(`guard-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  const error = await el.connectedCallbackPromise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
  return (error as Error).message;
}

/** The `[wcs/javascript-url]` reports `run` leads to (through reportError). */
async function reports(run: () => Promise<unknown>): Promise<string[]> {
  const reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  await run();
  await flush();
  return reported.mock.calls.map((c) => String((c[0] as Error).message)).filter((m) => m.includes("[wcs/javascript-url]"));
}

/** A wc-bindable element with an `href` input (a link component). */
function linkLike(): string {
  const tag = `guard-link-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], inputs: [{ name: "href" }, { name: "label" }] };
    href = "";
    label = "";
  });
  return tag;
}

describe("attr.on*:（束縛を計画するときに拒む）", () => {
  it("ネイティブ要素の attr.on*: で、ページの初期化に失敗する。イベントの束縛に書くよう言う", async () => {
    const message = await refused(`<button data-wcs="attr.onClick: code">x</button>`, { code: "alert(1)" });
    expect(message).toContain(`[wcs/template-syntax] "attr.onClick: code" writes a handler as a string, which the browser runs as code: refused (5.0)`);
    expect(message).toContain("onclick: with a method of the state");
  });

  it("カスタム要素でも、for: の行のテンプレートの中でも拒む", async () => {
    const tag = linkLike();
    expect(await refused(`<${tag} data-wcs="attr.onload: code"></${tag}>`, { code: "x" })).toContain(`"attr.onload: code" writes a handler`);
    expect(await refused(
      `<ul><template data-wcs="for: items"><li data-wcs="attr.onmouseover: .code">x</li></template></ul>`,
      { items: [{ code: "x" }] },
    )).toContain(`"attr.onmouseover: items.*.code" writes a handler`);
  });

  it("後から渡された内容（binder）の attr.on*: は報告し、その前に束縛したものは残る", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("reportError", undefined);
    const { root } = await page(`<div id="host"></div>`, { label: "ok", code: "x" });
    const div = document.createElement("div");
    div.innerHTML = `<p data-wcs="textContent: label"></p><button data-wcs="attr.onclick: code">x</button>`;
    root.querySelector("#host")!.append(div);
    bind(div);
    await flush();
    expect(String(errors.mock.calls.flat().find((e) => String(e).includes("[wcs/template-syntax]")))).toContain(`"attr.onclick: code" writes a handler`);
    expect(div.querySelector("p")!.textContent).toBe("ok");
    expect(div.querySelector("button")!.hasAttribute("onclick")).toBe(false);
  });

  it("on で始まるだけの属性（文字のほかを含む名前）、イベントの束縛、ほかの属性は拒まない", async () => {
    const calls: string[] = [];
    const { root } = await page(
      `<button data-wcs="attr.on-air: label; attr.title: label; onclick: go">x</button>`,
      { label: "live", go() { calls.push("go"); } },
    );
    const button = root.querySelector("button")!;
    expect(button.getAttribute("on-air")).toBe("live");
    expect(button.getAttribute("title")).toBe("live");
    button.click();
    expect(calls).toEqual(["go"]);
  });
});

describe("href / src の javascript: の URL（書かずに報告する）", () => {
  it("href: に javascript: の URL を書かず、報告する。ふつうの URL になれば書く", async () => {
    let root: ShadowRoot | null = null;
    let write: ((fn: (s: any) => void) => Promise<void>) | null = null;
    const seeded = await reports(async () => { ({ root, write } = await page(`<a data-wcs="href: link">x</a>`, { link: "javascript:alert(1)" })); });
    const a = root!.querySelector("a")!;
    expect(a.hasAttribute("href")).toBe(false);
    expect(seeded).toEqual([
      `[@wcstack/state] [wcs/javascript-url] "href: link" was given a javascript: URL ("javascript:alert(1)"), which the browser runs as script: not written (5.0). Bind the event (onclick:) with a method of the state, or give a URL that is not javascript:.`,
    ]);
    await write!((s) => { s.link = "/next"; });
    expect(a.getAttribute("href")).toBe("/next");
  });

  it("プロパティは、拒んだとき要素の持つ値を残す（undefined と同じ）。attr. は属性を外す", async () => {
    const { root, write } = await page(
      `<a id="p" href="/start" data-wcs="href: link">x</a><a id="a" data-wcs="attr.href: link">y</a>`,
      { link: "/ok" },
    );
    const p = root.querySelector("#p") as HTMLAnchorElement;
    const a = root.querySelector("#a")!;
    expect(p.getAttribute("href")).toBe("/ok");
    expect(a.getAttribute("href")).toBe("/ok");
    expect(await reports(() => write((s) => { s.link = "javascript:void(0)"; })).then((r) => r.length)).toBe(2);
    expect(p.getAttribute("href")).toBe("/ok");
    expect(a.hasAttribute("href")).toBe(false);
  });

  it("src:・attr.src: も同じ。URL の読み方で javascript: になるもの（大文字・先頭の空白と制御文字・途中のタブと改行）も拒む", async () => {
    const urls = [" JavaScript:alert(1)", "java\tscript:alert(1)", "\u0001 javascript:alert(1)", "jav\nas\rcript:alert(1)"];
    const { root, write } = await page(
      `<img id="p" data-wcs="src: frame"><img id="a" data-wcs="attr.src: pic">`,
      { frame: "/p.png", pic: "/a.png" },
    );
    const p = root.querySelector("#p")!;
    const a = root.querySelector("#a")!;
    for (const url of urls) {
      await reports(() => write((s) => { s.frame = url; s.pic = url; }));
      expect(p.getAttribute("src")).toBe("/p.png");
      expect(a.hasAttribute("src")).toBe(false);
      await write((s) => { s.frame = "/p.png"; s.pic = "/a.png"; });
      expect(a.getAttribute("src")).toBe("/a.png");
    }
  });

  it("途中に javascript: を含むだけの URL、ほかの名前の束縛、null・数値は今までどおり書く", async () => {
    const { root, write } = await page(
      `<a data-wcs="href: link; title: note; attr.data-next: note"></a><img data-wcs="attr.src: pic">`,
      { link: "/go?next=javascript:alert(1)", note: "javascript:alert(1)", pic: null },
    );
    const a = root.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("/go?next=javascript:alert(1)");
    expect(a.title).toBe("javascript:alert(1)");
    expect(a.getAttribute("data-next")).toBe("javascript:alert(1)");
    expect(root.querySelector("img")!.hasAttribute("src")).toBe(false);
    expect(await reports(() => write((s) => { s.link = "https://example.com/javascript:"; s.pic = 1; }))).toEqual([]);
    expect(a.getAttribute("href")).toBe("https://example.com/javascript:");
    expect(root.querySelector("img")!.getAttribute("src")).toBe("1");
  });

  it("URL のオブジェクトも、書かれる文字で見る", async () => {
    let root: ShadowRoot | null = null;
    const told = await reports(async () => { ({ root } = await page(`<a data-wcs="href: link">x</a>`, { link: new URL("javascript:alert(1)") })); });
    expect(told).toHaveLength(1);
    expect(root!.querySelector("a")!.hasAttribute("href")).toBe(false);
  });

  it("for: の行では、行ごとに拒み、書いた束縛ごとに 1 回だけ報告する", async () => {
    let root: ShadowRoot | null = null;
    const told = await reports(async () => {
      ({ root } = await page(
        `<ul><template data-wcs="for: links"><li><a data-wcs="href: .url">x</a></li></template></ul>`,
        { links: [{ url: "/a" }, { url: "javascript:alert(1)" }, { url: "javascript:alert(2)" }, { url: "/d" }] },
      ));
    });
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(`"href: links.*.url" was given a javascript: URL ("javascript:alert(1)")`);
    expect([...root!.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/a", null, null, "/d"]);
  });

  it("カスタム要素の href の入力にも書かない", async () => {
    const tag = linkLike();
    let root: ShadowRoot | null = null;
    const told = await reports(async () => { ({ root } = await page(`<${tag} data-wcs="href: link; label: link"></${tag}>`, { link: "javascript:alert(1)" })); });
    const el = root!.querySelector(tag) as any;
    expect(told).toHaveLength(1);
    expect(el.href).toBe("");
    expect(el.label).toBe("javascript:alert(1)");
  });

  it("カスタム要素が宣言した入力では、値の後に拒んだ URL は値を取り除く（undefined が書かれ、前の URL は残らない）", async () => {
    const tag = `guard-link-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, inputs: [{ name: "href" }] };
      writes: unknown[] = [];
      set href(v: unknown) {
        this.writes.push(v);
      }
    });
    let root: ShadowRoot | null = null;
    const told = await reports(async () => {
      const made = await page(`<${tag} data-wcs="href: link"></${tag}>`, { link: "/a" });
      root = made.root;
      await made.write((s) => { s.link = "javascript:alert(1)"; });
      await made.write((s) => { s.link = "/b"; });
    });
    expect(told).toHaveLength(1);
    expect((root!.querySelector(tag) as any).writes).toEqual(["/a", undefined, "/b"]);
  });

  it("束縛のフィルタの後で見る（フィルタが作った javascript: の URL も書かない）", async () => {
    registerFilters({ scriptify: { factory: () => (v: unknown) => `javascript:${String(v)}`, arity: [0, 0] } });
    let root: ShadowRoot | null = null;
    const told = await reports(async () => { ({ root } = await page(`<a data-wcs="href: name|scriptify">x</a>`, { name: "go()" })); });
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(`("javascript:go()")`);
    expect(root!.querySelector("a")!.hasAttribute("href")).toBe(false);
  });

  it("長い URL は、報告で短くする", async () => {
    const long = `javascript:${"x".repeat(100)}`;
    const told = await reports(() => page(`<a data-wcs="href: link">x</a>`, { link: long }));
    expect(told[0]).toContain(`(${JSON.stringify(long).slice(0, 56)}...")`);
  });
});
