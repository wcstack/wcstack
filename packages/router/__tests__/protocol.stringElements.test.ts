// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/string-elements.test.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================

// DOM なしで動く要素の土台（/protocol/string-elements.ts の StringElement）の共有適合テスト。
// 生成コピーと同じ単位で各パッケージへ配布される（scripts/sync-protocol-types.mjs）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { StringElement, type StringDocument } from "../src/protocol/stringElements.js";

const NOWHERE: StringDocument = { baseURI: "", defaultView: null, querySelector: () => null };

class Watched extends StringElement {
  static readonly observedAttributes = ["of"];
  readonly log: string[] = [];
  connectedCallback(): void {
    this.log.push("connected");
  }
  disconnectedCallback(): void {
    this.log.push("disconnected");
  }
  attributeChangedCallback(name: string, before: string | null, value: string | null): void {
    this.log.push(`${name} ${before} ${value}`);
  }
}

afterEach(() => vi.restoreAllMocks());

describe("StringElement", () => {
  const el = (attributes: [string, string][] = []): StringElement => {
    const x = new StringElement();
    x.$place("x-a", attributes, null, NOWHERE);
    return x;
  };

  it("属性: 名前は小文字、変わったら class に知らせる", () => {
    const x = el([["a", "1"]]);
    x.setAttribute("B", 2);
    expect([x.hasAttribute("A"), x.getAttribute("b"), x.getAttribute("c")]).toEqual([true, "2", null]);
    x.removeAttribute("a");
    x.removeAttribute("a");
    expect(x.attributes).toEqual([{ name: "b", value: "2" }]);
    const watched = new Watched();
    watched.$place("x-w", [["of", "0"], ["other", "0"]], null, NOWHERE);
    watched.$connect();
    watched.setAttribute("of", "q");
    watched.setAttribute("other", "q");
    watched.removeAttribute("of");
    watched.$disconnect();
    expect(watched.log).toEqual(["of null 0", "connected", "of 0 q", "of q null", "disconnected"]);
  });

  it("style.display と class", () => {
    const x = el([["style", "color: red; display: block"], ["class", "a"]]);
    expect(x.style.display).toBe("block");
    x.style.display = "none";
    expect(x.getAttribute("style")).toBe("color: red; display: none;");
    x.classList.toggle("b", true);
    x.classList.toggle("a", false);
    x.classList.toggle("a", false);
    expect(x.getAttribute("class")).toBe("b");
    expect(el().style.display).toBe("");
    const bare = el();
    bare.classList.toggle("a", true);
    bare.style.display = "none";
    expect(bare.attributes.map((a) => a.value)).toEqual(["a", "display: none;"]);
  });

  it("イベント: capture が先、once は一度、同じものは一つ、投げても次へ続く", () => {
    const x = el();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log: string[] = [];
    const on = (e: Event): void => void log.push(`on ${e.target === x}`);
    const object = { handleEvent: (): void => void log.push("object") };
    x.addEventListener("e", on);
    x.addEventListener("e", on);
    x.addEventListener("e", null);
    x.addEventListener("e", () => { throw new Error("x"); });
    x.addEventListener("e", object, { once: true });
    x.addEventListener("e", () => void log.push("capture"), true);
    expect(x.dispatchEvent(new Event("e"))).toBe(true);
    expect(log).toEqual(["capture", "on true", "object"]);
    expect(String(error.mock.calls[0][0])).toBe("Error: x");
    x.removeEventListener("e", on);
    x.removeEventListener("none", on, { capture: true });
    x.removeEventListener("none", on, {});
    log.length = 0;
    x.dispatchEvent(new Event("e"));
    expect(log).toEqual(["capture"]);
    expect(x.dispatchEvent(new Event("nobody"))).toBe(true);
    x.addEventListener("stop", (e) => e.preventDefault());
    expect(x.dispatchEvent(new Event("stop", { cancelable: true }))).toBe(false);
  });

  it("木とレジストリ", async () => {
    const outer = el();
    const inner = el([["k", "v"]]);
    outer.childNodes = ["a", inner];
    expect([outer.contains(outer), outer.contains(inner), inner.contains(outer)]).toEqual([true, true, false]);
    expect(outer.querySelectorAll("x-a")).toEqual([inner]);
    expect(outer.querySelector("x-b")).toBeNull();
    expect(outer.customElementRegistry.get()).toBe(StringElement);
    expect(outer.attachShadow()).toBeUndefined();
    outer.customElementRegistry.upgrade();
    expect(await outer.customElementRegistry.whenDefined()).toBe(StringElement);
    expect(outer.textContent).toBe("a");
    expect((inner as any)[Symbol.for("nodejs.util.inspect.custom")]()).toBe(`<x-a k="v">`);
    outer.$connect();
    outer.$disconnect();
    expect(outer.isConnected).toBe(false);
  });
});
