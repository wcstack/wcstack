import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapCookie } from "../src/bootstrapCookie";
import { WcsCookie } from "../src/components/Cookie";

let cookies: string;
let store: EventTarget;
bootstrapCookie();

function page(html: string): WcsCookie {
  document.body.innerHTML = html;
  return document.querySelector("wcs-cookie") as WcsCookie;
}

beforeEach(() => {
  cookies = "XSRF-TOKEN=a%3D; other=o";
  store = new EventTarget();
  vi.stubGlobal("cookieStore", store);
  vi.spyOn(document, "cookie", "get").mockImplementation(() => cookies);
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("<wcs-cookie>", () => {
  it("wcBindable: Core の出力とコマンドに、属性に映る 2 つの入力を足す", () => {
    expect(WcsCookie.wcBindable.properties.map(({ name }) => name)).toEqual(["value", "supported", "error", "errorInfo"]);
    expect(WcsCookie.wcBindable.inputs).toEqual([{ name: "name", attribute: "name" }, { name: "decode", attribute: "decode" }]);
    expect(WcsCookie.wcBindable.commands).toEqual([{ name: "read" }]);
    expect(WcsCookie.hasConnectedCallbackPromise).toBe(true);
  });

  it("接続したときに読み、表示されない。connectedCallbackPromise は解決済み", async () => {
    const el = page(`<wcs-cookie name="XSRF-TOKEN" decode></wcs-cookie>`);
    expect([el.value, el.supported, el.error, el.errorInfo]).toEqual(["a=", true, null, null]);
    expect(el.style.display).toBe("none");
    await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
  });

  it("接続する前は読まない", () => {
    const el = document.createElement("wcs-cookie") as WcsCookie;
    el.name = "other";
    expect([el.value, el.name, el.decode]).toEqual([null, "other", false]);
    document.body.append(el);
    expect(el.value).toBe("o");
  });

  it("name と decode の変更は、すぐに効く", () => {
    const el = page(`<wcs-cookie name="other"></wcs-cookie>`);
    el.name = "XSRF-TOKEN";
    expect(el.value).toBe("a%3D");
    el.decode = true;
    expect(el.value).toBe("a=");
    el.removeAttribute("name");
    expect([el.name, el.value]).toEqual(["", null]);
  });

  it("null は属性を外し、undefined は書かれていた属性に戻す", () => {
    const el = page(`<wcs-cookie name="other" decode></wcs-cookie>`);
    el.name = null;
    el.decode = null;
    expect([el.hasAttribute("name"), el.hasAttribute("decode")]).toEqual([false, false]);
    el.name = undefined;
    el.decode = undefined;
    expect([el.getAttribute("name"), el.decode, el.value]).toEqual(["other", true, "o"]);
  });

  it("change を追い、外したら追わない。戻したら読み直す", () => {
    const el = page(`<wcs-cookie name="other"></wcs-cookie>`);
    const change = (next: string): void => { cookies = next; store.dispatchEvent(new Event("change")); };
    change("other=1");
    expect(el.value).toBe("1");
    el.remove();
    change("other=2");
    expect(el.value).toBe("1");
    document.body.append(el);
    expect(el.value).toBe("2");
  });

  it("read() は今の値を読んで返す", () => {
    const el = page(`<wcs-cookie name="other"></wcs-cookie>`);
    cookies = "other=now";
    expect(el.read()).toBe("now");
    expect(el.value).toBe("now");
  });
});
