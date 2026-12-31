import { describe, expect, it, vi } from "vitest";
import { fromWebSocket, Socket, toRequest } from "../src/exports";
import { pair } from "./support";

describe("Socket", () => {
  it("聞く人が来るまでの言葉をとっておく。多すぎたら閉じる", () => {
    const close = vi.fn(),
      s = new Socket({ send: () => {}, close });
    s.received("a");
    s.received("b");
    const got: unknown[] = [],
      hear = (d: unknown) => void got.push(d);
    s.on("message", hear);
    s.received("c");
    expect(got).toEqual(["a", "b", "c"]);
    s.off("message", hear);
    for (let i = 0; i < 64; i++) s.received(i);
    expect(close).not.toHaveBeenCalled();
    s.received("65");
    expect(close).toHaveBeenCalledExactlyOnceWith(4400);
    expect(s.over).toBe(true);
  });
  it("閉じた後は、送らず、聞かず、二度閉じない", () => {
    const send = vi.fn(),
      close = vi.fn(),
      over = vi.fn(),
      s = new Socket({ send, close });
    s.on("close", over);
    s.close(1013);
    s.close(4401);
    s.closed();
    s.send("x");
    s.received("x");
    expect(send).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledExactlyOnceWith(4503);
    expect(over).toHaveBeenCalledTimes(1);
    expect(s.bufferedAmount).toBeUndefined();
  });
  it("標準の WebSocket から作る", () => {
    const { page, server } = pair(),
      s = fromWebSocket(server);
    server.bufferedAmount = 7;
    expect(s.bufferedAmount).toBe(7);
    s.close(4503);
    expect(page.code).toBe(4503);
    const other = pair(),
      t = fromWebSocket(other.server);
    other.server.dispatchEvent(new Event("error"));
    expect(t.over).toBe(true);
  });
});
describe("toRequest", () => {
  it("node:http の要求の、行き先とヘッダー", () => {
    const r = toRequest({ url: "/a?list=1", headers: { host: "shop.example:81", cookie: "a=1", none: undefined, many: ["x", "y"] } });
    expect(r.url).toBe("http://shop.example:81/a?list=1");
    expect([r.headers.get("host"), r.headers.get("cookie"), r.headers.get("many"), r.headers.get("none")]).toEqual(["shop.example:81", "a=1", "x,y", null]);
  });
  it("要求が何と言っても、別の行き先にも誤りにもならない", () => {
    expect(toRequest({ url: "http://evil.example/x", headers: { host: "shop.example" } }).url).toBe("http://shop.example/");
    expect(toRequest({ url: "//evil.example/x", headers: { host: "shop.example" } }).url).toBe("http://shop.example//evil.example/x");
    expect(toRequest({ headers: { host: "a b" } }).url).toBe("http://localhost/");
    expect(toRequest({ url: "/x", headers: { host: "a/b?" } }).url).toBe("http://a/x");
    expect(toRequest({ url: "/x", headers: {} }).url).toBe("http://localhost/x");
  });
});
