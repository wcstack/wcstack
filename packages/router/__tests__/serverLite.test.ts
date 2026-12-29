import { afterEach, describe, expect, it, vi } from "vitest";
import { routerElements } from "../src/server-lite";

// @wcstack/server-lite が描く <wcs-router>。DOM の描画との比べは packages/server/__tests__/string.elements.*
type Any = any;

/** 試験の木（parse5 の形）。`<template>` の中身は content */
const node = (tagName: string, attrs: Record<string, string> = {}, ...kids: Any[]): Any => {
  const n: Any = { nodeName: tagName, tagName, attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })), childNodes: [] };
  const holder = tagName === "template" ? (n.content = { nodeName: "#document-fragment", childNodes: [] }) : n;
  holder.childNodes = kids.map((k) => (typeof k === "string" ? { nodeName: "#text", value: k } : k));
  for (const k of holder.childNodes) k.parentNode = holder;
  return n;
};
const page = (...kids: Any[]): Any => {
  const root: Any = { nodeName: "#document-fragment", childNodes: kids };
  for (const k of kids) k.parentNode = root;
  return root;
};
const route = (attrs: Record<string, string>, ...kids: Any[]): Any => node("wcs-route", attrs, ...kids);
const router = (attrs: Record<string, string>, ...kids: Any[]): Any => node("wcs-router", { "enable-ssr": "", ...attrs }, node("template", {}, ...kids));

let lives: Any[] = [];
/** ページを、束縛の無いものとして書く */
function html(root: Any, at = "http://h/", { baseHref = null as string | null, inPage = true } = {}): string {
  const url = new URL(at);
  const { reading, request } = routerElements.prepare!(root, { url, baseHref });
  const render: Any = { url, baseHref, request, refuse: vi.fn() };
  lives = [];
  let out = "";
  const contents = (n: Any): void => {
    for (const c of (n.content ?? n).childNodes) {
      if (c.tagName === undefined) out += c.value;
      else if (routerElements.tagNames.includes(c.tagName)) routerElements.draw(c, drawing, reading);
      else {
        out += `<${c.tagName}>`;
        if (c.tagName !== "template") contents(c);
        out += `</${c.tagName}>`;
      }
    }
  };
  const drawing: Any = {
    page: root, inPage, contents,
    refuse: (what: string) => { throw new Error(what); },
    html: (x: Any) => void (out += typeof x === "string" ? x : x(render)),
    live(n: Any, make: Any, { content }: Any) {
      const el = make(render);
      lives.push(el);
      out += `<${n.tagName}>`;
      content();
      out += `</${n.tagName}>`;
    },
    host(n: Any, { after }: Any) {
      const attributes = n.attrs.map((a: Any) => [a.name, a.value]);
      const inner = (): string => {
        const before = out;
        out = "";
        contents(n);
        const text = out;
        out = before;
        return text;
      };
      const next = after({ attributes, get: (name: string) => attributes.find(([k]: Any) => k === name)?.[1] ?? null }, inner, render);
      out += `<wcs-link>${next === null ? inner() : ""}</wcs-link>${next ?? ""}`;
    },
  };
  contents(root);
  return out;
}
const outlet = (text: string): string => text.slice(text.indexOf("</wcs-router>") + 13);
const refused = (root: Any, at?: string): string => {
  try {
    html(root, at);
  } catch (error) {
    return (error as Error).message;
  }
  return "";
};

afterEach(() => vi.restoreAllMocks());

