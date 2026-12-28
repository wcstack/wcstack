import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compilePage, drawPage, type DrawOptions, type PageElements } from "../../src/string";
import { StringElement, type StringElements, type StringRender } from "../../src/protocol/stringElements";
import { parse, parseContent } from "./pages";

// パッケージの要素を描く口（protocol/string-elements.ts）。本物の fetch と router は packages/server が DOM と比べる
class Load extends StringElement {
  static readonly hasPendingPromise = true;
  static readonly wcBindable = {
    protocol: "wc-bindable", version: 1,
    properties: [{ name: "value", event: "x-value" }, { name: "seen", event: "x-seen" }],
    inputs: [{ name: "of" }, { name: "bad" }],
    commands: [{ name: "go" }],
  };
  static readonly observedAttributes = ["of"];
  value: unknown = null;
  seen = 0;
  pendingPromise: Promise<void> | null = null;
  log: string[] = [];

  constructor(readonly render: StringRender) {
    super();
    made.push(this);
  }
  connectedCallback(): void {
    this.log.push(`connected ${this.childNodes.length} ${this.ownerDocument!.baseURI} ${this.ownerDocument!.defaultView?.location.href}`);
    this.setAttribute("data-connected", "");
  }
  disconnectedCallback(): void {
    this.log.push("disconnected");
  }
  attributeChangedCallback(_name: string, _before: string | null, value: string | null): void {
    if (value !== null) this.go();
  }
  get of(): string {
    return this.getAttribute("of") ?? "";
  }
  set of(value: string) {
    this.setAttribute("of", value);
  }
  get bad(): string {
    return "";
  }
  set bad(value: string | null) {
    if (value) this.render.refuse(new Error(`needs a DOM: ${value}`));
  }
  go(): void {
    const given = this.of;
    const late = given === "never" ? new Promise<void>(() => {}) : Promise.resolve();
    this.pendingPromise = late.then(() => {
      this.pendingPromise = null;
      this.value = `<${given}>`;
      this.dispatchEvent(new CustomEvent("x-value", { detail: this.value }));
    });
  }
}
class Part extends StringElement {}

let made: StringElement[] = [];
const pack: StringElements = {
  protocol: "wcstack-string-elements", package: "x", release: "0.0.0",
  tagNames: ["x-load", "x-part", "x-link", "x-box", "x-none", "x-frame"],
  bootstrap() {},
  draw(n, d, reading) {
    switch (n.tagName) {
      case "x-load":
        return d.live(n, (render) => new Load(render), { parts: { "x-part": () => new Part() } });
      case "x-frame":
        return d.live(n, (render) => new Load(render), { content: () => d.contents(n) });
      case "x-link":
        return d.host(n, {
          inputs: { to: "to" }, attributes: ["to"],
          after: (host, inner, { request }) => (host.get("to") === "none" ? null : `<a href="${request}${host.get("to")}" n="${host.attributes.length}">${inner()}</a>`),
        });
      case "x-box":
        d.html(`<x-box in="${d.inPage}" of="${reading}">`);
        d.html(({ request, url }) => `${request}|${url?.pathname}|`);
        d.contents(n);
        d.html(`</x-box>`);
        return;
      default:
        return;
    }
  },
};

const page = (state: string, html: string): string => `<wcs-state enable-ssr json='${state}'></wcs-state>${html}`;
const compile = (html: string, elements: PageElements[] = [{ elements: pack, reading: "r" }]) => compilePage(parse(html), parseContent, elements);
const body = (html: string): string => html.slice(html.indexOf("</wcs-state>") + 12);
const draw = async (state: Record<string, unknown>, html: string, options: DrawOptions = {}): Promise<string> =>
  body(await drawPage(compile(page("{}", html)), state, { requests: ["/q"], ...options }));
const reasons = (html: string): string[] => compile(page("{}", html)).reasons.map((r) => r.message);

