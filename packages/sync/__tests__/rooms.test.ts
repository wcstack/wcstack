import { afterEach, describe, expect, it, vi } from "vitest";
import { refuse, stale } from "../src/exports";
import { endAll, fails, join, memory, nap, quiet, serve, STATE, until } from "./support";

afterEach(async () => {
  await endAll();
  vi.restoreAllMocks();
});
const row = (id: number, text: string) => ({ id, text });
const add = (id: number, text: string) => ["~", ["items"], "id", [], [[null, row(id, text)]]];

describe("部屋", () => {
  it("だれもいなくなって idle 秒たつと閉じ、次に来たときに読み直す", async () => {
    const { sync, kept } = await serve({ recheck: 10, idle: 0.05 });
    const p = await join(sync, "ann");
    await p.push(["=", ["title"], "x"]);
    await nap(100);
    expect(kept.loads).toEqual(["home"]);
    p.end.close();
    await nap(20);
    await join(sync, "bob");
    expect(kept.loads).toEqual(["home"]);
    await endAll();
    const s = await serve({ recheck: 10, idle: 0.05 });
    (await join(s.sync, "ann")).end.close();
    await nap(100);
    await join(s.sync, "ann");
    expect(s.kept.loads).toEqual(["home", "home"]);
  });
  it("同時に来ても、一度だけ読む", async () => {
    const { sync, kept } = await serve();
    await Promise.all([join(sync, "ann"), join(sync, "bob"), sync.use("home", () => {})]);
    expect(kept.loads).toEqual(["home"]);
  });
  it("数の上限: だれもいない部屋のうち、変わっていないもの、長く空いているものから閉じる", async () => {
    const { sync, kept } = await serve({ most: 2 });
    (await join(sync, "ann", "a")).end.close();
    await nap(5);
    const b = await join(sync, "ann", "b");
    const c = await join(sync, "ann", "c");
    expect((await join(sync, "ann", "d")).code).toBe(4503);
    for (const p of [b, c]) {
      await p.push(["=", ["title"], "x"]);
      p.end.close();
      await nap(5);
    }
    await join(sync, "ann", "e");
    kept.loads.length = 0;
    await sync.use("c", () => {});
    expect(kept.loads).toEqual([]);
    expect(await fails(async () => sync.use("b", () => {}))).toBeNull();
    expect(kept.loads).toEqual(["b"]);
  });
  it("見ただけの部屋は 100 まで", async () => {
    const { sync, kept } = await serve();
    for (let i = 0; i <= 100; i++) await sync.use(`r${i}`, () => {});
    kept.loads.length = 0;
    await sync.use("r1", () => {});
    await sync.use("r0", () => {});
    expect(kept.loads).toEqual(["r0"]);
  });
  it("受け取りを待っている部屋は、上限でも閉じられない", async () => {
    const { sync, kept } = await serve({ most: 1 });
    const enter = () => Promise.all([sync.use("a", () => "a"), sync.use("b", () => "b").catch((e) => e.message)]);
    expect(await enter()).toEqual(["a", expect.stringMatching(/as many rooms/)]);
    expect(await enter()).toEqual(["a", expect.stringMatching(/as many rooms/)]);
    expect(kept.loads).toEqual(["a"]);
  });
  it("room: false はひとつだけで、部屋の名前は null", async () => {
    const { sync, kept } = await serve({ recheck: 5, idle: 0 }, { room: false });
    const p = await join(sync, "ann", null);
    await p.push(["=", ["title"], "x"]);
    p.end.close();
    await nap(30);
    expect(await sync.use(null, (hub) => hub.read((s: any) => s.title))).toBe("x");
    expect(kept.titles.get(null)).toBe("x");
    expect(kept.loads).toEqual([null]);
    expect(await fails(() => sync.use("home", () => {}))).toMatch(/no rooms/);
    expect(await sync.visit(new Request("http://x/", { headers: { cookie: "user=ann" } }))).toEqual({ user: { id: "ann" }, room: null });
  });
  it("サーバーのコードが書くと、ページに届き、保存される", async () => {
    const { sync, kept } = await serve();
    const p = await join(sync, "ann");
    await p.open();
    expect(await sync.use("home", (hub) => hub.write((s: any) => ((s.title = "サーバーから"), 1)))).toBe(1);
    expect(await until(() => /サーバーから/.test(JSON.stringify(p.got)))).toBe(true);
    expect(kept.titles.get("home")).toBe("サーバーから");
    expect(await fails(() => sync.use("a/b", () => {}))).toMatch(/not the name of a room/);
    expect(await fails(() => sync.use(null, () => {}))).toMatch(/not the name of a room/);
  });
});