describe("ルート", () => {
  const routes = (): Any[] => [
    route({ path: "/" }, "top"),
    route({ path: "/users", name: "users" }, "U", route({ index: "" }, "all"), node("div", {}, route({ path: ":id(int)", name: "user" }, "one"))),
    route({ fallback: "", name: "nf" }, "none"),
  ];

  it("url に当たるルートの中身を、クライアントが引き取る印とともに outlet に書く", () => {
    expect(outlet(html(page(router({}, ...routes()), { nodeName: "#text", value: "\n" }, node("wcs-outlet", { id: "o" })), "http://h/users/7?q=1")))
      .toBe('\n<wcs-outlet id="o" data-wcs-ssr=""><!--@@wcs-route-ph:/--><!--@@wcs-route-ph:/users--><!--@@wcs-route-start:/users-->U<!--@@wcs-route-ph:/users/--><div>' +
        "<!--@@wcs-route-ph:/users/:id(int)--><!--@@wcs-route-start:/users/:id(int)-->one<!--@@wcs-route-end:/users/:id(int)--></div><!--@@wcs-route-end:/users--><!--@@wcs-route-ph:--></wcs-outlet>");
    expect(lives[0]).toMatchObject({ path: "/users/7", params: { id: "7" }, typedParams: { id: 7 }, searchParams: { q: "1" }, routeName: "user", data: null, leaving: null });
  });

  it("outlet が無ければ router のすぐ後に置き、当たらなければ fallback", () => {
    expect(outlet(html(page(router({}, ...routes())), "http://h/zz"))).toMatch(/^<wcs-outlet data-wcs-ssr="">.*<!--@@wcs-route-start:-->none/);
  });

  it("guard のあるルートは描かず、outlet を印なしで空けておく", () => {
    const guarded = (): Any[] => [route({ path: "/a" }, "a", node("wcs-guard-handler")), node("wcs-guard-handler"), route({ path: "/b", guard: "" }, "b")];
    expect(outlet(html(page(router({}, ...guarded())), "http://h/a"))).toMatch(/^<wcs-outlet><!--@@route:[-\w]+--><!--@@route:[-\w]+--><\/wcs-outlet>$/);
    expect(outlet(html(page(router({}, ...guarded()), node("wcs-outlet")), "http://h/b"))).toMatch(/^<wcs-outlet><!--@@route:/);
    // 外にあっても、直前のルートを守る。前に何も無ければ何も守らない
    expect(outlet(html(page(router({}, node("wcs-guard-handler"), route({ path: "/" }, "x"), route({ path: "/c" }), node("wcs-guard-handler"))), "http://h/"))).toContain("x<!--@@wcs-route-end:/-->");
  });

  it("basename は属性か <base href>。enable-ssr が無ければブラウザだけで動く", () => {
    expect(outlet(html(page(router({ basename: "/app" }, ...routes())), "http://h/app/users"))).toContain("Uall".replace("all", ""));
    expect(html(page(router({}, ...routes())), "http://h/app/", { baseHref: "/app/" })).toContain("top");
    const client = node("wcs-router", {}, node("template", {}, ...routes()));
    expect(html(page(client, node("wcs-outlet")))).toBe("<wcs-router><template></template></wcs-router><wcs-outlet></wcs-outlet>");
    expect(html(page(node("wcs-router")))).toBe("<wcs-router></wcs-router>");
  });

  it("同じルートのリクエストは、同じ鍵", () => {
    const root = page(router({}, ...routes()));
    const key = (path: string): string => routerElements.prepare!(root, { url: new URL(path, "http://h"), baseHref: null }).key;
    expect(key("/users/1?a=1")).toBe(key("/users/2"));
    expect(key("/users")).not.toBe(key("/users/2"));
    expect(routerElements.prepare!(page(), { url: null, baseHref: null })).toEqual({ key: "", reading: null, request: null });
  });

  it("親と index の子は同じパスでも、別のルート", () => {
    const admin = (): Any => page(router({}, route({ path: "/" }, "A", route({ index: "" }, "home"), route({ path: "x" }, "X"))));
    expect(outlet(html(admin()))).toContain("<!--@@wcs-route-start:/-->A<!--@@wcs-route-ph://--><!--@@wcs-route-start://-->home<!--@@wcs-route-end://-->");
    expect(outlet(html(admin(), "http://h/x"))).toContain("A<!--@@wcs-route-ph://--><!--@@wcs-route-ph:/x--><!--@@wcs-route-start:/x-->X");
  });

  it.each([
    ["2 つ目の router", () => page(router({}, route({ path: "/" })), router({})), "a second <wcs-router>"],
    ["template の無い router", () => page(node("wcs-router", { "enable-ssr": "" })), "a <wcs-router> without a <template>"],
    ["path の無いルート", () => page(router({}, route({}))), "a <wcs-route> without path, index or fallback"],
    ["中の fallback", () => page(router({}, route({ path: "/" }, route({ fallback: "" })))), "a fallback <wcs-route> in a route, or a second one"],
    ["2 つ目の fallback", () => page(router({}, route({ fallback: "" }), route({ fallback: "" }))), "a fallback <wcs-route> in a route, or a second one"],
    ["当たるルートが無い", () => page(router({}, route({ path: "/b" }))), 'no route of the <wcs-router> for the path "/", and no fallback'],
    ["router の外のルート", () => page(route({ path: "/" })), "a <wcs-route> that is not in a router's <template>"],
    ["shadow root の outlet", () => page(node("wcs-outlet", { "enable-shadow-root": "" })), "a <wcs-outlet> in a shadow root"],
    ["router の無いリンク", () => page(node("wcs-link")), "a <wcs-link> in a page without a <wcs-router>"],
  ])("描けないもの: %s", (_name, root, message) => {
    expect(refused(root())).toBe(message);
  });

  it("描けないもの: url が無い、for: / if: の中のルート", () => {
    expect(() => routerElements.prepare!(page(router({})), { url: null, baseHref: null })).toThrow('no "url" option');
    expect(() => html(page(router({}, route({ path: "/" }))), "http://h/", { inPage: false })).toThrow("that is not in a router's <template>");
  });
});