let said: string[];
beforeEach(() => {
  made = [];
  said = [];
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void said.push(a.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

describe("動く要素", () => {
  it("接続して束縛し、始めた仕事を待ってから、最後の属性で書く", async () => {
    const html = await draw({ of: "a", got: 0 }, `<x-load data-wcs="of: of; value: got"> t </x-load>{{ got }}`, { url: new URL("http://h/p/q"), baseHref: "/b/" });
    expect(html).toBe(`<x-load data-wcs="of: of; value: got" data-connected="" of="a"> t </x-load><!--wcs-t:got-->&lt;a&gt;<!--wcs-/t-->`);
    expect((made[0] as Load).log).toEqual(["connected 1 http://h/b/ http://h/p/q", "disconnected"]);
  });

  it("応答が次の入力を決める", async () => {
    const state = { got: null as unknown, get of() { return this.got === "<1>" ? "2" : this.got === null ? "1" : "2"; } };
    expect(await draw(state, `<x-load data-wcs="of: of; value: got"></x-load><p>{{ got }}</p>`)).toContain("&lt;2&gt;");
  });

  it("$connectedCallback のコマンドが始めた仕事も待つ", async () => {
    const state = { got: 0, $commandTokens: ["run"], $connectedCallback(this: any) { this.$command.run.emit(); } };
    expect(await draw(state, `<x-load data-wcs="command.go: $command.run; value: got; onclick: nothing"></x-load>{{ got }}`)).toContain("&lt;&gt;");
  });

  it("待ちきれなかったら、それ抜きで描く", async () => {
    const wait = vi.fn(async () => false);
    expect(await draw({ got: "seed" }, `<x-load of="never" data-wcs="value: got"></x-load>{{ got }}`, { wait })).toContain("<!--wcs-e-->");
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it("束縛の無い要素、class と属性の束縛、url の無いページ", async () => {
    expect(await draw({ y: true, a: 1 }, `<x-load></x-load><x-load class="k" data-wcs="class.on: y; attr.a: a"></x-load>`, { base: "http://h" }))
      .toBe(`<x-load data-connected=""></x-load><x-load class="k on" data-wcs="class.on: y; attr.a: a" data-connected="" a="1"></x-load>`);
    expect((made[0] as Load).log[0]).toBe("connected 0 http://h/ http://h/");
    await draw({}, "<x-load></x-load>");
    expect((made[2] as Load).log[0]).toBe("connected 0 about:blank undefined");
  });

  it("中の要素は、中のテキストと同じ並びで持つ", async () => {
    await draw({ v: "1" }, `<x-load>a<x-part data-wcs="attr.v: v">b</x-part><!-- c --></x-load>`);
    expect(made[0].childNodes[1]).toBeInstanceOf(Part);
    expect(made[0].textContent).toBe("ab");
    expect(made[0].querySelector("x-part")!.getAttribute("v")).toBe("1");
    expect(made[0].ownerDocument!.querySelector("x-part")).toBe(made[0].childNodes[1]);
    expect(made[0].ownerDocument!.querySelector("x-none")).toBeNull();
  });

  it("中身をページとして書く要素", async () => {
    expect(await draw({ n: 1 }, `<x-frame><p data-wcs="textContent: n"></p></x-frame>`)).toBe(`<x-frame data-connected=""><p data-wcs="textContent: n">1</p></x-frame>`);
  });

  it("宣言に無いメンバの束縛は、その束縛だけが失敗する", async () => {
    expect(await draw({ x: 1, got: 0 }, `<x-load of="a" data-wcs="nope: x; value: got"></x-load>{{ got }}`)).toContain("&lt;a&gt;");
    expect(said.join()).toContain("nope");
  });

  it("DOM が要ると言った要素のあるページは、描かずに失敗し、要素は切り離す", async () => {
    await expect(draw({ x: "v" }, `<x-load data-wcs="bad: x"></x-load>`)).rejects.toThrow("needs a DOM: v");
    expect((made[0] as Load).log).toContain("disconnected");
  });
});

describe("属性だけを束縛する要素", () => {
  it("後に続くものを書く", async () => {
    expect(await draw({ h: "/a" }, `<x-link data-wcs="to: h; onclick: go">t{{ h }}</x-link>`))
      .toBe(`<x-link data-wcs="to: h; onclick: go" to="/a"></x-link><a href="/q/a" n="2">t<!--wcs-t:h-->/a<!--wcs-/t--></a>`);
    expect(await draw({ h: null }, `<x-link to="/m" data-wcs="attr.to: h">t</x-link><x-link to="none">t</x-link>`))
      .toBe(`<x-link data-wcs="attr.to: h"></x-link><a href="/qnull" n="1">t</a><x-link to="none">t</x-link>`);
    expect(await draw({ h: null }, `<x-link to="/m" data-wcs="to: h">t</x-link>`)).toContain(`<x-link data-wcs="to: h"></x-link>`);
  });

  it("行の中では、何を束縛したかを書く", async () => {
    expect(await draw({ l: [{ h: "/a", y: true }] }, `<template data-wcs="for: l"><x-link data-wcs="to: .h; attr.b: .h; class.on: .y">{{ .h }}</x-link></template>`))
      .toContain(`<x-link data-wcs-wired="to" to="/a" b="/a" class="on"></x-link><a href="/q/a" n="4">/a</a>`);
  });
});

it("パッケージが読んだものと、リクエストごとのもの", async () => {
  expect(await draw({ n: 1 }, `<x-box>{{ n }}</x-box>`, { url: new URL("http://h/p") })).toBe(`<x-box in="true" of="r">/q|/p|<!--wcs-t:n-->1<!--wcs-/t--></x-box>`);
  expect(await draw({ n: 1 }, `<template data-wcs="if: n"><x-box>{{ n }}</x-box></template>`)).toContain(`<x-box in="false" of="r">/q|undefined|1</x-box>`);
});

describe("描けないもの", () => {
  it.each([
    ["for: / if: の中の動く要素", `<template data-wcs="if: a"><x-load></x-load></template>`, "a <x-load> in a for: / if: template"],
    ["動く要素の中の、ほかの要素", `<x-load><p>x</p></x-load>`, "a <p> in a <x-load>"],
    ["動く要素の中の、パッケージのほかの要素", `<x-load><x-link></x-link></x-load>`, "a <x-link> in a <x-load>"],
    ["動く要素の style", `<x-load data-wcs="style.top: a"></x-load>`, `"top" of a <x-load>`],
    ["中身の束縛", `<x-load data-wcs="textContent: a"></x-load>`, "a binding of the content of a <x-load>"],
    ["ホストの、知らないプロパティ", `<x-link data-wcs="href: a"></x-link>`, `"href" of a <x-link>`],
    ["ページのホストの、後から効かない属性", `<x-link data-wcs="attr.aria-label: a"></x-link>`, `a bound attribute "aria-label" of a <x-link>`],
    ["ホストの #init=", `<x-link data-wcs="to#init=none: a"></x-link>`, "#init=none"],
    ["束縛を見ない要素の束縛", `<x-none data-wcs="attr.a: a"></x-none>`, "a binding on a <x-none>"],
    ["束縛を読まない所の要素", `<div data-wcs-ignore><x-none></x-none></div>`, "a <x-none> where no binding is read"],
    ["束縛を読まない要素", `<x-none data-wcs-ignore></x-none>`, "a <x-none> where no binding is read"],
    ["要素の中の状態", `<x-box><wcs-state enable-ssr json="{}"></wcs-state></x-box>`, "a <wcs-state> in an element that is drawn here (a route)"],
  ])("%s", (_name, html, message) => {
    expect(reasons(html)).toEqual([message]);
  });

  it("束ねた HTML の中の要素は、値を見て分かる", async () => {
    await expect(draw({ h: "<x-none></x-none>" }, `<div data-wcs="html: h"></div>`)).rejects.toThrow("the HTML a binding gives a <div> has a <x-none>");
    expect(await draw({ h: "<b>x</b>" }, `<div data-wcs="html: h"></div>`)).toContain("<b>x</b>");
  });
});