describe("保存先", () => {
  it("ほかが書いたら changed: 開いている部屋だけが読み直す", async () => {
    const { sync, kept } = await serve();
    const p = await join(sync, "ann");
    await p.open();
    kept.titles.set("home", "外から");
    kept.lists.set("home", [row(1, "外の行")]);
    await sync.changed("title", "home");
    await sync.changed("items", "home");
    await sync.changed("title", "work");
    expect(await until(() => p.got.length === 2)).toBe(true);
    expect(JSON.stringify(p.got)).toMatch(/外から.*外の行/);
    expect(kept.loads).toEqual(["home", "home"]);
    expect(await fails(() => sync.changed("draft", "home"))).toMatch(/"draft" has no store/);
  });
  it("読んでいる途中の部屋も、読み直す", async () => {
    const { sync, kept } = await serve();
    let go!: () => void;
    const load = kept.stores.title.load;
    kept.stores.title.load = (r: string) => {
      const old = load(r);
      return new Promise((ok) => (go = () => ok(old)));
    };
    const coming = join(sync, "ann");
    await until(() => go);
    kept.titles.set("home", "新しい");
    const told = sync.changed("title", "home");
    kept.stores.title.load = load;
    go();
    const p = await coming;
    await told;
    expect((await p.open()).state.title).toBe("新しい");
  });
  it("読めなかった部屋を知らせても、誤りにならない", async () => {
    quiet();
    const { sync, kept } = await serve();
    let no!: (e: Error) => void;
    kept.stores.title.load = () => new Promise((_, n) => (no = n));
    const coming = join(sync, "ann");
    await until(() => no);
    const told = sync.changed("title", "home");
    no(new Error("no database"));
    await told;
    expect((await coming).code).toBe(4500);
  });
  it("refuse は理由だけを頼んだ人に返し、サーバーの誤りとしない。ほかの失敗は中身を言わない", async () => {
    const said = quiet(),
      { sync, kept } = await serve();
    const p = await join(sync, "ann"),
      b = await join(sync, "bob");
    await p.open();
    await b.open();
    kept.stores.title.save = () => {
      throw refuse("その名前は使えません");
    };
    expect(await p.push(["=", ["title"], "x"])).toEqual({ ok: false, reason: "その名前は使えません" });
    expect(said).toEqual([]);
    kept.stores.title.save = () => Promise.reject(new Error("secret table"));
    expect((await p.push(["=", ["title"], "x"])).reason).not.toMatch(/secret/);
    expect(said).toEqual(["secret table"]);
    expect(b.got).toEqual([]);
    expect((await b.open()).state.title).toBe("");
  });
  it("stale: 今あるものを読み、その上でやり直す", async () => {
    const { sync, kept } = await serve();
    kept.lists.set("home", [row(1, "牛乳")]);
    const p = await join(sync, "ann");
    await p.open();
    const { save } = kept.stores.items;
    kept.stores.items.save = (c: any, room: string) => {
      const now = new Map(kept.lists.get(room)!.map((r) => [r.id, r.text]));
      for (const { row: r, was } of c.put) if (now.get(r.id) !== was?.text) throw stale();
      for (const { key, was } of c.del) if (now.get(key) !== was?.text) throw stale();
      return save(c, room);
    };
    // だれも知らせなかった書き込み
    kept.lists.set("home", [row(1, "豆乳"), row(2, "パン")]);
    expect(await p.push(add(3, "卵"))).toMatchObject({ ok: true });
    expect(await p.push(["=", ["items", ["id", 1], "text"], "豆乳 2 本"])).toMatchObject({ ok: true });
    expect(kept.lists.get("home")!.map((r) => r.text)).toEqual(["豆乳 2 本", "パン", "卵"]);
    expect(await p.push(["~", ["items"], "id", [2], []])).toMatchObject({ ok: true });
    expect(kept.lists.get("home")!.map((r) => r.id)).toEqual([1, 3]);

    let first = true;
    const put = kept.stores.title.save;
    kept.stores.title.save = (v: string, room: string) => {
      if (first) {
        first = false;
        kept.titles.set(room, "ほかの人");
        throw stale();
      }
      put(v, room);
    };
    expect(await p.push(["=", ["title"], "わたし"])).toMatchObject({ ok: true });
    expect(kept.titles.get("home")).toBe("わたし");
  });
  it("保存と読み直しは、順に行う", async () => {
    const { sync, kept } = await serve();
    const p = await join(sync, "ann");
    await p.open();
    const order: string[] = [];
    const { load, save } = kept.stores.title;
    kept.stores.title.load = async (r: string) => {
      order.push("load");
      const v = load(r);
      await nap(20);
      order.push("loaded");
      return v;
    };
    kept.stores.title.save = (v: string, r: string) => (order.push("save"), save(v, r));
    const told = sync.changed("title", "home");
    await p.push(["=", ["title"], "後"]);
    await told;
    expect(order.slice(0, 3)).toEqual(["load", "loaded", "save"]);
    expect((await p.open()).state.title).toBe("後");
  });
  it("大きな表: 尋ねた行だけを、部屋の名前と一緒に尋ねる", async () => {
    const all = Array.from({ length: 100 }, (_, i) => ({ id: i, n: i })),
      rooms = new Set<any>();
    const items = {
      find({ where, limit }: any, total: boolean, room: string) {
        rooms.add(room);
        const hit = all.filter((r) => where.every(([f, , v]: any) => (r as any)[f] >= v));
        return { rows: hit.slice(0, limit), total: total ? hit.length : null };
      },
      get: (keys: any[], room: string) => (rooms.add(room), all.filter((r) => keys.includes(r.id))),
      save: ({ put }: any, room: string) => (rooms.add(room), put.forEach(({ row: r }: any) => (all[r.id] = r))),
    };
    const { sync } = await serve(
      { state: { ...STATE, $remote: { windows: { items: { query: "ask", total: "count" } } }, ask: {}, count: 0 }, stores: { items } },
      {
        shape: (t: any) => ({ items: t.table({ id: t.id(), n: t.integer() }, { where: { n: ["from"] }, order: ["n"], limit: 10 }) }),
        write: { "items.*": true },
        commands: {},
      },
    );
    const p = await join(sync, "ann");
    await p.open();
    await p.call("window", "items", { where: { n: { from: 50 } }, order: "n", limit: 3 });
    expect(await until(() => p.got.length)).toBe(true);
    expect(JSON.stringify(p.got[0].win)).toContain('"id":52');
    expect(JSON.stringify(p.got)).not.toContain('"id":53');
    expect(await p.push(["=", ["items", ["id", 51], "n"], 777])).toMatchObject({ ok: true });
    expect(all[51].n).toBe(777);
    p.got.length = 0;
    all[50] = { id: 50, n: 60 };
    await sync.changed("items", "home");
    expect(await until(() => /60/.test(JSON.stringify(p.got)))).toBe(true);
    expect([...rooms]).toEqual(["home"]);
  });
});

