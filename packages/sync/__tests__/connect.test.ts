import { afterEach, describe, expect, it, vi } from "vitest";
import { Socket } from "../src/exports";
import { endAll, fails, join, memory, nap, Page, quiet, request, serve, until, userOf } from "./support";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("つなぐ", () => {
  it("同じ部屋のページが、値を見て、変えて、受け取る。ほかの部屋には何も行かない", async () => {
    const { sync, kept } = await serve();
    kept.titles.set("home", "買い物");
    const a = await join(sync, "ann"),
      b = await join(sync, "bob"),
      w = await join(sync, "bob", "work");
    expect((await a.open()).state).toEqual({ title: "買い物", items: [] });
    await b.open();
    await w.open();
    expect(await a.push(["=", ["title"], "家"], ["~", ["items"], "id", [], [[null, { id: 1, text: "牛乳" }]]])).toMatchObject({ ok: true });
    expect(await until(() => b.got.length)).toBe(true);
    expect(JSON.stringify(b.got)).toMatch(/家.*牛乳/);
    expect(w.got).toEqual([]);
    expect(kept.titles).toEqual(new Map([["home", "家"]]));
    expect(kept.lists.get("home")).toEqual([{ id: 1, text: "牛乳" }]);
  });
  it("よそのサイトのページは、サーバーが聞き忘れても入れない", async () => {
    const authenticate = vi.fn(userOf),
      { sync } = await serve({}, { authenticate });
    authenticate.mockClear();
    for (const origin of ["https://evil.example", "http://shop.example", "null"]) {
      expect(sync.allowed(request("ann", "home", { origin }))).toBe(false);
      expect((await join(sync, "ann", "home", { origin })).code).toBe(4403);
    }
    const bare = request("ann");
    bare.headers.delete("origin");
    expect(sync.allowed(bare)).toBe(false);
    expect(sync.allowed(request("ann"))).toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
  });
  it("だれでもない人は 4401、入れない部屋は 4403", async () => {
    const { sync, kept } = await serve();
    expect((await join(sync, null)).code).toBe(4401);
    for (const room of [null, "", "a/b", "../x", "a.b", "x".repeat(65)]) expect((await join(sync, "ann", room)).code).toBe(4403);
    expect(kept.loads).toEqual([]);
  });
  it("期限の過ぎた人は、だれでもない人", async () => {
    const { sync } = await serve({}, { authenticate: (r: Request) => userOf(r) && { ...userOf(r), expires: Date.now() - 1 } });
    expect((await join(sync, "ann")).code).toBe(4401);
  });
  it("期限までは使え、過ぎたら次の見直しで閉じる", async () => {
    const expires = Date.now() + 60_000;
    const { sync } = await serve({}, { authenticate: (r: Request) => userOf(r) && { ...userOf(r), expires } });
    const p = await join(sync, "ann");
    await p.open();
    await sync.recheck();
    expect(p.code).toBeNull();
    const now = vi.spyOn(Date, "now").mockReturnValue(expires);
    try {
      await sync.recheck();
    } finally {
      now.mockRestore();
    }
    expect(p.code).toBe(4401);
  });
  it("部屋の名前は数でもよく、部屋での役割を規則に渡せる", async () => {
    const room = async (user: any, p: URLSearchParams) => ({ name: 7, user: { ...user, role: p.get("room") } });
    const { sync, kept } = await serve({}, { room, write: { title: ({ user }: any) => user.role === "owner" || "持ち主だけ" } });
    const owner = await join(sync, "ann", "owner"),
      guest = await join(sync, "bob", "guest");
    await owner.open();
    await guest.open();
    expect(await guest.push(["=", ["title"], "x"])).toEqual({ ok: false, reason: "持ち主だけ" });
    expect(await owner.push(["=", ["title"], "y"])).toMatchObject({ ok: true });
    expect(kept.titles.get("7")).toBe("y");
  });
  it("部屋で別の人になることはできない", async () => {
    const said = quiet(),
      { sync } = await serve({}, { room: () => ({ name: "home", user: { id: "admin" } }) });
    expect((await join(sync, "ann")).code).toBe(4500);
    expect(said.join()).toMatch(/same user\.id/);
  });
  it("確認や保存先が落ちていたら 4500 で、また来られる", async () => {
    const said = quiet();
    let down = true;
    const { sync, kept } = await serve({}, { authenticate: (r: Request) => userOf(r) });
    const load = kept.stores.title.load;
    kept.stores.title.load = (room: string) => (down ? Promise.reject(new Error("no database")) : load(room));
    expect((await join(sync, "ann")).code).toBe(4500);
    expect(said).toEqual(["no database"]);
    down = false;
    expect((await join(sync, "ann")).code).toBeNull();
  });
  it("部屋を読んでいる間に話したことは待ち、行ってしまったページは残らない", async () => {
    let go!: () => void;
    const { sync, kept } = await serve();
    kept.stores.title.load = () => new Promise((ok) => (go = () => ok("読めた")));
    const a = new Page(),
      b = new Page(),
      in1 = sync.connect(request("ann"), a.server),
      in2 = sync.connect(request("bob"), b.server);
    const opened = a.open();
    await nap(5);
    b.end.close();
    go();
    await Promise.all([in1, in2]);
    expect((await opened).state.title).toBe("読めた");
    expect(await sync.use("home", (hub) => hub.sessions.size)).toBe(1);
  });
  it("リスナーの無いサーバー（Bun）は Socket を使う", async () => {
    const { sync } = await serve();
    const p = new Page();
    const s = new Socket({ send: (t) => p.server.send(t), close: (c) => p.server.close(c) });
    p.server.addEventListener("message", (e: any) => s.received(e.data));
    p.server.addEventListener("close", () => s.closed());
    await sync.connect(request("ann"), s);
    expect((await p.open()).state.title).toBe("");
  });
  it("大きな値を送ることは、警告ではない。ほかの警告と誤りは出す", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const shape = (t: any) => ({ title: t.text(2 << 20), items: t.list({ id: t.id(), text: t.text(20) }, 50) });
    const { sync, kept } = await serve({}, { shape });
    kept.titles.set("home", "x".repeat((1 << 20) + 10));
    const p = await join(sync, "ann");
    const opened = p.open().catch(() => {});
    expect(await until(() => p.server.bufferedAmount === 0 && kept.loads.length)).toBe(true);
    await nap(20);
    expect(warn.mock.calls.filter(([m]) => /WebSocketServer|default frame/.test(String(m)))).toEqual([]);
    p.end.send("{");
    expect(await until(() => warn.mock.calls.length > 0)).toBe(true);
    p.end.close();
    await opened;
  });
});