describe("router の束縛", () => {
  const el = (): Any => {
    html(page(router({ basename: "/", "leave-confirm": "?" }, route({ path: "/" }))));
    const x = lives[0];
    x.$place("wcs-router", [["leave-confirm", "?"], ["basename", "/"]], null, {});
    return x;
  };

  it("描く間の移動は、描画を失敗させる", () => {
    const x = el();
    const refuse = (x.render as Any).refuse;
    x.navigateUrl = null;
    x.replaceUrl = undefined;
    x.basename = null;
    x.proceed();
    x.stay();
    expect(refuse).not.toHaveBeenCalled();
    x.navigateUrl = "/a";
    x.replaceUrl = "/b";
    x.basename = "/c";
    x.navigate();
    x.replace();
    expect(refuse.mock.calls.map(([e]: Any) => /\] (.*) during/.exec(e.message)![1]))
      .toEqual(['navigateUrl became "/a"', 'replaceUrl became "/b"', "basename was bound", "navigate() was called", "replace() was called"]);
    expect([x.navigateUrl, x.replaceUrl, x.basename]).toEqual([null, null, "/"]);
    x.removeAttribute("basename");
    expect(x.basename).toBe("");
  });

  it("離れる前の確認は、属性に書く", () => {
    const x = el();
    expect([x.leaveConfirm, x.leaveHold]).toEqual(["?", false]);
    x.leaveConfirm = true;
    x.leaveHold = true;
    expect([x.leaveConfirm, x.leaveHold]).toEqual(["Leave this page? Changes you made may not be saved.", true]);
    x.leaveConfirm = false;
    expect(x.leaveConfirm).toBeNull();
    x.leaveConfirm = undefined;
    expect(x.leaveConfirm).toBe("?");
  });
});