describe("答えない保存先（patience）", () => {
  const never = (): Promise<never> => new Promise(() => {});
  const patience = 0.05;
  it("待つのをやめて断り、ほかの変更を通す。読み直して、保存されていたかを知る", async () => {
    const said = quiet();
    for (const done of [false, true]) {
      const { sync, kept } = await serve({ patience });
      const save = kept.stores.title.save;
      let signal!: AbortSignal;
      kept.stores.title.save = (v: string, room: string, s: AbortSignal) => {
        signal = s;
        // (データベースのドライバーは、取り消されると reject する)
        if (!done) return new Promise((_, no) => s.addEventListener("abort", () => no(s.reason)));
        void save(v, room);
        return never();
      };
      const a = await join(sync, "ann"), b = await join(sync, "bob");
      await a.open();
      await b.open();
      const first = a.push(["=", ["title"], "x"]);
      await nap(5);
      kept.stores.title.save = save;
      const other = b.push(add(1, "milk")), again = b.push(["=", ["title"], "z"]);
      expect(await first).toEqual({ ok: false, reason: "not saved: no answer" });
      expect(signal.aborted).toBe(true);
      expect(await other).toEqual({ ok: true });
      expect(await again).toEqual({ ok: true });
      await nap(5);
      expect([kept.titles.get("home"), await sync.use("home", (h) => [h.read((s) => s.title), h.saving()])]).toEqual(["z", ["z", false]]);
      expect(a.got.flatMap((p) => p.ops).filter((o: any) => o[1][0] === "title").map((o: any) => o[2])).toEqual(done ? ["x", "z"] : ["z"]);
    }
    expect(said.length).toBe(2);
  });
  it("遅れて終わった保存は、そのときもう一度読む", async () => {
    quiet();
    const { sync, kept } = await serve({ patience });
    const save = kept.stores.title.save;
    let end!: () => void;
    kept.stores.title.save = (v: string, room: string) => new Promise<void>((ok) => (end = () => ok(save(v, room))));
    const a = await join(sync, "ann");
    await a.open();
    expect((await a.push(["=", ["title"], "x"])).ok).toBe(false);
    await nap(5);
    expect(a.got).toEqual([]);
    end();
    await until(() => a.got.length);
    expect(a.got[0].ops).toEqual([["=", ["title"], "x"]]);
  });
  it("行のリスト: 読み直せないうちは何も書かず、読めたら、今あるものの上でやり直す", async () => {
    quiet();
    const { sync, kept } = await serve({ patience });
    const { save, load } = kept.stores.items;
    const a = await join(sync, "ann");
    await a.open();
    await a.push(add(1, "milk"));
    kept.stores.items.save = (c: any, room: string) => (void save(c, room), never());
    kept.stores.items.load = never;
    expect((await a.push(["=", ["items", ["id", 1], "text"], "oat milk"])).ok).toBe(false);
    let saves = 0;
    kept.stores.items.save = (c: any, room: string) => (saves++, save(c, room));
    await nap(80);
    expect(await a.push(add(2, "eggs"))).toEqual({ ok: false, reason: "not saved: no answer" });
    expect(saves).toBe(0);
    expect(await a.push(["=", ["title"], "still here"])).toEqual({ ok: true });
    kept.stores.items.load = load;
    expect(await until(() => a.got.some((p) => JSON.stringify(p).includes("oat milk")), 400)).toBe(true);
    expect(await a.push(add(2, "eggs"))).toEqual({ ok: true });
    expect(kept.lists.get("home")).toEqual([row(1, "oat milk"), row(2, "eggs")]);
  });
  it("読めない部屋には入れず、読めるようになれば、次に来た人が入れる。閉じた部屋は読み直さない", async () => {
    quiet();
    const { sync, kept } = await serve({ patience, recheck: 20, idle: 0.01 });
    const load = kept.stores.title.load;
    kept.stores.title.load = never;
    expect((await join(sync, "ann")).code).toBe(4500);
    kept.stores.title.load = load;
    const a = await join(sync, "ann");
    await a.open();
    kept.stores.title.save = never;
    kept.stores.title.load = () => { kept.loads.push("again"); throw new Error("down"); };
    expect((await a.push(["=", ["title"], "x"])).ok).toBe(false);
    a.end.close();
    await nap(1200);
    expect(kept.loads).toEqual(["home", "again"]);
    kept.stores.title.load = load;
    expect((await join(sync, "ann")).code).toBeNull();
  });
  it("大きな表: 答えない find・get・save も。save の後は、各ページの行を読み直す", async () => {
    quiet();
    const rows = new Map([[1, row(1, "milk")]]);
    let hang = "";
    const answer = (name: string, v: () => unknown): any => (hang === name ? never() : v());
    const { sync } = await serve({
      patience, unsaved: ["title"],
      state: { ...STATE, $remote: { paths: ["title"], windows: { items: { query: "ask" } } }, ask: null },
      stores: { items: {
        find: () => answer("find", () => ({ rows: [...rows.values()], total: null })),
        get: (keys: any[]) => answer("get", () => keys.flatMap((k) => rows.get(k) ?? [])),
        save: ({ put }: any) => { for (const p of put) rows.set(p.row.id, p.row); return answer("save", () => undefined); },
      } },
    }, { commands: {}, shape: (t: any) => ({ title: t.text(20), items: t.table({ id: t.id(), text: t.text(20) }) }) });
    const a = await join(sync, "ann");
    await a.open();
    hang = "find";
    expect(await fails(() => a.call("window", "items", null))).toMatch(/failed/);
    hang = "";
    await a.call("window", "items", null);
    const set = (text: string) => a.push(["=", ["items", ["id", 1], "text"], text]);
    hang = "get";
    expect((await set("x")).ok).toBe(false);
    hang = "save";
    expect(await set("oat milk")).toEqual({ ok: false, reason: "not saved: no answer" });
    hang = "";
    expect(await until(() => a.got.some((p) => JSON.stringify(p.win ?? "").includes("oat milk")))).toBe(true);
    expect(await set("rice milk")).toEqual({ ok: true });
  });
});