describe("つないだ後も、見直す", () => {
  it("サインアウト・部屋から外れる・別の人になる・役割が変わる", async () => {
    let now: any = { user: { id: "ann", role: "guest" } },
      where: any = "home";
    const { sync } = await serve({}, { authenticate: () => now, room: () => where, profile: (u: any) => u, write: { title: ({ user }: any) => user.role === "owner" } });
    let p = await join(sync, "ann");
    await p.open();
    expect((await p.push(["=", ["title"], "x"])).ok).toBe(false);
    now = { user: { id: "ann", role: "owner" } };
    await sync.recheck();
    expect(await until(() => p.got.length)).toBe(true);
    expect(p.got[0].user.role).toBe("owner");
    expect((await p.push(["=", ["title"], "x"])).ok).toBe(true);
    where = "work";
    await sync.recheck();
    expect(p.code).toBe(4403);

    p = await join(sync, "ann");
    where = null;
    await sync.recheck();
    expect(p.code).toBe(4403);

    where = "home";
    p = await join(sync, "ann");
    now = { user: { id: "bob" } };
    await sync.recheck();
    expect(p.code).toBe(4401);

    p = await join(sync, "ann");
    now = null;
    await sync.recheck();
    expect(p.code).toBe(4401);
  });
  it("部屋を読んでいる間にサインアウトした人には、何も見せない", async () => {
    let now: any = { user: { id: "ann" } },
      go: (() => void) | null = null;
    const { sync, kept } = await serve({}, { authenticate: () => now });
    kept.stores.title.load = () => new Promise((ok) => (go = () => ok("秘密")));
    const p = new Page(),
      sent = vi.spyOn(p.server, "send"),
      coming = sync.connect(request("ann"), p.server);
    void p.open().catch(() => {});
    await until(() => go);
    now = null;
    await sync.recheck();
    go!();
    go = null;
    await coming;
    expect(p.code).toBe(4401);
    expect(sent).not.toHaveBeenCalled();

    now = { user: { id: "ann" } };
    const q = new Page(),
      again = sync.connect(request("ann", "work"), q.server);
    await until(() => go);
    await sync.recheck();
    go!();
    await again;
    expect((await q.open()).state.title).toBe("秘密");
  });
  it("遅れて来た古い答えは使わない", async () => {
    quiet();
    const asks: { ok(v: any): void; no(e: Error): void }[] = [];
    let slow = false;
    const authenticate = () => (slow ? new Promise((ok, no) => asks.push({ ok, no })) : { user: { id: "ann", role: "owner" } });
    const { sync } = await serve({}, { authenticate, profile: (u: any) => u });
    const p = await join(sync, "ann");
    await p.open();
    slow = true;
    const looks = [sync.recheck(), sync.recheck(), sync.recheck()];
    asks[2].ok({ user: { id: "ann", role: "member" } });
    await looks[2];
    asks[0].ok({ user: { id: "ann", role: "owner" } });
    asks[1].no(new Error("no database"));
    await Promise.all(looks);
    expect(p.code).toBeNull();
    expect(await sync.use("home", (hub) => [...hub.sessions].map((s: any) => s.user.role))).toEqual(["member"]);
  });
  it("ときどき自分で見直す", async () => {
    let now: any = { user: { id: "ann" } };
    const { sync } = await serve({ recheck: 10 }, { authenticate: () => now });
    const p = await join(sync, "ann");
    await nap(30);
    expect(p.code).toBeNull();
    now = null;
    expect(await until(() => p.code === 4401)).toBe(true);
  });
  it("自分で見直すときは、全員を同じ瞬間には尋ねない。どの接続も、間隔ごとに 1 回ずつ見る", async () => {
    const asked: [string, number][] = [];
    let at = -1;
    vi.useFakeTimers();
    const { sync } = await serve({ recheck: 1000 }, { authenticate: (req: Request) => (at >= 0 && asked.push([userOf(req)!.user.id, at]), userOf(req)) });
    for (let i = 0; i < 12; i++) {
      const p = join(sync, `u${i}`);
      await vi.advanceTimersByTimeAsync(0);
      await p;
    }
    for (at = 0; at < 10; at++) await vi.advanceTimersByTimeAsync(100);
    expect(asked.map(([id]) => id).sort()).toEqual(Array.from({ length: 12 }, (_, i) => `u${i}`).sort());
    for (let i = 0; i < 10; i++) expect(asked.filter(([, t]) => t === i).length).toBeLessThanOrEqual(2);
    vi.useRealTimers();
  });
  it("間隔より長くかかって入った人は、入ったときにもう一度見る", async () => {
    let asks = 0;
    const m = memory();
    m.stores.title.load = async () => (await nap(120), "");
    const { sync } = await serve({ recheck: 100, stores: m.stores }, { authenticate: (req: Request) => (asks++, userOf(req)) });
    asks = 0;
    const p = await join(sync, "ann");
    await p.open();
    expect(asks).toBeGreaterThanOrEqual(2);
  });
  it("確認できないとき、答えが来ないときは、切ってまた来てもらう", async () => {
    const said = quiet();
    let how: () => any = () => ({ user: { id: "ann" } });
    const { sync } = await serve({}, { authenticate: () => how() });
    let p = await join(sync, "ann");
    how = () => Promise.reject(new Error("no database"));
    await sync.recheck();
    expect(p.code).toBe(4500);
    how = () => ({ user: { id: "ann" } });
    p = await join(sync, "ann");
    how = () => new Promise(() => {});
    vi.useFakeTimers();
    const over = sync.recheck();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(p.code).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await over;
    expect(p.code).toBe(4500);
    expect(said.join()).toMatch(/no database.*no answer/);
  });
});

