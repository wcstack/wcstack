import { afterEach, describe, expect, it } from "vitest";
import { ACCESS, endAll, join, ORIGIN, serve, userOf } from "./support";

afterEach(endAll);
const { shape, write } = ACCESS;
const visitOf = (cookie?: string, host = "shop.example") => new Request(`https://${host}/`, { headers: { host, ...(cookie ? { cookie } : {}) } });

describe('mode: "single"', () => {
  it("初めてのブラウザは鍵をもらい、その鍵の状態にだけ入る", async () => {
    const { sync, kept } = await serve({ access: { mode: "single", shape, write, days: 30 } });
    const v: any = await sync.visit(visitOf());
    expect(v.cookie).toMatch(/^__Host-wcs_single=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Secure; Max-Age=2592000$/);
    const cookie = v.cookie.split(";")[0],
      key = cookie.split("=")[1];
    // 鍵そのものは、利用者にも部屋にも出ない
    expect(JSON.stringify([v.user, v.room])).not.toContain(key);
    const p = await join(sync, null, null, { cookie });
    await p.push(["=", ["title"], "わたしの"]);
    expect([...kept.titles]).toEqual([[v.room, "わたしの"]]);
    const again: any = await sync.visit(visitOf(`a=1; ${cookie}`));
    expect([again.room, again.user, again.cookie]).toEqual([v.room, v.user, v.cookie]);
    expect(((await sync.visit(visitOf())) as any).room).not.toBe(v.room);
  });
  it("鍵の無い接続、形の違う鍵、二つある鍵は入れない", async () => {
    const { sync } = await serve({ access: { mode: "single", shape, write } });
    const k = "k".repeat(43);
    for (const cookie of ["", "__Host-wcs_single=short", `__Host-wcs_single=${k}; __Host-wcs_single=${k}`, `wcs_single=${k}`])
      expect((await join(sync, null, null, cookie ? { cookie } : {})).code).toBe(4401);
    expect((await join(sync, null, null, { cookie: `__Host-wcs_single=${k}` })).code).toBeNull();
  });
  it("Secure は origins で決まる: 間のプロキシが書いた Host では弱くならない", async () => {
    const { sync } = await serve({ access: { mode: "single", shape, write } });
    expect(((await sync.visit(visitOf(undefined, "127.0.0.1:3000"))) as any).cookie).toMatch(/^__Host-.*; Secure$/);
    const dev = await serve({ origins: ["http://localhost:3000"], access: { mode: "single", shape, write } });
    expect(((await dev.sync.visit(visitOf())) as any).cookie).toMatch(/^wcs_single=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax$/);
  });
  it("自分の確認があれば、人ごとの状態になる", async () => {
    const { sync } = await serve({ origins: [ORIGIN], access: { mode: "single", authenticate: userOf, shape, write } });
    const a: any = await sync.visit(visitOf("user=ann")),
      b: any = await sync.visit(visitOf("user=bob"));
    expect(a.cookie).toBeUndefined();
    expect(a.room).not.toBe(b.room);
    expect(a.user).toEqual({ id: "ann" });
    expect(await sync.visit(visitOf())).toEqual({ status: 401 });
    expect((await join(sync, "ann", null)).code).toBeNull();
  });
});
describe("visit", () => {
  it("ページを頼んだ人と部屋、または入れない理由", async () => {
    const { sync } = await serve();
    const at = (user: string | null, q: string) => new Request(`https://shop.example/${q}`, { headers: user ? { cookie: `user=${user}` } : {} });
    expect(await sync.visit(at("ann", "?room=home"))).toEqual({ user: { id: "ann" }, room: "home" });
    expect(await sync.visit(at("ann", ""))).toEqual({ status: 403 });
    expect(await sync.visit(at(null, "?room=home"))).toEqual({ status: 401 });
  });
});