describe("この上に作るもの（open）", () => {
  /** 5 と言うだけの Core。 */
  class Five extends EventTarget {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "five" }] };
    value = "five";
  }
  const stores = (kept: any): any => ({ items: kept.stores.items });
  it("部屋ごとに一度、保存先を読んだ後に呼ばれ、部屋が閉じるときに片づける", async () => {
    const said: string[] = [];
    const open = async (hub: any, room: string | null) => {
      said.push(`${room} ${hub.read((s: any) => s.items.length)}`);
      const off = hub.bind(new Five(), { value: "title" });
      return () => (off(), void said.push(`closed ${room}`));
    };
    const kept = memory();
    kept.lists.set("home", [row(1, "a")]);
    const { sync } = await serve({ stores: stores(kept), open, kept: ["title"], recheck: 10, idle: 0.05 });
    expect(said).toEqual([]);
    const p = await join(sync, "ann"),
      q = await join(sync, "bob");
    expect((await p.open()).state.title).toBe("five");
    await q.open();
    expect(said).toEqual(["home 1"]);
    p.end.close();
    q.end.close();
    expect(await until(() => said.length === 2)).toBe(true);
    expect(said[1]).toBe("closed home");
    await sync.use("work", () => 1);
    await sync.end();
    expect(said.slice(2)).toEqual(["work 0", "closed work"]);
  });
  it("部屋の無いアプリでは null。片づけるものが無くてもよい", async () => {
    const open = vi.fn(() => {});
    const { sync } = await serve({ open }, { room: false });
    expect(open.mock.calls.map((c: any[]) => c[1])).toEqual([null]);
    await sync.end();
  });
  it("open が失敗した部屋には入れない。作っている間に止まった部屋は片づける", async () => {
    const said = quiet();
    let how: () => any = () => Promise.reject(new Error("no disk"));
    const closed = vi.fn();
    const { sync } = await serve({ open: () => how() });
    expect((await join(sync, "ann")).code).toBe(4500);
    expect(said.join()).toMatch(/no disk/);
    let go!: () => void;
    how = () => new Promise((ok) => (go = () => ok(closed)));
    const late = join(sync, "ann");
    expect(await until(() => go)).toBe(true);
    const over = sync.end(0);
    go();
    await over;
    expect((await late).code).toBe(4503);
    expect(closed).toHaveBeenCalledTimes(1);
  });
  it("だれも持たないと言う前に、kept を数える", async () => {
    const kept = memory();
    expect(await fails(() => serve({ stores: stores(kept), open: () => {} }))).toMatch(/"title" is shared and nothing keeps it/);
    expect(await fails(() => serve({ stores: kept.stores, open: () => {}, kept: ["title"] }))).toMatch(/another store keeps it/);
  });
});
