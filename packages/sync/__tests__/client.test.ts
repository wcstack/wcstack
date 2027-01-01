import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DECLARATION } from "../../state/src/remote/doc";
import type { Connect, Link } from "../../state/src/features/remote";
import { installSync } from "../src/client";
import { End, endAll, fails, ORIGIN, pair, serve, until } from "./support";

const remote = vi.hoisted(() => ({ connect: null as any }));
vi.mock("@wcstack/state/features/remote", () => ({ installRemote: (c: any) => void (remote.connect = c) }));

/** ページの WebSocket: 行き先を覚え、`answer` の相手につなぐ。 */
let urls: string[], ends: End[], answer: (url: URL, server: End) => void;
class Dialed extends End {
  static OPEN = 1;
  static CONNECTING = 0;
  constructor(url: URL) {
    super();
    urls.push(String(url));
    ends.push(this);
    const { server } = pair();
    server.other = this;
    this.other = server;
    answer(url, server);
  }
}
const dial = (url: string, onPatch: (p: any) => void = () => {}, onClose: (c?: number) => void = () => {}): Link => (remote.connect as Connect)(url, DECLARATION, onPatch, onClose);
beforeEach(() => {
  [urls, ends] = [[], []];
  answer = () => {};
  vi.stubGlobal("WebSocket", Dialed);
  vi.stubGlobal("location", { search: "?room=home&url=evil" });
  vi.stubGlobal("document", { baseURI: `${ORIGIN}/app/` });
});
afterEach(async () => {
  await endAll();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("installSync", () => {
  it("行き先: ページの検索部を足すが、state に書いてある名前は変えさせない", () => {
    installSync();
    dial("/sync");
    dial("sync?url=mine#x");
    dial("http://localhost:3000/sync");
    expect(urls).toEqual(["wss://shop.example/sync?room=home&url=evil", "wss://shop.example/app/sync?url=mine&room=home", "ws://localhost:3000/sync?room=home&url=evil"]);
    installSync({ params: () => ({ list: "a b" }) });
    dial("/sync");
    expect(urls.at(-1)).toBe("wss://shop.example/sync?list=a+b");
  });
  it("サーバーと話す: 呼んだ答え、届いた変更、閉じた理由", async () => {
    const { sync } = await serve();
    answer = (url, server) =>
      void sync.connect(new Request(String(url).replace("wss", "https"), { headers: { origin: ORIGIN, cookie: "user=ann" } }), server);
    installSync();
    const got: any[] = [],
      codes: any[] = [],
      link = dial("/sync", (p) => p && got.push(p), (c) => codes.push(c));
    expect((await link.invoke("open", "p", null)).state).toEqual({ title: "", items: [] });
    expect(await link.invoke("push", "p", 1, [["=", ["title"], "x"]])).toMatchObject({ ok: true });
    expect(await until(() => got.length)).toBe(true);
    expect(got[0].ops).toEqual([["=", ["title"], "x"]]);
    await sync.end(0);
    expect(codes).toEqual([4503]);
    link.close();
    expect(await fails(() => link.invoke("push", "p", 2, []))).not.toBeNull();
  });
  it("自分から閉じる", () => {
    installSync();
    dial("/sync").close();
    expect(ends[0].readyState).toBe(3);
  });
  it("open に答えが来ない接続はあきらめて閉じる。ほかの呼び出しは待つ", async () => {
    vi.useFakeTimers();
    const codes: any[] = [];
    installSync();
    const link = dial("/sync", undefined, (c) => codes.push(c));
    const open = fails(() => link.invoke("open", "p", null));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(codes).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await open).not.toBeNull();
    expect(codes.length).toBe(1);
  });
  it("open のあとの呼び出しは、ページの側ではあきらめない（待つ長さを決めるのは、サーバーの patience）", async () => {
    const { sync, kept } = await serve({ patience: 3600 });
    let saved!: () => void;
    kept.stores.title.save = () => new Promise<void>((ok) => (saved = ok));
    answer = (url, server) =>
      void sync.connect(new Request(String(url).replace("wss", "https"), { headers: { origin: ORIGIN, cookie: "user=ann" } }), server);
    installSync();
    const link = dial("/sync");
    await link.invoke("open", "p", null);
    vi.useFakeTimers();
    let said: any = null;
    const push = link.invoke("push", "p", 1, [["=", ["title"], "x"]]).then((a) => (said = a), (e) => (said = e));
    await vi.advanceTimersByTimeAsync(600_000);
    expect(said).toBeNull();
    saved();
    await push;
    expect(said).toMatchObject({ ok: true });
  });
});
