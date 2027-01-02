/**
 * client.test.ts — `$remote` のページの側（features/remote）: 切れる・遅れる・断られる接続の上で、ページとサーバーが同じになる。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStateHub } from "../../src/hub";
import { DECLARATION, installRemote } from "../../src/features/remote";
import { StateSession } from "../../src/hub/server";
import { connectWire, disk, fails, ids, J, nap, page as make, quiet, Rows, until, Value, wire } from "./support";

const definition = (): any => ({
  $remote: { url: "/x", paths: ["items", "!items.*.mine", "note"], status: "sync" }, $listKeys: { items: "id" }, items: [], note: "", sync: null,
  say(x: string) { return (this as any).$remoteCall("say", x); },
});
const access: any = {
  shape: (t: any) => ({ items: t.list({ id: t.text(20), text: t.text(40) }, 99), note: t.text(2_000_000) }), write: ["items", "note"],
  commands: { say: { allow: ({ user }: any) => user.id !== "mute" || "you may not speak", args: (t: any) => [t.text(20)], returns: (t: any) => t.text(20), run: (s: any, { args }: any) => { s.note = args[0]; return `${args[0]}!`; } } },
};
const serve = (d: Map<any, any>, no?: (put: any[]) => unknown, def = definition()): any => {
  const h: any = createStateHub(def, { access }), c = new Rows(d, no);
  h.bind(c, { rows: "items" });
  return Object.assign(h, { c });
};
const stops: (() => void)[] = [];
const page = (def: any = definition(), connected = true): ReturnType<typeof make> => {
  const p = make(def, connected);
  stops.push(p.stop);
  return p;
};
const live = (...all: any[]): Promise<boolean> => until(() => all.every((p) => p.s.sync.state === "live" && p.s.sync.pending === 0));
let said: string[];
beforeEach(() => {
  said = quiet();
  Object.assign(wire, { links: [], lag: () => 0, user: { id: "u" } });
});
afterEach(() => {
  for (const f of stops.splice(0)) f();
});

describe("つながっている間", () => {
  it("1 つのページが書いたものが、ほかのページとサーバーに届く", async () => {
    wire.hub = serve(disk("a", "b", "c"));
    const p = page(), q = page();
    expect(await live(p, q)).toBe(true);
    expect(ids(p.s.items)).toBe("abc");
    p.s["items.1.text"] = "new";
    p.s.items = p.s.items.toSpliced(0, 1).concat({ id: "d", text: "d" });
    p.s.note = "n";
    expect(await until(() => q.s.note === "n")).toBe(true);
    expect([ids(q.s.items), q.s["items.0.text"], ids(wire.hub.read((s: any) => s.items))]).toEqual(["bcd", "new", "bcd"]);
    expect(p.s.sync).toMatchObject({ state: "live", pending: 0, error: null, user: { id: "u" }, loading: false });
  });

  it("行の、共有しない項目は、ページごとのもののまま", async () => {
    wire.hub = serve(disk("a", "b"));
    const p = page(), q = page();
    await live(p, q);
    p.s["items.0.mine"] = "p's";
    p.s["items.0.text"] = "x";
    q.s["items.0.mine"] = "q's";
    q.s["items.1.text"] = "y";
    expect(await until(() => q.s["items.0.text"] === "x" && p.s["items.1.text"] === "y")).toBe(true);
    expect([p.s["items.0.mine"], q.s["items.0.mine"]]).toEqual(["p's", "q's"]);
    expect(J(wire.hub.current().items)).not.toContain("mine");
  });

  it("入れ子の値のリストは、位置ではなく、鍵の無い外側のリストごと送る: 他人が前の行を消していても、別の行を書き換えない", async () => {
    const def = (): any => ({
      $remote: { paths: ["grid", "rows"], status: "sync" }, $listKeys: { rows: "id" }, sync: null,
      grid: [[1, 1], [2, 2], [3, 3]], rows: [{ id: "a", grid: [[1], [2], [3]] }, { id: "b", grid: [[4]] }],
    });
    const h: any = (wire.hub = createStateHub(def(), { access: { shape: (t) => ({ grid: t.list(t.list(t.integer())), rows: t.list({ id: t.id(), grid: t.list(t.list(t.integer())) }) }), write: ["grid", "rows"] } }));
    const a = page(def()), b = page(def());
    await live(a, b);
    wire.lag = () => 5;
    a.s.grid = [[2, 2], [3, 3]];
    a.s["rows.0.grid"] = [[2], [3]];
    a.drain();
    b.s["grid.1.1"] = 9;
    b.s["rows.0.grid.1.0"] = 9;
    b.drain();
    await until(() => h.rev === 4);
    await live(a, b);
    for (const s of [h.current(), a.s, b.s] as any[]) {
      expect(s.grid).toEqual([[1, 1], [2, 9], [3, 3]]);
      expect(s.rows).toEqual([{ id: "a", grid: [[1], [9], [3]] }, { id: "b", grid: [[4]] }]);
    }
  });
  it("断られた変更は戻り、理由が status に出る。ほかの変更は残る", async () => {
    wire.hub = serve(disk("a", "b", "c"), (put) => put.some((x) => x.row.text === "bad"));
    const p = page();
    await live(p);
    wire.lag = () => 5;
    p.s["items.0.text"] = "bad";
    p.drain();
    p.s["items.1.text"] = "good";
    p.drain();
    expect(p.s.sync.pending).toBe(2);
    expect(await until(() => p.s.sync.error === "not saved: constraint")).toBe(true);
    expect([p.s["items.0.text"], p.s["items.1.text"]]).toEqual(["a", "good"]);
    await live(p);
    expect(wire.hub.c.disk.get("b").text).toBe("good");
  });

  it("自分の変更の答えを待つ間に届いた他人の変更は、自分の変更を消さない", async () => {
    wire.hub = serve(disk("a", "b"));
    const p = page(), q = page();
    await live(p, q);
    wire.lag = () => 8;
    q.s["items.0.text"] = "q's";
    q.drain();
    await nap(12);
    p.s["items.1.text"] = "p's";
    p.drain();
    await until(() => p.s["items.0.text"] === "q's");
    expect(p.s["items.1.text"]).toBe("p's");
    expect(await until(() => q.s["items.1.text"] === "p's")).toBe(true);
  });

  it("$remoteCall はサーバーで走り、値を返す。呼ぶ前に書いたものは先に届いている", async () => {
    wire.hub = serve(disk());
    const p = page();
    await live(p);
    p.s.items = [{ id: "z", text: "before" }];
    expect(await p.s.say("hi")).toBe("hi!");
    expect(ids(wire.hub.read((s: any) => s.items))).toBe("z");
    expect(await until(() => p.s.note === "hi")).toBe(true);
    expect(await fails(() => p.s.$remoteCall("say", 1))).toMatch(/args\.0: not a text/);
    expect(await fails(() => p.s.$remoteCall("say", "x".repeat(1_100_000)))).toBe("too large for one call");
    expect(p.s.$notKnown).toBeUndefined();
  });

  it("同じ値への続けての変更は、前の答えを待つ間まとまり、最後の値が届く。別の場所への変更は待たない", async () => {
    wire.hub = serve(disk("a", "b"));
    let saves: string[] = [];
    const c = new Value("");
    wire.hub.bind(c, { value: "note" });
    c.save = async (v: any) => { await nap(20); saves.push(v); c.value = v; };
    const p = page(), q = page();
    await live(p, q);
    for (let i = 1; i <= 30; i++) { p.s.note = "x".repeat(i); p.drain(); }
    expect(p.s.sync.pending).toBe(2);
    expect(await until(() => q.s.note === "x".repeat(30))).toBe(true);
    await live(p);
    expect(saves).toEqual(["x", "x".repeat(30)]);
    // the order they were made in stays, and what is written elsewhere is sent at once
    saves = [];
    for (const v of ["1", "2", "3"]) { p.s.note = v; p.drain(); }
    p.s["items.0.text"] = "after";
    p.drain();
    expect(p.s.sync.pending).toBe(3);
    expect(await until(() => q.s["items.0.text"] === "after")).toBe(true);
    expect([saves, q.s.note]).toEqual([["1", "3"], "3"]);
  });

  it("まとめて待っている変更も、前の変更が断られたとき、$remoteCall の前、ページを離れるときに送られる", async () => {
    wire.hub = serve(disk("a"), (put) => put.some((x) => x.row.text === "bad"));
    const p = page();
    await live(p);
    wire.lag = () => 5;
    const type = (...all: string[]): void => { for (const v of all) { p.s["items.0.text"] = v; p.drain(); } };
    type("bad", "better", "best");
    expect(await until(() => p.s.sync.error === "not saved: constraint")).toBe(true);
    expect(p.s["items.0.text"]).toBe("best");
    expect(await until(() => wire.hub.c.disk.get("a").text === "best")).toBe(true);
    await live(p);
    expect(p.s.sync.error).toBeNull();
    type("1", "2");
    expect(await p.s.$remoteCall("say", "x")).toBe("x!");
    expect(wire.hub.c.disk.get("a").text).toBe("2");
    await live(p);
    type("3", "4");
    dispatchEvent(new Event("pagehide"));
    type("5");
    await live(p);
    expect(wire.hub.c.disk.get("a").text).toBe("5");
  });

  it("断られた理由は、同じ場所への変更が通るか、ページが消すまで残る", async () => {
    wire.hub = serve(disk("a", "b"), (put) => put.some((x) => x.row.text === "bad"));
    const p = page(), why = "not saved: constraint";
    await live(p);
    const write = async (path: string, v: unknown): Promise<unknown> => { p.s[path] = v; p.drain(); await live(p); return p.s.sync.error; };
    expect(await write("items.0.text", "bad")).toBe(why);
    expect(await write("note", "n")).toBe(why);
    expect(await write("items.1.text", "good")).toBe(why);
    expect(await write("items.0.text", "good")).toBeNull();
    expect(await write("items.0.text", "bad")).toBe(why);
    p.s["sync.error"] = null;
    p.drain();
    expect(await write("note", "m")).toBeNull();
  });

  it("断られた理由は、一覧にほかの行を足しても、断られたものの一部だけが通っても残る", async () => {
    wire.hub = serve(disk("a", "b"), (put) => put.some((x) => x.row.text === "bad"));
    const p = page(), why = "not saved: constraint";
    await live(p);
    const change = async (f: (s: any) => void): Promise<unknown> => { f(p.s); p.drain(); await live(p); return p.s.sync.error; };
    expect(await change((s) => { s["items.0.text"] = "bad"; })).toBe(why);
    expect(await change((s) => { s.items = [...s.items, { id: "c", text: "c" }]; })).toBe(why);
    expect(await change((s) => { s.items = s.items.filter((r: any) => r.id !== "b"); })).toBe(why);
    expect(await change((s) => { s.items = s.items.filter((r: any) => r.id !== "a"); })).toBeNull();
    expect(await change((s) => { s["items.0.text"] = "bad"; s.note = "x"; })).toBe(why);
    expect(await change((s) => { s.note = "y"; })).toBe(why);
    expect(await change((s) => { s["items.0.text"] = "good"; })).toBeNull();
    expect(await change((s) => { s.items = [...s.items, { id: "d", text: "bad" }]; })).toBe(why);
    expect(await change((s) => { s.items = [...s.items, { id: "e", text: "e" }]; })).toBeNull();
  });

  it("平文の HTTP のページ（crypto.randomUUID が無い）でも動く", async () => {
    wire.hub = serve(disk("a"));
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint32Array) => a.fill(4294967295) });
    const p = page();
    vi.unstubAllGlobals();
    await live(p);
    p.s.note = "n";
    p.drain();
    expect(await until(() => wire.hub.read((s: any) => s.note) === "n")).toBe(true);
  });

  it("1 つの便に入らない大きさの変更は送らずに断る。大きくても入るものは送る", async () => {
    wire.hub = serve(disk());
    const p = page();
    await live(p);
    p.s.note = "x".repeat(1_100_000);
    p.drain();
    expect(await until(() => p.s.sync.error === "too large for one change")).toBe(true);
    expect(p.s.note).toBe("");
    p.s.note = "y".repeat(500_000);
    expect(await until(() => wire.hub.read((s: any) => s.note.length) === 500_000)).toBe(true);
  });

  it("役割が変わると、ページの status に出る", async () => {
    wire.hub = createStateHub(definition(), { access: { ...access, profile: (u: any) => ({ id: u.id, role: u.role ?? null }) } });
    const p = page();
    await live(p);
    for (const s of wire.hub.sessions) s.renew({ id: "u", role: "reader" });
    expect(await until(() => p.s.sync.user.role === "reader")).toBe(true);
    expect(p.s.sync.state).toBe("live");
  });

  it("status を宣言しなくても動き、途中で読む行のリスト（1 項目だけの共有）も合う", async () => {
    const def = (): any => ({ $remote: { paths: ["rows.*.done", "user.name"] }, $listKeys: { rows: "id" }, rows: [{ id: 1, label: "a", done: false }, { id: 2, label: "b", done: false }], user: null });
    wire.hub = createStateHub(def(), { access: { shape: (t) => ({ rows: t.list({ id: t.integer(), done: t.maybe(t.flag()) }), "user.name": t.maybe(t.text()) }), write: ["rows.*.done", "user.name"] } });
    const p = page(def()), q = page(def());
    await nap(30);
    p.s["rows.1.done"] = true;
    p.s.user = { name: "n", draft: "mine" };
    expect(await until(() => q.s["rows.1.done"] === true && q.s["user.name"] === "n")).toBe(true);
    expect(q.s.user).toEqual({ name: "n" });
    // the page loads the list again: the shared field comes back into it, and is not sent as this page's
    q.s.rows = [{ id: 2, label: "again", done: false }, { id: 1, label: "a", done: false }];
    q.drain();
    await nap(20);
    expect(q.s.rows).toEqual([{ id: 2, label: "again", done: true }, { id: 1, label: "a", done: false }]);
    expect(p.s["rows.1.done"]).toBe(true);
    // rows the server's code adds or takes away are the server's own business: the page keeps the list it loaded
    await wire.hub.write((s: any) => { s.rows = [{ id: 1, label: "s", done: true }, { id: 3, label: "s", done: true }]; });
    expect(await until(() => p.s["rows.0.done"] === true)).toBe(true);
    expect(p.s.rows).toHaveLength(2);
  });
});

describe("一部の項目だけの共有", () => {
  const def = (): any => ({ $remote: { paths: ["rows.*.by.name", "rows.*.done"], status: "sync" }, $listKeys: { rows: "id" }, rows: [{ id: 1 }, { id: 2 }], sync: null });
  const serve = (write: any): void => { wire.hub = createStateHub(def(), { access: { shape: (t) => ({ rows: t.list({ id: t.integer(), done: t.maybe(t.flag()), by: t.maybe({ name: t.maybe(t.text(9)) }) }) }), write } }); };
  it("まだ無いオブジェクトの中の項目も、サーバーとほかのページに届く", async () => {
    serve(["rows.*.by.name"]);
    const p = page(def()), q = page(def());
    await live(p, q);
    p.s["rows.0.by"] = { name: "ann", own: 1 };
    expect(await until(() => q.s.rows[0].by?.name === "ann")).toBe(true);
    p.s["rows.0.by.name"] = "bob";
    expect(await until(() => q.s["rows.0.by.name"] === "bob" && wire.hub.read((s: any) => s["rows.0.by.name"]) === "bob")).toBe(true);
    expect(q.s.rows).toEqual([{ id: 1, by: { name: "bob" } }, { id: 2 }]);
    expect(p.s.rows[0].by).toEqual({ name: "bob", own: 1 });
  });
  it("値の無かった項目への変更が断られると、値の無いところへ戻る", async () => {
    serve([]);
    const p = page(def());
    await live(p);
    p.s["rows.1.done"] = true;
    p.drain();
    expect(await until(() => p.s.sync.error !== null)).toBe(true);
    expect(p.s["rows.1.done"]).toBeUndefined();
  });
});

describe("切れたとき", () => {
  it("切れている間の変更は、つながり直すと届く", async () => {
    wire.hub = serve(disk("a"));
    const p = page();
    await live(p);
    wire.links[0].cut();
    await until(() => p.s.sync.state === "offline");
    p.s["items.0.text"] = "offline";
    p.drain();
    expect(p.s.sync).toMatchObject({ state: "offline", pending: 1 });
    expect(await fails(() => p.s.say("x"))).toBe("offline");
    expect(await live(p)).toBe(true);
    expect(wire.hub.c.disk.get("a").text).toBe("offline");
  });

  it("保存されて答えだけ失われ、サーバーも立ち上げ直された: その後に他人が書いたものを消さず、行は二重にならない", async () => {
    const d = disk("a", "b", "c");
    wire.hub = serve(d);
    const p = page(), q = page();
    await live(p, q);
    wire.lag = () => 15;
    p.s["items.0.text"] = "p's";
    p.s.items = p.s.items.concat({ id: "d", text: "new" });
    p.drain();
    await until(() => d.has("d"));
    wire.links[0].cut();
    wire.lag = () => 1;
    await nap(40);
    q.s["items.0.text"] = "q's, newer";
    q.drain();
    await until(() => d.get("a").text.startsWith("q"));
    wire.hub = serve(d);
    for (const l of wire.links) l.cut();
    expect(await live(p)).toBe(true);
    await nap(30);
    expect([d.get("a").text, ids([...d.values()]), p.s.items[0].text, ids(p.s.items)]).toEqual(["q's, newer", "abcd", "q's, newer", "abcd"]);
    expect(p.s.sync.error).toMatch(/changed by somebody else/);
    // the same, but it never got there
    wire.links = wire.links.filter((l) => !l.over);
    wire.lag = () => 15;
    p.s["items.1.text"] = "never arrived";
    p.s.items = p.s.items.concat({ id: "e", text: "nor this" });
    p.drain();
    wire.hub = serve(d);
    for (const l of wire.links) l.cut();
    wire.lag = () => 1;
    expect(await until(() => d.get("b").text === "never arrived" && d.has("e"))).toBe(true);
  });

  it("同じサーバーで答えだけ失われた変更は、二度行われない", async () => {
    wire.hub = serve(disk("a"));
    const p = page();
    await live(p);
    wire.lag = () => 10;
    p.s.note = "once";
    p.drain();
    await until(() => wire.hub.read((s: any) => s.note) === "once");
    wire.links[0].cut();
    wire.lag = () => 0;
    const rev = wire.hub.rev;
    expect(await live(p)).toBe(true);
    expect([p.s.note, wire.hub.rev]).toEqual(["once", rev]);
  });

  it("切れている間に断られた変更は戻り、理由が出る", async () => {
    wire.hub = serve(disk("a", "b"), (put) => put.some((x) => x.row.text === "bad"));
    wire.hub.c.slow = 30;
    const p = page();
    await live(p);
    p.s["items.0.text"] = "bad";
    p.drain();
    await nap(12);
    wire.links[0].cut();
    expect(await until(() => p.s.sync.state === "live" && p.s.sync.error === "not saved: constraint")).toBe(true);
    expect([p.s.items[0].text, p.s.sync.pending]).toEqual(["a", 0]);
  });

  it("サインアウト・断り・別の人: それぞれ status に出て、つなぎ直さない", async () => {
    wire.hub = serve(disk("a"));
    const p = page();
    await live(p);
    wire.hub.disconnect((u: any) => u.id === "u");
    expect(await until(() => p.s.sync.state === "signed-out")).toBe(true);
    const q = page();
    await live(q);
    wire.links.at(-1)!.cut(4403);
    expect(await until(() => q.s.sync.state === "refused")).toBe(true);
    const r = page();
    await live(r);
    wire.user = { id: "another" };
    wire.links.at(-1)!.cut();
    expect(await until(() => r.s.sync.state === "user-changed")).toBe(true);
    const n = wire.links.length;
    await nap(300);
    expect(wire.links).toHaveLength(n);
  });

  it("要素が外れると閉じ、付け直すとつながる。外れてから届くものは無視する", async () => {
    wire.hub = serve(disk("a"));
    const p = page();
    await live(p);
    wire.lag = () => 5;
    p.s.note = "left behind";
    p.drain();
    p.stop();
    await nap(20);
    expect(wire.hub.sessions.size).toBe(0);
    p.connect();
    expect(await live(p)).toBe(true);
    expect(p.s.note).toBe("left behind");
  });

  it("サーバーが描いたページは、描かれた時点の続きだけを受け取る", async () => {
    wire.hub = serve(disk("a"));
    const drawn = structuredClone(JSON.parse(J(wire.hub.current({ id: "u", name: "U" }))));
    await wire.hub.write((s: any) => { s.note = "since"; });
    const opened: any[] = [];
    const session = wire.hub.session.bind(wire.hub);
    wire.hub.session = (u: any) => { const s = session(u), open = s.open.bind(s); s.open = (...a: any[]) => { const r = open(...a); opened.push(r); return r; }; return s; };
    const p = page({ ...definition(), items: drawn.items, note: drawn.note, sync: drawn.sync });
    expect(p.s.sync.state).toBe("connecting");
    await live(p);
    expect(p.s.note).toBe("since");
    expect(opened[0].patches).toHaveLength(1);
    expect(opened[0].state).toBeUndefined();
  });
});

describe("表（windows）", () => {
  const def = (): any => ({ $remote: { windows: { items: { query: "ask", total: "n" } }, status: "sync" }, $listKeys: { items: "id" }, items: [], n: 0, kind: 1, get ask() { return { where: { k: (this as any).kind } }; }, sync: null });
  const rules: any = { shape: (t: any) => ({ items: t.table({ id: t.text(9), k: t.integer() }, { where: { k: "is" } }) }), write: ["items"] };
  const table = (): Map<any, any> => new Map([..."abcdef"].map((id) => [id, { id, k: id < "d" ? 1 : 2 }]));
  const open = (): Rows => { const c = new Rows(table()); wire.hub = createStateHub(def(), { access: rules }); wire.hub.bind(c, { rows: "items" }); return c; };

  it("ページが持つのは、尋ねた行だけ。条件を変えると入れ替わり、他人が足した行も条件に合えば来る", async () => {
    open();
    const p = page(def()), q = page(def());
    expect(await until(() => ids(p.s.items) === "abc" && p.s.n === 3)).toBe(true);
    q.s.kind = 2;
    expect(await until(() => ids(q.s.items) === "def")).toBe(true);
    p.s.items = p.s.items.concat({ id: "g", k: 2 });
    expect(await until(() => ids(q.s.items) === "defg" && q.s.n === 4)).toBe(true);
    // (its own row is not in its own question: it goes)
    expect(ids(p.s.items)).toBe("abc");
  });

  it("答えられなかった問いは、もう一度尋ねる。切れた後も", async () => {
    const c = open();
    const p = page(def());
    await until(() => ids(p.s.items) === "abc");
    c.away = true;
    p.s.kind = 2;
    p.drain();
    expect(await until(() => p.s.sync.error === "failed")).toBe(true);
    c.away = false;
    expect(await until(() => ids(p.s.items) === "def" && p.s.sync.error === null, 400)).toBe(true);
    c.away = true;
    c.disk.set("g", { id: "g", k: 2 });
    c.tell();
    await nap(30);
    c.away = false;
    expect(await until(() => ids(p.s.items) === "defg", 400)).toBe(true);
    wire.links[0].cut();
    await until(() => p.s.sync.state === "live" && ids(p.s.items) === "defg");
    c.disk.set("h", { id: "h", k: 2 });
    c.tell();
    expect(await until(() => ids(p.s.items) === "defgh")).toBe(true);
  });
});

describe("接続の渡し方", () => {
  afterEach(connectWire);
  it("宣言が足りないとき、installRemote の前は、読み込みで断る", () => {
    // (a volume's is reported, and the page goes on)
    const why = (def: any): string => {
      try { make(def, false); } catch (e) { return (e as Error).message; }
      return said.at(-1) ?? "";
    };
    expect(why({ $remote: { url: "/x" } })).toMatch(/\$remote needs paths or windows/);
    installRemote(null as any);
    said.length = 0;
    expect(why(definition())).toMatch(/installRemote/);
  });

  it("他人の書いた URL が動かないように、script-guard が無ければ、名を挙げて読み込みで断る", async () => {
    vi.resetModules();
    const { hooks, installFeatures } = await import("../../src/hooks"), { Engine } = await import("../../src/engine"), { DirtyStrategy } = await import("../../src/strategy/dirty");
    const { remote, installRemote } = await import("../../src/features/remote"), { listKeys } = await import("../../src/features/list-keys"), { scriptGuard } = await import("../../src/features/script-guard");
    installFeatures([listKeys, remote]);
    installRemote(() => ({ invoke: async () => null, close() {} }));
    const start = (): void => hooks.element!(new Engine(definition(), new DirtyStrategy()) as any, "mounting");
    expect(start).toThrow(/\$remote needs the add-on @wcstack\/state\/features\/script-guard/);
    installFeatures([scriptGuard]);
    expect(start).not.toThrow();
  });

  it("つなぎ直しまでの間は、ページごとに違う", async () => {
    wire.hub = serve(disk("a"));
    const waits: number[] = [];
    for (const r of [0, 0.5, 0.999]) {
      const p = page();
      await live(p);
      vi.spyOn(Math, "random").mockReturnValue(r);
      const spy = vi.spyOn(globalThis, "setTimeout");
      wire.links.at(-1)!.cut();
      await until(() => p.s.sync.state === "offline");
      waits.push(Math.round(Math.max(...spy.mock.calls.map((c) => c[1] ?? 0))));
      spy.mockRestore();
    }
    expect(waits).toEqual([100, 150, 200]);
  });

  it("url と、サーバーの Core と同じ宣言が渡る。url の既定は /wcs-state", () => {
    const urls: string[] = [];
    installRemote((url, d) => { urls.push(url); expect(d).toBe(DECLARATION); return { invoke: () => new Promise(() => {}), close() {} }; });
    page();
    page({ $remote: { paths: ["a"] }, a: 1 });
    expect(urls).toEqual(["/x", "/wcs-state"]);
    expect(StateSession.wcBindable).toEqual(DECLARATION);
  });

  it("飛んだ番号・遅れて来た古い変更・open の前に来た変更", async () => {
    let patch!: (p: any) => void, close!: (c?: number) => void;
    const opens: ((r: any) => void)[] = [];
    let refuse!: (e: Error) => void;
    installRemote((_u, _d, onPatch, onClose) => { patch = onPatch; close = onClose; return { invoke: (n) => new Promise((yes, no) => { if (n === "open") { opens.push(yes); refuse = no; } }), close() {} }; });
    const p = page({ $remote: { paths: ["a"], status: "sync" }, a: 0, sync: null });
    const answer = async (rev: number, a: number): Promise<void> => { opens.at(-1)!({ run: "r", rev, state: { a }, acked: 0, refused: [], user: null }); await nap(); };
    patch(null);
    patch({ rev: 5, client: null, ops: [["=", ["a"], 5]] });
    // (the answer is older than what came before it: asked again)
    await answer(4, 4);
    expect(opens).toHaveLength(2);
    await answer(5, 5);
    expect([p.s.a, p.s.sync.state]).toEqual([5, "live"]);
    patch({ rev: 5, client: null, ops: [["=", ["a"], "old"]] });
    expect(p.s.a).toBe(5);
    patch({ rev: 7, client: null, ops: [["=", ["a"], 7]] });
    expect(opens).toHaveLength(3);
    patch({ user: { id: "x" } });
    refuse(new Error("no room"));
    await nap();
    expect(p.s.sync).toMatchObject({ state: "offline", error: "no room" });
    p.stop();
    close();
    expect(said).toEqual([]);
  });

  /** Every request, answered by hand. */
  const byHand = (): { asked: [string, any[], (r: any) => void, (e: Error) => void][]; patch(p: any): void; close(): void; last(n: string): [string, any[], (r: any) => void, (e: Error) => void] } => {
    const o: any = { asked: [], last: (n: string) => o.asked.findLast((a: any) => a[0] === n) };
    installRemote((_u, _d, onPatch, onClose) => { Object.assign(o, { patch: onPatch, close: onClose }); return { invoke: (n, ...a) => new Promise((yes, no) => o.asked.push([n, a, yes, no])), close() {} }; });
    return o;
  };
  const opened = { run: "r", rev: 0, state: { a: 0 }, acked: 0, refused: [], user: null };

  it("断られた理由は、つなぎ直しに失敗しても残る。その場所が保存されたか、ページが消したときは戻らない", async () => {
    for (const then of ["stays", "saved", "taken away"]) {
      const net = byHand();
      const p = page({ $remote: { paths: ["a"], status: "sync" }, a: 0, sync: null });
      net.last("open")[2]({ ...opened, state: { a: 0 } });
      await nap();
      const write = async (v: number): Promise<any> => { p.s.a = v; p.drain(); await nap(); return net.last("push"); };
      (await write(1))[2]({ ok: false, reason: "no" });
      await nap();
      expect(p.s.sync.error).toBe("no");
      if (then === "saved") await write(2);
      if (then === "taken away") p.s["sync.error"] = null;
      p.drain();
      net.patch({ rev: 9, client: null, ops: [] });
      net.last("open")[3](new Error("closed"));
      await nap();
      expect(p.s.sync.error).toBe("closed");
      net.close();
      const n = net.asked.length;
      expect(await until(() => net.asked.length > n, 600)).toBe(true);
      net.last("open")[2]({ ...opened, rev: 2, acked: 2, state: { a: then === "saved" ? 2 : 0 } });
      await nap();
      expect([then, p.s.sync.state, p.s.sync.error]).toEqual([then, "live", then === "stays" ? "no" : null]);
    }
  });

  it("つなぎ直した後に、前の接続から届く答えは無視する", async () => {
    const net = byHand();
    const p = page({ $remote: { paths: ["a"], windows: { w: { query: "q" } }, status: "sync" }, $listKeys: { w: "id" }, w: [], q: undefined, a: 0, sync: null });
    const early = net.last("open");
    p.stop();
    p.connect();
    early[2]({ ...opened, state: { a: "early" } });
    await nap();
    expect(p.s.sync.state).toBe("connecting");
    net.last("open")[2](opened);
    await nap();
    // (a query that has no value yet is sent as null)
    expect(net.last("window")[1]).toEqual(["w", null]);
    p.s.a = 1;
    p.drain();
    const [push, look] = [net.last("push"), net.last("window")];
    p.stop();
    p.connect();
    push[2]({ ok: false, reason: "late" });
    look[3](new Error("failed"));
    await nap();
    expect([p.s.a, p.s.sync.error]).toEqual([1, null]);
    const gone = net.last("open");
    p.stop();
    gone[3](new Error("late"));
    await nap();
    expect(p.s.sync.state).toBe("connecting");
  });

  it("前に答えたと言われた変更は、いま決まっているものを尋ね直す。断られた変更がもう無ければ、何も戻さない", async () => {
    const net = byHand();
    const p = page({ $remote: { paths: ["a"], status: "sync" }, a: 0, sync: null });
    net.last("open")[2](opened);
    await nap();
    p.s.a = 1;
    p.drain();
    net.last("push")[2]({ ok: true, again: true });
    await nap();
    expect(net.asked.filter((x) => x[0] === "open")).toHaveLength(2);
    net.last("open")[2]({ ...opened, rev: 1, acked: 1, state: { a: 5 } });
    await nap();
    expect([p.s.a, p.s.sync.pending]).toEqual([5, 0]);
    p.s.a = 2;
    p.drain();
    const push = net.last("push");
    net.patch({ rev: 2, client: p.e && push[1][0], seq: 2, ops: [["=", ["a"], 2]] });
    push[2]({ ok: true, again: true });
    await nap();
    push[2]({ ok: false, reason: "x" });
    expect([p.s.a, p.s.sync.error]).toEqual([2, null]);
    p.s.a = 3;
    p.drain();
    const slow = net.last("push");
    net.patch({ rev: 3, client: slow[1][0], seq: 3, ops: [["=", ["a"], 3]] });
    slow[2]({ ok: false, reason: "known already" });
    await nap();
    expect([p.s.a, p.s.sync.error]).toEqual([3, null]);
    // refused while the page asks once more what is agreed
    p.s.a = 4;
    p.drain();
    const last = net.last("push");
    net.patch({ rev: 9, client: null, ops: [] });
    last[2]({ ok: false, reason: "no" });
    await nap();
    expect([p.s.a, p.s.sync.state, p.s.sync.error]).toEqual([3, "offline", "no"]);
  });

  it("問いを変えた後に届いた前の問いの失敗は、尋ね直さない", async () => {
    const net = byHand();
    const p = page({ $remote: { windows: { w: { query: "q" } }, status: "sync" }, $listKeys: { w: "id" }, w: [], q: 1, sync: null });
    net.last("open")[2]({ ...opened, state: {} });
    await nap();
    const first = net.last("window");
    p.s.q = 2;
    p.drain();
    first[3](new Error("failed"));
    await nap();
    const n = net.asked.length;
    net.last("window")[3](new Error("failed"));
    await nap();
    p.s.q = 3;
    p.drain();
    await nap(1100);
    expect(net.asked).toHaveLength(n + 1);
  });

  it("届いた変更の行・オブジェクト・リストがこのページに無ければ、何も書かない", async () => {
    const net = byHand();
    const p = page({ $remote: { paths: ["l", "rows.*.by.name", "o.x"] }, $listKeys: { l: "id", rows: "id" }, l: [{ id: 1 }], rows: [{ id: 1, by: "text" }, { id: 2 }], o: null });
    net.last("open")[2]({ ...opened, state: { l: [{ id: 1 }], rows: [{ id: 1, by: { name: "a" } }, { id: 2, by: { name: "b" } }], o: { x: 1 } } });
    await nap();
    expect([p.s.rows, p.s.o]).toEqual([[{ id: 1, by: "text" }, { id: 2, by: { name: "b" } }], { x: 1 }]);
    const send = (rev: number, ...ops: any[]): void => net.patch({ rev, client: null, ops });
    send(1, ["=", ["rows"], [{ id: 2, by: { name: "c" } }]]);
    send(2, ["~", ["rows"], "id", [], [[null, { id: 1, by: { name: "z" } }]]]);
    send(3, ["=", ["l", ["id", 9], "x"], 1]);
    send(4, ["=", ["l"], null]);
    send(5, ["~", ["l"], "id", [], []]);
    send(6, ["=", ["rows"], null]);
    expect([p.s.l, p.s.rows[1].by.name]).toEqual([null, "c"]);
  });
});

