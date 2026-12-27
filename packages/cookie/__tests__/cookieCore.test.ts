import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CookieCore } from "../src/core/CookieCore";
import type { WcsCookieSnapshot } from "../src/types";

/** ブラウザが持つ cookie と、その変化の知らせ（Cookie Store API）の代役。 */
let cookies: string;
let store: EventTarget | undefined;
let core: CookieCore;
const told: WcsCookieSnapshot[] = [];
const rotate = (next: string): void => { cookies = next; store?.dispatchEvent(new Event("change")); };

beforeEach(() => {
  cookies = "";
  told.length = 0;
  store = new EventTarget();
  vi.stubGlobal("cookieStore", store);
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookies);
  core = new CookieCore();
  core.addEventListener("wcs-cookie:change", (e) => told.push((e as CustomEvent).detail));
});
afterEach(() => {
  core.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CookieCore", () => {
  it("observe() が戻ったときには、値がある。ready は解決済み", async () => {
    cookies = "a=1; XSRF-TOKEN=t0; b=2";
    expect([core.value, core.supported, core.name]).toEqual([null, false, ""]);
    await core.observe("XSRF-TOKEN");
    expect([core.value, core.supported, core.error, core.errorInfo, core.name]).toEqual(["t0", true, null, null, "XSRF-TOKEN"]);
    expect(told).toEqual([{ value: "t0", supported: true, error: null, errorInfo: null }]);
    await expect(core.ready).resolves.toBeUndefined();
  });

  it("wcBindable の getter は、1 つのイベントからそれぞれの出力を取り出す", () => {
    const detail = { value: "v", supported: true, error: { message: "m" }, errorInfo: { code: "c" } };
    const event = new CustomEvent("wcs-cookie:change", { detail });
    expect(CookieCore.wcBindable.properties.map(({ name, getter }) => [name, getter!(event)])).toEqual(Object.entries(detail));
    expect(CookieCore.wcBindable.commands).toEqual([{ name: "read" }]);
  });

  it("名前はちょうど同じものだけ。値の = は値のうち、同じ名前は最初のもの、= の無いものは飛ばす", () => {
    cookies = "xsrf=lower; bare; my-XSRF=no;XSRF=a=b==; XSRF=second; empty=";
    core.observe("XSRF");
    expect(core.value).toBe("a=b==");
    core.observe("empty");
    expect(core.value).toBe("");
    core.observe("bare");
    expect(core.value).toBe(null);
  });

  it("名前が空なら何も読まない", () => {
    cookies = "=nameless; a=1";
    core.observe("");
    expect([core.value, core.supported]).toEqual([null, true]);
  });

  it("サーバーや別のタブが入れ替えると追う。消えたら null、同じ値の入れ直しは知らせない", () => {
    core.observe("t");
    rotate("t=1");
    rotate("t=1; other=1");
    rotate("t=2");
    rotate("");
    expect(told.map(({ value }) => value)).toEqual([null, "1", "2", null]);
  });

  it("decode は %XX を戻す。付けなければそのまま", () => {
    cookies = "t=a%3D%E3%81%82";
    core.observe("t");
    expect(core.value).toBe("a%3D%E3%81%82");
    core.observe("t", { decode: true });
    expect(core.value).toBe("a=あ");
  });

  it("戻せない値は null で、error / errorInfo が言う。次に読めたら消える", () => {
    cookies = "t=100%";
    core.observe("t", { decode: true });
    expect(core.value).toBe(null);
    expect(core.error!.message).toContain('"t"');
    expect(core.errorInfo).toEqual({ code: "invalid-data", phase: "decode", recoverable: false, message: core.error!.message });
    expect(core.read()).toBe(null);
    expect(told).toHaveLength(1);
    rotate("t=ok");
    expect([core.value, core.error, core.errorInfo]).toEqual(["ok", null, null]);
  });

  it("cookie を読めない文書（sandbox の iframe）では投げず、not-allowed", () => {
    vi.spyOn(document, "cookie", "get").mockImplementation(() => { throw new DOMException("sandboxed", "SecurityError"); });
    core.observe("t");
    expect([core.value, core.error]).toEqual([null, { message: "sandboxed" }]);
    expect(core.errorInfo).toEqual({ code: "not-allowed", phase: "execute", recoverable: false, message: "sandboxed" });
    vi.spyOn(document, "cookie", "get").mockImplementation(() => { throw "text"; });
    core.read();
    expect(core.error).toEqual({ message: "text" });
  });

  describe("Cookie Store API の無いページ（HTTP のページ・前のブラウザ）", () => {
    beforeEach(() => { vi.stubGlobal("cookieStore", undefined); });

    it("supported は false で、値は読める。read() で読み直す", () => {
      cookies = "t=1";
      core.observe("t");
      expect([core.value, core.supported]).toEqual(["1", false]);
      cookies = "t=2";
      expect(core.value).toBe("1");
      expect(core.read()).toBe("2");
      expect(core.value).toBe("2");
    });

    it("タブがまた表示されたときに読み直す。隠れたときは読まない", () => {
      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      core.observe("t");
      cookies = "t=1";
      document.dispatchEvent(new Event("visibilitychange"));
      expect(core.value).toBe(null);
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(core.value).toBe("1");
    });
  });

  it("dispose() の後は追わない。値は残り、引数なしの observe() は同じ cookie を同じ読み方で追い直す", () => {
    cookies = "t=%31";
    core.observe("t", { decode: true });
    core.dispose();
    core.dispose();
    rotate("t=%32");
    expect(core.value).toBe("1");
    core.observe();
    expect(core.value).toBe("2");
  });

  it("observe() を重ねても、聞くのは 1 回だけ", () => {
    const add = vi.spyOn(store!, "addEventListener");
    core.observe("a");
    core.observe("b");
    core.observe("b");
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("document の無い所（SSR・worker）では、null で supported は false", () => {
    vi.stubGlobal("cookieStore", undefined);
    vi.stubGlobal("document", undefined);
    core.observe("t");
    expect([core.value, core.supported, core.error]).toEqual([null, false, null]);
    expect(told).toEqual([]);
  });

  it("target を渡すと、そこへ知らせる（bubbles）", () => {
    const target = new EventTarget();
    const seen: Event[] = [];
    target.addEventListener("wcs-cookie:change", (e) => seen.push(e));
    const other = new CookieCore(target);
    other.observe("t");
    other.dispose();
    expect(seen.map(({ bubbles }) => bubbles)).toEqual([true]);
  });
});