describe("止める", () => {
  it("新しく入れず、保存を待ち、ページには後で来てもらう", async () => {
    const { sync, kept } = await serve();
    let saved!: () => void;
    kept.stores.title.save = (v: string, room: string) => new Promise<void>((ok) => (saved = () => (kept.titles.set(room, v), ok())));
    const p = await join(sync, "ann");
    await p.open();
    void p.push(["=", ["title"], "最後"]).catch(() => {});
    expect(await until(() => saved)).toBe(true);
    let over = false;
    const end = sync.end().then(() => (over = true));
    expect(p.code).toBe(4503);
    expect((await join(sync, "bob")).code).toBe(4503);
    expect(await fails(() => sync.use("work", () => 1))).toMatch(/the server stops/);
    let again = false;
    void sync.end().then(() => (again = true));
    await nap(50);
    expect([over, again]).toEqual([false, false]);
    saved();
    await end;
    expect(kept.titles.get("home")).toBe("最後");
  });
  it("待つのは決めた時間まで。大勢のときは少しずつ", async () => {
    const { sync, kept } = await serve();
    kept.stores.title.save = () => new Promise(() => {});
    const all = [];
    for (let i = 0; i < 150; i++) all.push(await join(sync, `u${i}`));
    void all[0].push(["=", ["title"], "x"]).catch(() => {});
    await nap(10);
    const end = sync.end(60);
    expect(all.filter((p) => p.code === 4503).length).toBe(2);
    await end;
    expect(all.every((p) => p.code === 4503)).toBe(true);
  });
  it("待ちきれずに終わっても、保存していないものを保存したとは言わない", async () => {
    const { sync, kept } = await serve();
    const { save } = kept.stores.title;
    let go!: () => void;
    kept.stores.title.save = (v: string, room: string) => new Promise<void>((ok) => (go = () => (save(v, room), ok())));
    const write = (v: string) => sync.use("home", (hub) => hub.write((s: any) => void (s.title = v)));
    const a = write("A");
    await until(() => go);
    kept.stores.title.save = save;
    const b = write("B");
    await sync.end(20);
    go();
    await Promise.all([a, b]);
    expect(kept.titles.get("home")).toBe("B");
  });
  it("入っている途中で止まる", async () => {
    let go!: () => void;
    const { sync, kept } = await serve();
    kept.stores.title.load = () => new Promise((ok) => (go = () => ok("")));
    const p = new Page(),
      coming = sync.connect(request("ann"), p.server);
    await until(() => go);
    await sync.end(0);
    go();
    await coming;
    expect(p.code).toBe(4503);
  });
});