describe("同時の編集に気づく（guard）", () => {
  const def = (more: any = {}): any => ({ ...definition(), $remote: { url: "/x", paths: ["items", "note"], guard: ["note", "items.*.text"], status: "sync", ...more } });
  const two = async (d = disk("a", "b"), no?: any): Promise<any[]> => {
    wire.hub = serve(d, no, def());
    const p = page(def()), q = page(def());
    await live(p, q);
    return [p, q];
  };
  const note = (): string => wire.hub.read((s: any) => s.note);

  /** Both wrote `note`, q a moment later: q has its own text, and has to choose. */
  const torn = async (...more: any[]): Promise<any[]> => {
    const [p, q] = await two(...more);
    wire.lag = () => 5;
    p.s.note = "p's";
    p.drain();
    q.s.note = "q's";
    q.drain();
    expect(await until(() => q.s.sync.refused.length)).toBe(true);
    return [p, q];
  };
  const asked = (value: string, theirs: string): any[] => [{ path: "note", keys: [], value, theirs }];

  it("相手の書いたものを見ずに書いた変更は断られるが、画面のものは差し替えず、選ぶまで待つ。refused から取り除くと、画面のものを送る", async () => {
    const [p, q] = await torn();
    expect([note(), p.s.note, q.s.note]).toEqual(["p's", "p's", "q's"]);
    expect(q.s.sync).toMatchObject({ error: "changed by somebody else meanwhile: note", pending: 1, refused: asked("q's", "p's") });
    expect(p.s.sync).toMatchObject({ error: null, pending: 0, refused: [] });
    q.s["sync.refused"] = null;
    q.drain();
    expect(await until(() => p.s.note === "q's")).toBe(true);
    await live(p, q);
    expect(q.s.sync).toMatchObject({ error: null, refused: [] });
  });

  it("2 人が打ち続けても、打った文字は失われず、相手の版は今のもの。ほかの場所への変更は送られる", async () => {
    const [p, q] = await two();
    wire.lag = () => 5;
    for (let n = 1; n <= 30; n++) {
      p.s.note = "p".repeat(n);
      p.drain();
      await nap(3);
      q.s.note = "q".repeat(n);
      q.drain();
      await nap(3);
    }
    const [first, second] = [p, q].sort((a, b) => a.s.sync.refused.length - b.s.sync.refused.length);
    expect(await until(() => first.s.sync.pending === 0 && second.s.sync.refused[0]?.theirs === first.s.note)).toBe(true);
    expect([p.s.note, q.s.note]).toEqual(["p".repeat(30), "q".repeat(30)]);
    expect(second.s.sync).toMatchObject({ pending: 1, refused: asked(second.s.note, first.s.note) });
    second.s["items.0.text"] = "sent";
    second.drain();
    expect(await until(() => first.s["items.0.text"] === "sent")).toBe(true);
    expect([second.s.sync.pending, first.s.note, note()]).toEqual([1, first.s.note, first.s.note]);
  });

  it("相手の版を選ぶと、何も送らない。両方が同じになれば、選ぶものは無い", async () => {
    const [p, q] = await torn(),
      save = vi.spyOn(StateSession.prototype, "push");
    q.s.note = q.s.sync.refused[0].theirs;
    q.s["sync.refused"] = [];
    q.drain();
    expect(q.s.sync).toMatchObject({ error: null, pending: 0, refused: [] });
    q.s.note = "q again";
    q.drain();
    await until(() => p.s.note === "q again");
    p.s.note = "p again";
    p.drain();
    q.s.note = "q more";
    q.drain();
    expect(await until(() => q.s.sync.refused.length)).toBe(true);
    const sent = save.mock.calls.length;
    q.s.note = "p again";
    q.drain();
    expect(q.s.sync).toMatchObject({ error: null, pending: 0, refused: [] });
    await nap(20);
    expect(save.mock.calls.length).toBe(sent);
    save.mockRestore();
  });

  it("答えを待っている変更が残っていても、相手の版を選べば、もう尋ねない", async () => {
    const [p, q] = await two();
    wire.lag = () => 5;
    p.s.note = "p's";
    p.drain();
    q.s.note = "q1";
    q.drain();
    q.s.note = "q2";
    q.s.$remoteCall("say", "x").catch(() => {});
    q.s.note = "q3";
    q.drain();
    await until(() => q.s.sync.refused.length);
    q.s.note = q.s.sync.refused[0].theirs;
    q.s["sync.refused"] = [];
    q.drain();
    await live(p, q);
    await nap(40);
    expect([q.s.sync.refused, q.s.sync.error, q.s.note, p.s.note]).toEqual([[], null, note(), note()]);
  });

  it("送った変更が 2 つとも断られても、同じ場所を尋ねるのは一度で、選べば片づく", async () => {
    const [p, q] = await two();
    wire.lag = () => 5;
    p.s.note = "p's";
    p.drain();
    q.s.note = "q1";
    q.drain();
    q.s.note = "q2";
    q.s["items.0.text"] = "q2";
    q.s.$remoteCall("say", "x").catch(() => {});
    expect(await until(() => q.s.sync.refused.length === 2 && note() === "x" && q.s.sync.refused[0].theirs === "x")).toBe(true);
    expect(q.s.sync).toMatchObject({ pending: 2, refused: [{ path: "note", value: "q2" }, { path: "items.*.text", value: "q2", theirs: "a" }] });
    q.s["sync.refused"] = [];
    q.drain();
    await live(p, q);
    expect([note(), p.s.note, p.s["items.0.text"], q.s.sync.error, q.s.sync.refused]).toEqual(["q2", "q2", "q2", null, []]);
  });

  it("つなぎ直しても、選ぶまで待つ。その間に相手が書いたものも分かる", async () => {
    const [p, q] = await torn();
    wire.links[1].cut();
    await until(() => q.s.sync.state === "offline");
    q.s.note = "q's, offline";
    q.s["items.0.text"] = "offline, too";
    q.drain();
    p.s.note = "p's, later";
    p.drain();
    expect(await until(() => q.s.sync.state === "live" && p.s["items.0.text"] === "offline, too")).toBe(true);
    expect(q.s.sync).toMatchObject({ pending: 1, refused: asked("q's, offline", "p's, later") });
    expect([q.s.note, note()]).toEqual(["q's, offline", "p's, later"]);
  });

  it("選ぶ前にその行が消えたら、書いたものは refused に残り、待つのをやめる", async () => {
    const [p, q] = await two();
    wire.lag = () => 5;
    p.s["items.0.text"] = "p's";
    p.drain();
    q.s["items.0.text"] = "q's";
    q.drain();
    expect(await until(() => q.s.sync.pending === 1 && q.s.sync.refused.length)).toBe(true);
    p.s.items = p.s.items.slice(1);
    p.drain();
    expect(await until(() => q.s.items.length === 1)).toBe(true);
    await live(q);
    expect(q.s.sync.refused).toEqual([{ path: "items.*.text", keys: ["a"], value: "q's" }]);
  });

  it("2 つの場所を一度に書いた変更は、どちらかを選べば、両方とも画面のものになる", async () => {
    const [p, q] = await two();
    wire.lag = () => 5;
    p.s.note = "p's";
    p.drain();
    q.s.note = "q's";
    q.s["items.0.text"] = "q's";
    q.drain();
    expect(await until(() => q.s.sync.refused.length)).toBe(true);
    expect(q.s.sync.refused.map((r: any) => [r.path, r.value, r.theirs])).toEqual(expect.arrayContaining([["note", "q's", "p's"], ["items.*.text", "q's", "a"]]));
    q.s["sync.refused"] = q.s.sync.refused.slice(1);
    q.drain();
    expect(await until(() => p.s.note === "q's" && p.s["items.0.text"] === "q's")).toBe(true);
    await live(q);
    expect(q.s.sync.refused).toEqual([]);
  });

  it("行を足すのと一緒に書いたものは、行が断られるので、画面が戻り、書いたものは refused に残る", async () => {
    const [p, q] = await two();
    wire.lag = () => 5;
    p.s.note = "p's";
    p.drain();
    q.s.note = "q's";
    q.s.items = q.s.items.concat({ id: "c", text: "c" });
    q.drain();
    await until(() => q.s.sync.refused.length);
    await live(p, q);
    expect([q.s.note, q.s.items.length, q.s.sync.refused]).toEqual(["p's", 2, [{ path: "note", keys: [], value: "q's" }]]);
  });

  it("行の項目は、鍵で分かる。guard に無い所は後のものが残り、リストの変更も断られない", async () => {
    wire.hub = serve(disk("a", "b"), undefined, def({ guard: ["items.*.text"] }));
    const p = page(def({ guard: ["items.*.text"] })), q = page(def({ guard: ["items.*.text"] }));
    await live(p, q);
    wire.lag = () => 5;
    p.s["items.0.text"] = "p's";
    p.s.note = "p's";
    p.s.items = p.s.items.concat({ id: "c", text: "c" });
    p.drain();
    q.s["items.0.text"] = "q's";
    q.drain();
    q.s.note = "q's";
    q.drain();
    q.s.items = q.s.items.concat({ id: "d", text: "d" });
    q.drain();
    expect(await until(() => q.s.sync.pending === 1 && q.s.sync.refused.length && note() === "q's" && p.s.items.length === 4 && q.s.items.length === 4)).toBe(true);
    await live(p);
    expect(q.s.sync.refused).toEqual([{ path: "items.*.text", keys: ["a"], value: "q's", theirs: "p's" }]);
    expect([q.s["items.0.text"], p.s["items.0.text"], ids(p.s.items)]).toEqual(["q's", "p's", ids(q.s.items)]);
  });

  it("続けて打った文字は、自分の前の変更では断られない。前のものが断られたら、後のものも断られて、選ぶのは一度", async () => {
    const [p, q] = await two();
    wire.lag = () => 5;
    for (const t of ["1", "12", "123"]) {
      p.s.note = t;
      p.drain();
    }
    await live(p, q);
    await until(() => q.s.note === "123");
    expect([note(), p.s.sync.error, p.s.sync.refused]).toEqual(["123", null, []]);
    p.s.note = "p's";
    p.drain();
    for (const t of ["q", "q'", "q's"]) {
      q.s.note = t;
      q.drain();
    }
    await until(() => q.s.sync.error && q.s.sync.pending === 1);
    await live(p);
    expect([note(), q.s.note, q.s.sync.refused]).toEqual(["p's", "q's", asked("q's", "p's")]);
  });

  it("規則が前の変更を断っても、その後に直したものは、他人が書いていなければ通る", async () => {
    const h = createStateHub(def(), { access: { ...access, write: { note: ({ value }: any) => value.length < 5 || "too long", items: true } } });
    wire.hub = h;
    const p = page(def());
    await live(p);
    wire.lag = () => 5;
    p.s.note = "12345";
    p.drain();
    p.s.note = "1234";
    p.drain();
    await until(() => note() === "1234");
    await live(p);
    expect([p.s.note, p.s.sync.error, p.s.sync.refused]).toEqual(["1234", null, [{ path: "note", keys: [], value: "12345" }]]);
  });

  it("切れている間に他人が書いていたら断られ、答えが失われて断られていたものも、残る", async () => {
    const [p, q] = await two();
    wire.links[1].cut();
    await until(() => q.s.sync.state === "offline");
    q.s.note = "q's";
    q.drain();
    p.s.note = "p's";
    expect(await until(() => q.s.sync.refused.length)).toBe(true);
    expect([note(), q.s.note, q.s.sync.refused]).toEqual(["p's", "q's", asked("q's", "p's")]);
  });

  it("断られた答えが、接続と一緒に失われても、つなぎ直した時に残る", async () => {
    const [p, q] = await two();
    const answer = StateSession.prototype.push;
    let lose = true;
    vi.spyOn(StateSession.prototype, "push").mockImplementation(async function (this: any, ...a: any[]) {
      const r: any = await (answer as any).apply(this, a);
      if (!r.ok && lose) {
        lose = false;
        wire.links[1].cut();
      }
      return r;
    });
    try {
      wire.lag = () => 5;
      p.s.note = "p's";
      p.drain();
      q.s.note = "q's";
      q.drain();
      await until(() => wire.links.length === 3);
      await until(() => q.s.sync.state === "live");
      expect([note(), q.s.note, q.s.sync.error]).toEqual(["p's", "q's", "changed by somebody else meanwhile: note"]);
      expect(q.s.sync.refused).toEqual(asked("q's", "p's"));
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("値を持つオブジェクトごと書いても、気づく", async () => {
    const d = (): any => ({ $remote: { paths: ["user"], guard: ["user.bio"], status: "sync" }, user: { bio: "", name: "" }, sync: null });
    const h: any = (wire.hub = createStateHub(d(), { access: { shape: (t) => ({ user: { bio: t.text(99), name: t.text(99) } }), write: ["user"] } }));
    const p = page(d()), q = page(d());
    await live(p, q);
    wire.lag = () => 5;
    p.s["user.bio"] = "p's";
    p.drain();
    q.s.user = { bio: "q's", name: "Q" };
    q.drain();
    await until(() => q.s.sync.error);
    expect(h.read((s: any) => s.user)).toEqual({ bio: "p's", name: "" });
    expect(q.s.sync.refused.map((r: any) => [r.path, r.value])).toEqual([["user", { bio: "q's", name: "Q" }]]);
  });

  it("refused には、場所ごとに最後の 1 つが残る。行は鍵で区別する", async () => {
    wire.hub = serve(disk("a", "b"), (put) => put.some((x) => x.row.text.startsWith("bad")), def());
    const p = page(def());
    await live(p);
    for (const [path, v] of [["items.0.text", "bad 1"], ["items.1.text", "bad 2"], ["items.0.text", "bad 3"]]) {
      p.s[path] = v;
      p.drain();
      await until(() => p.s.sync.refused.some((r: any) => r.value === v));
    }
    expect(p.s.sync.refused).toEqual([{ path: "items.*.text", keys: ["a"], value: "bad 3" }, { path: "items.*.text", keys: ["b"], value: "bad 2" }]);
  });

  it("README の例: 自分の版か相手の版を選べる", async () => {
    const more = {
      get lost(): any { return (this as any)["sync.refused"]?.find((r: any) => r.path === "note"); },
      useMine(this: any) { this["sync.refused"] = []; },
      useTheirs(this: any) { this.note = this.lost.theirs; this["sync.refused"] = []; },
    };
    const d = (): any => Object.defineProperties(def(), Object.getOwnPropertyDescriptors(more));
    for (const [pick, left] of [["useMine", "q's"], ["useTheirs", "p's"]]) {
      wire.links = [];
      wire.hub = serve(disk("a"), undefined, d());
      const p = page(d()), q = page(d());
      await live(p, q);
      expect(q.s.lost).toBeUndefined();
      wire.lag = () => 5;
      p.s.note = "p's";
      p.drain();
      q.s.note = "q's";
      q.drain();
      await until(() => q.s.lost);
      expect([q.s.note, q.s.lost.value, q.s.lost.theirs]).toEqual(["q's", "q's", "p's"]);
      q.s[pick]();
      q.drain();
      expect(await until(() => p.s.note === left && q.s.note === left)).toBe(true);
      await live(p, q);
      expect([note(), q.s.lost, q.s.sync.error]).toEqual([left, undefined, null]);
    }
  });

  it("共有しないパスや、status の無い guard では始まらない", () => {
    for (const more of [{ guard: ["sync"] }, { status: undefined }]) expect(() => createStateHub(def(more), { access })).toThrow("$remote.guard");
  });
});
