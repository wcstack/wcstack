import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WcsCookie } from "../src/components/Cookie";
import { bootstrapCookie } from "../src/bootstrapCookie";
import { setConfig } from "../src/config";
import { getStates } from "./helpers";
import { WcsCookieSnapshot } from "../src/types";

function createCookieElement(): WcsCookie {
  const el = document.createElement("wcs-cookie") as WcsCookie;
  document.body.appendChild(el);
  return el;
}

// wcs-cookie:change の detail は常に 4 フィールド全てを持つスナップショット
// （CookieCore._tell() 参照）。テストでは必要なフィールドだけ上書きする。
function makeDetail(overrides: Partial<WcsCookieSnapshot> = {}): WcsCookieSnapshot {
  return {
    value: null,
    supported: false,
    error: null,
    errorInfo: null,
    ...overrides,
  };
}

describe("Cookie: CustomStateSet (:state()) reflection", () => {
  beforeEach(() => {
    setConfig({ tagNames: { cookie: "wcs-cookie" } });
    bootstrapCookie();
    vi.stubGlobal("cookieStore", undefined);
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("初期状態は全てオフ（states が空）", () => {
    const el = createCookieElement();
    expect(getStates(el)).toEqual(new Set());
  });

  it("wcs-cookie:change(error あり) で error が on になる", () => {
    const el = createCookieElement();
    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ error: { message: "x" } }) }));
    expect(getStates(el)?.has("error")).toBe(true);
  });

  it("wcs-cookie:change(error: null) で error が off に戻る", () => {
    const el = createCookieElement();
    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ error: { message: "x" } }) }));
    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ error: null }) }));
    expect(getStates(el)?.has("error")).toBe(false);
  });

  it("wcs-cookie:change(supported: true) で supported が on になる", () => {
    const el = createCookieElement();
    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ supported: true }) }));
    expect(getStates(el)?.has("supported")).toBe(true);
  });

  it("wcs-cookie:change(supported: false) で supported が off に戻る", () => {
    const el = createCookieElement();
    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ supported: true }) }));
    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ supported: false }) }));
    expect(getStates(el)?.has("supported")).toBe(false);
  });

  it("1回の wcs-cookie:change で error と supported が整合的に同時更新される", () => {
    const el = createCookieElement();
    el.dispatchEvent(new CustomEvent("wcs-cookie:change", {
      detail: makeDetail({ error: { message: "x" }, supported: true }),
    }));
    expect(getStates(el)).toEqual(new Set(["error", "supported"]));

    el.dispatchEvent(new CustomEvent("wcs-cookie:change", {
      detail: makeDetail({ error: null, supported: false }),
    }));
    expect(getStates(el)).toEqual(new Set());
  });

  it("attachInternals 不在でも throw しない（debugStates は空配列）", () => {
    const proto = HTMLElement.prototype as any;
    const original = proto.attachInternals;
    delete proto.attachInternals;

    let el!: WcsCookie;
    try {
      expect(() => {
        el = document.createElement("wcs-cookie") as WcsCookie;
      }).not.toThrow();
    } finally {
      proto.attachInternals = original;
    }

    expect(el.debugStates).toEqual([]);
    expect(() => {
      el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ supported: true }) }));
    }).not.toThrow();
  });

  it("probe が SyntaxError を投げる環境（旧Chromium相当）でも _internals が無効化され動作継続する", () => {
    const proto = HTMLElement.prototype as any;
    const original = proto.attachInternals;
    proto.attachInternals = function (): ElementInternals {
      return {
        states: {
          add: () => { throw new DOMException("Failed to execute 'add' on 'CustomStateSet'", "SyntaxError"); },
          delete: () => {},
          has: () => false,
        },
      } as unknown as ElementInternals;
    };

    let el!: WcsCookie;
    try {
      expect(() => {
        el = document.createElement("wcs-cookie") as WcsCookie;
      }).not.toThrow();
    } finally {
      proto.attachInternals = original;
    }

    expect(el.debugStates).toEqual([]);
    expect(() => {
      el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ supported: true }) }));
    }).not.toThrow();
  });

  it("states.add が後から throw しても never-throw（反映だけが黙って抜ける）", () => {
    const proto = HTMLElement.prototype as any;
    const original = proto.attachInternals;
    let armed = false;
    proto.attachInternals = function (): ElementInternals {
      const set = new Set<string>();
      return {
        states: {
          add: (name: string) => { if (armed) throw new DOMException("boom", "SyntaxError"); set.add(name); },
          delete: (name: string) => { set.delete(name); },
          has: (name: string) => set.has(name),
          [Symbol.iterator]: () => set[Symbol.iterator](),
        },
      } as unknown as ElementInternals;
    };

    let el!: WcsCookie;
    try {
      el = document.createElement("wcs-cookie") as WcsCookie;
    } finally {
      proto.attachInternals = original;
    }
    armed = true;

    expect(() => {
      el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ error: { message: "x" }, supported: true }) }));
    }).not.toThrow();
    expect(el.debugStates).toEqual([]);
  });

  it("debugStates はスナップショットを返す（返り値を変更しても states に影響しない）", () => {
    const el = createCookieElement();
    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ supported: true }) }));

    const snapshot = el.debugStates;
    snapshot.push("injected");

    expect(el.debugStates).toEqual(["supported"]);
    expect(getStates(el)?.has("injected")).toBe(false);
  });

  it("debug-states 属性ありで data-wcs-state-* がトグルされる", () => {
    const el = createCookieElement();
    el.setAttribute("debug-states", "");

    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ error: { message: "x" }, supported: true }) }));
    expect(el.hasAttribute("data-wcs-state-error")).toBe(true);
    expect(el.hasAttribute("data-wcs-state-supported")).toBe(true);

    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ error: null, supported: false }) }));
    expect(el.hasAttribute("data-wcs-state-error")).toBe(false);
    expect(el.hasAttribute("data-wcs-state-supported")).toBe(false);
  });

  it("debug-states 属性なしでは data-wcs-state-* が一切書かれない", () => {
    const el = createCookieElement();

    el.dispatchEvent(new CustomEvent("wcs-cookie:change", { detail: makeDetail({ error: { message: "x" }, supported: true }) }));

    expect(el.hasAttribute("data-wcs-state-error")).toBe(false);
    expect(el.hasAttribute("data-wcs-state-supported")).toBe(false);
  });
});