describe("リンク", () => {
  const link = (attrs: Record<string, string>, at = "http://h/a/1?q=1&r=2", more: Record<string, string> = {}): string => {
    const out = html(page(node("wcs-link", attrs, "t"), router(more, route({ fallback: "" }))), at);
    return out.slice(out.indexOf("</wcs-link>") + 11, out.indexOf("<wcs-router>"));
  };

  it.each([
    [{ to: "/b" }, '<a href="/b" data-wcs-ssr-link="">t</a>'],
    [{ to: "/a/1" }, '<a href="/a/1" class="active" aria-current="page" data-wcs-ssr-link="">t</a>'],
    [{ to: "/a", match: "prefix" }, '<a href="/a" class="active" aria-current="true" data-wcs-ssr-link="">t</a>'],
    [{ to: "?q=1", match: "prefix", current: "step" }, '<a href="/a/1?q=1" class="active" aria-current="step" data-wcs-ssr-link="">t</a>'],
    [{ to: "/a/1?q=1", "query-keys": "q" }, '<a href="/a/1?q=1" class="active" aria-current="true" data-wcs-ssr-link="">t</a>'],
    [{ to: "/a/1?q=1" }, '<a href="/a/1?q=1" data-wcs-ssr-link="">t</a>'],
    [{ to: "https://e.com/x#h", title: "a&\"\u00a0", "aria-label": "l", id: "i" }, '<a href="https://e.com/x#h" title="a&amp;&quot;&nbsp;" aria-label="l" data-wcs-ssr-link="">t</a>'],
    [{}, '<a data-wcs-ssr-link="">t</a>'],
  ] as [Record<string, string>, string][])("%o", (attrs, a) => {
    expect(link(attrs)).toBe(a);
  });

  it("basename を付ける。読めない行き先は、報告してそのまま残す", () => {
    expect(link({ to: "/" }, "http://h/app/", { basename: "/app" })).toContain('href="/app/" class="active"');
    expect(link({ to: "/x" }, "http://h/app/", { basename: "/app" })).toContain('href="/app/x"');
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(link({ to: "http://[" })).toBe("");
    expect(String(error.mock.calls[0][0])).toContain("Invalid URL in 'to' attribute");
  });
});

describe("レイアウトと head", () => {
  const layout = (attrs: Record<string, string>, ...kids: Any[]): Any => node("wcs-layout", { layout: "L", ...attrs }, ...kids);
  const draw = (l: Any, ...template: Any[]): string => html(page(l, node("template", { id: "L" }, ...template)));

  it("スロットに中身を入れる", () => {
    expect(draw(layout({ name: "n" }, "x", node("i", { slot: "s" }), node("b", { slot: "zz" })), node("main", {}, node("slot")), node("slot", { name: "s" }), node("slot", { name: "e" }, "kept")))
      .toBe('<wcs-layout-outlet name="n"><main>x<b></b></main><i></i><slot>kept</slot></wcs-layout-outlet><template></template>');
    expect(draw(layout({}), node("slot"))).toBe('<wcs-layout-outlet name=""></wcs-layout-outlet><template></template>');
  });

  it.each([
    ["src", layout({ src: "/l.html" }), "a <wcs-layout src>"],
    ["shadow root", layout({ "enable-shadow-root": "" }), "a <wcs-layout> in a shadow root"],
    ["名前の無い layout", node("wcs-layout"), "a <wcs-layout> whose template is not in the page"],
    ["ページに無い template", layout({ layout: "M" }), "a <wcs-layout> whose template is not in the page"],
  ])("描けないもの: %s", (_name, l, message) => {
    expect(() => draw(l, node("slot"))).toThrow(message);
  });

  it("描けないもの: スロット", () => {
    expect(() => draw(layout({}), node("slot", { name: "a" }))).toThrow("a layout without a default <slot>");
    expect(() => draw(layout({}), node("slot"), node("slot"))).toThrow("a layout with two slots of one name");
  });

  it("<wcs-head> は、書いてあるまま残す", () => {
    expect(html(page(node("wcs-head", { "data-a": "1" }, node("title"))))).toBe('<wcs-head data-a="1"><title></title></wcs-head>');
  });

  it("bootstrap() は、パッケージ本体の bootstrap を呼ぶ（DOM で描くとき）", async () => {
    vi.resetModules();
    const bootstrapRouter = vi.fn();
    vi.doMock("../src/exports", () => ({ bootstrapRouter }));
    await routerElements.bootstrap();
    expect(bootstrapRouter).toHaveBeenCalledExactlyOnceWith();
    vi.doUnmock("../src/exports");
  });
});
