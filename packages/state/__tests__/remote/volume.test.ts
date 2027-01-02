/**
 * volume.test.ts — 1 つのページに、いくつもの部屋（5.7）。部屋の state.js を、そのまま `<wcs-state mount>` に置く: つなぐ先は要素の
 * `remote-url`、`$listKeys` も `$remoteCall` もその部屋のもの。1 つの部屋に起きたことは、ほかの部屋に及ばない。
 * （ルートに置いたときと同じに動くことは client.volume.test.ts が確かめる。）
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { bootstrapState } from "../../src/element";
import { createStateHub } from "../../src/hub";
import { installFeatures } from "../../src/hooks";
import { listKeys } from "../../src/features/list-keys";
import { scopes } from "../../src/features/scopes";
import { scriptGuard } from "../../src/features/script-guard";
import { ssr } from "../../src/features/ssr";
import { temporal } from "../../src/features/temporal";
import { installRemote, remote } from "../../src/features/remote";
import { ids, nap, quiet, until } from "./support";

const board = (): any => ({
  $remote: { paths: ["cards", "notice"], commands: ["clear"], guard: ["notice"], status: "sync" }, $listKeys: { cards: "id" },
  cards: [], notice: "", sync: null, draft: "",
  get count() { return this.cards.length; },
  get "cards.*.label"() { return `#${(this as any)["cards.*.title"]}`; },
  add() { this.cards = this.cards.concat({ id: this.draft, title: this.draft }); this.draft = ""; },
  wipe() { return this.$remoteCall("clear"); },
  clear() { this.cards = []; return 7; },
});
const access: any = {
  shape: (t: any) => ({ cards: t.list({ id: t.text(20), title: t.text(50) }, 50), notice: t.text(50) }), write: { "cards.*": true, notice: true },
  commands: { clear: { allow: true, returns: (t: any) => t.integer() } },
};
let hubs: Record<string, any>, links: { url: string; over: boolean; cut(code?: number): void }[], refuse: Set<string>, said: string[];

beforeAll(() => {
  installFeatures([temporal, listKeys, scriptGuard, scopes, ssr, remote]);
  installRemote((url, _declaration, onPatch, onClose) => {
    const s = hubs[url].session({ id: "u" });
    const link = { url, over: false, cut(code = 1006) { if (link.over) return; link.over = true; s.close(); setTimeout(() => onClose(code)); } };
    links.push(link);
    if (refuse.has(url)) link.cut(4403);
    s.addEventListener("wcs-state:patch", (e: any) => { const t = JSON.stringify(e.detail); setTimeout(() => link.over || onPatch(JSON.parse(t))); });
    return {
      close() { link.over = true; s.close(); },
      async invoke(name, ...args) {
        await nap(1);
        if (link.over) throw new Error("closed");
        return JSON.parse(JSON.stringify((await s[name](...JSON.parse(JSON.stringify(args)))) ?? null));
      },
    };
  });
  bootstrapState();
});
beforeEach(() => {
  hubs = Object.fromEntries(["/red", "/blue"].map((url) => [url, createStateHub(board(), { access })]));
  [links, refuse, said] = [[], new Set(), quiet()];
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** A `<wcs-state>` in the page, with this state; a room is mounted. */
function put(state: any, attributes: Record<string, string> = {}): any {
  const el: any = document.createElement("wcs-state");
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  document.body.append(el);
  el.setInitialState(state);
  return el;
}
const room = (mount: string, url = `/${mount}`, state = board()): any => put(state, { mount, "remote-url": url });
async function page(state: any, body = "", ...rooms: [string, string?, any?][]): Promise<any> {
  document.body.innerHTML = body;
  const els = rooms.map((r) => room(...r)), root = put(state);
  await root.connectedCallbackPromise;
  let s: any;
  root.createState("writable", (x: any) => (s = x));
  return { s, root, els };
}
const live = (s: any, ...rooms: string[]): Promise<boolean> => until(() => rooms.every((r) => s[`${r}.sync`]?.state === "live" && s[`${r}.sync`].pending === 0));
const text = (q: string): string | undefined => document.querySelector(q)?.textContent ?? undefined;

describe("1 つのページに、いくつもの部屋", () => {
  it("同じ state.js の部屋が 2 つ: 書いたものも、届いたものも、コマンドも、その部屋だけのもの", async () => {
    const list = (r: string): string => `<b id="${r}" data-wcs="textContent: ${r}.count"></b><ul id="l-${r}"><template data-wcs="for: ${r}.cards"><li data-wcs="textContent: .label"></li></template></ul>`;
    const { s } = await page({ get all() { return this["red.count"] + this["blue.count"]; } }, `<i data-wcs="textContent: all"></i>${list("red")}${list("blue")}`, ["red"], ["blue"]);
    expect(await live(s, "red", "blue")).toBe(true);
    expect(links.map((l) => l.url).sort()).toEqual(["/blue", "/red"]);
    s["red.draft"] = "x";
    s["red.add"]();
    expect(await until(() => hubs["/red"].read((h: any) => ids(h.cards)) === "x")).toBe(true);
    hubs["/blue"].write((h: any) => { h.cards = [{ id: "b", title: "b" }, { id: "c", title: "c" }]; });
    expect(await until(() => text("#blue") === "2")).toBe(true);
    expect([text("#red"), text("i"), hubs["/blue"].read((h: any) => ids(h.cards)), hubs["/red"].read((h: any) => ids(h.cards))]).toEqual(["1", "3", "bc", "x"]);
    // the row that stays keeps its element ($listKeys of the room)
    const li = document.querySelector("#l-red li");
    hubs["/red"].write((h: any) => { h.cards = [{ id: "0", title: "first" }, ...h.cards]; });
    expect(await until(() => document.querySelectorAll("#l-red li").length === 2)).toBe(true);
    expect(document.querySelectorAll("#l-red li")[1]).toBe(li);
    expect(await s["red.wipe"]()).toBe(7);
    expect(await until(() => text("#red") === "0" && text("#blue") === "2")).toBe(true);
    expect(said).toEqual([]);
  });

  it("$subsets: 絞り込んだ行の setter が書いたものは元の行の変更として送られ、届いた変更は絞り込んだ行に出る", async () => {
    const def = { ...board(), $subsets: { cards: ["shown"] } };
    Object.defineProperties(def, Object.getOwnPropertyDescriptors({
      get shown(): any { return (this as any).cards.filter((c: any) => c.id !== "a").map((c: any) => ({ id: c.id })); },
      get "shown.*.text"(): any { return (this as any)["cards.*.title"]; }, set "shown.*.text"(v: any) { (this as any)["cards.*.title"] = v; },
    }));
    const { s } = await page({}, `<template data-wcs="for: red.shown"><li data-wcs="textContent: .text"></li></template>`, ["red", "/red", def]);
    expect(await live(s, "red")).toBe(true);
    hubs["/red"].write((h: any) => { h.cards = [{ id: "a", title: "a" }, { id: "b", title: "b" }]; });
    expect(await until(() => text("li") === "b")).toBe(true);
    s["red.shown.0.text"] = "mine";
    expect(await until(() => hubs["/red"].read((h: any) => h.cards[1].title) === "mine")).toBe(true);
    hubs["/red"].write((h: any) => { h["cards.1.title"] = "theirs"; });
    expect(await until(() => text("li") === "theirs")).toBe(true);
    expect(said).toEqual([]);
  });

  it("$listKeys はボリュームのもの: 読み直した一覧を代入しても、行と要素が残る。関数の鍵も、ルートの $listKeys も効いたまま", async () => {
    const { s } = await page({ $listKeys: { own: "id" }, own: [{ id: 1, n: 1 }] },
      `<template data-wcs="for: a.rows"><li data-wcs="textContent: .n"></li></template><template data-wcs="for: own"><p data-wcs="textContent: .n"></p></template>`,
      ["a", "", { $listKeys: { rows: (r: any) => r.k }, rows: [{ k: 1, n: 1 }] }]);
    const [li, p] = ["li", "p"].map((q) => document.querySelector(q));
    s["a.rows"] = [{ k: 0, n: 0 }, { k: 1, n: 5 }];
    s.own = [{ id: 0, n: 0 }, { id: 1, n: 6 }];
    await nap();
    expect([...document.querySelectorAll("li, p")].map((e) => e.textContent)).toEqual(["0", "5", "0", "6"]);
    expect([document.querySelectorAll("li")[1], document.querySelectorAll("p")[1]]).toEqual([li, p]);
  });

  it("入れない部屋も、切れた部屋も、ほかの部屋に及ばない", async () => {
    refuse.add("/blue");
    const { s } = await page({}, "", ["red"], ["blue"]);
    expect(await until(() => s["blue.sync"].state === "refused")).toBe(true);
    expect(await live(s, "red")).toBe(true);
    s["red.notice"] = "still here";
    expect(await until(() => hubs["/red"].read((h: any) => h.notice) === "still here")).toBe(true);
    links.find((l) => l.url === "/red")!.cut();
    expect(await until(() => s["red.sync"].state !== "live")).toBe(true);
    expect(await live(s, "red")).toBe(true);
    expect(links.map((l) => l.url)).toEqual(["/red", "/blue", "/red"]);
  });

  it("ルートにも $remote があるページ: それぞれのつなぎ先と、それぞれの $remoteCall", async () => {
    hubs["/wcs-state"] = hubs["/red"];
    const { s } = await page(board(), "", ["blue"], ["tools", "", { reset() { return (this as any).$remoteCall("clear"); } }]);
    expect(await until(() => s["blue.sync"]?.state === "live")).toBe(true);
    s.notice = "root";
    s["blue.notice"] = "volume";
    expect(await until(() => hubs["/red"].read((h: any) => h.notice) === "root" && hubs["/blue"].read((h: any) => h.notice) === "volume")).toBe(true);
    hubs["/blue"].write((h: any) => { h.cards = [{ id: "b", title: "b" }]; });
    hubs["/red"].write((h: any) => { h.cards = [{ id: "r", title: "r" }]; });
    await until(() => s.cards.length === 1 && s["blue.cards"].length === 1);
    // (a volume without $remote calls the root's, as before 5.7)
    await s["tools.reset"]();
    expect(await until(() => s.cards.length === 0)).toBe(true);
    await s.$remoteCall("clear");
    expect(s["blue.cards"].length).toBe(1);
  });

  it("ルートのコードがボリュームを丸ごと書き換えても、共有する値は届く", async () => {
    const { s } = await page({}, "", ["red"]);
    await live(s, "red");
    s.red = { cards: [{ id: "n", title: "n" }], notice: "whole", sync: s["red.sync"], draft: "" };
    expect(await until(() => hubs["/red"].read((h: any) => h.notice) === "whole" && hubs["/red"].read((h: any) => ids(h.cards)) === "n")).toBe(true);
  });

  it("断られたものの場所（refused）は、部屋の state.js から見たパス", async () => {
    const { s } = await page({}, "", ["red"]);
    await live(s, "red");
    hubs["/red"].write((h: any) => { h.notice = "theirs"; });
    s["red.notice"] = "mine";
    expect(await until(() => s["red.sync"].refused.length === 1)).toBe(true);
    expect(s["red.sync"].refused[0]).toMatchObject({ path: "notice", keys: [], value: "mine", theirs: "theirs" });
    expect(s["red.notice"]).toBe("mine");
  });
});

describe("ボリュームが来るとき、去るとき", () => {
  it("ページができた後から来た部屋も、すぐにつながる", async () => {
    const { s } = await page({}, `<b data-wcs="textContent: red.sync.state"></b>`);
    room("red");
    expect(await live(s, "red")).toBe(true);
    await nap();
    expect(text("b")).toBe("live");
  });

  it("要素が外れると閉じて offline になり、付け直すとつながる。その間に書いたものも届く", async () => {
    const { s, els: [el] } = await page({}, "", ["red"], ["blue"]);
    await live(s, "red", "blue");
    el.remove();
    expect([s["red.sync"].state, s["blue.sync"].state, links.map((l) => l.over)]).toEqual(["offline", "live", [true, false]]);
    s["red.notice"] = "meanwhile";
    await nap(10);
    expect(hubs["/red"].read((h: any) => h.notice)).toBe("");
    document.body.append(el);
    expect(await live(s, "red")).toBe(true);
    expect(hubs["/red"].read((h: any) => h.notice)).toBe("meanwhile");
    expect(links.length).toBe(3);
  });

  it("ルートが外れるとどの部屋も閉じ、戻ると、ページにある部屋だけがつながる", async () => {
    const { s, root, els: [red] } = await page({}, "", ["red"], ["blue"]);
    await live(s, "red", "blue");
    root.remove();
    expect(links.every((l) => l.over)).toBe(true);
    red.remove();
    document.body.append(root);
    expect(await until(() => links.length === 3)).toBe(true);
    await nap(10);
    expect(links.map((l) => l.url).slice(2)).toEqual(["/blue"]);
  });

  it("サーバーが描いた部屋は、描かれた時点の続きだけを受け取る", async () => {
    hubs["/red"].write((h: any) => { h.cards = [{ id: "a", title: "a" }]; });
    const { run, rev } = hubs["/red"];
    const drawn = { red: { ...JSON.parse(JSON.stringify(hubs["/red"].current())), draft: "", sync: { state: "connecting", at: [run, rev], user: { id: "u" } } } };
    hubs["/red"].write((h: any) => { h.notice = "since"; });
    const asked: any[] = [], session = hubs["/red"].session;
    hubs["/red"].session = function (u: any) { const s = session.call(this, u), open = s.open; s.open = (...a: any[]) => { asked.push(a[1]); return open.apply(s, a); }; return s; };
    document.body.innerHTML = `<wcs-ssr version="${(await import("../../src/version")).VERSION}"><script type="application/json">${JSON.stringify(drawn)}</script></wcs-ssr>`;
    const root = put({}, { "enable-ssr": "" });
    room("red");
    await root.connectedCallbackPromise;
    let s: any;
    root.createState("writable", (x: any) => (s = x));
    expect(await until(() => s["red.notice"] === "since")).toBe(true);
    expect([asked, ids(s["red.cards"])]).toEqual([[[run, rev]], "a"]);
  });
});

describe("置けないもの", () => {
  it("$remote の宣言が足りなければ、知らせて、その部屋だけがつながらない。ページとほかの部屋は動く", async () => {
    const { s, els: [red] } = await page({ v: 1 }, `<b data-wcs="textContent: v"></b>`, ["red", "/red", { $remote: {}, kept: 1 }], ["blue"]);
    await red.connectedCallbackPromise;
    expect(await live(s, "blue")).toBe(true);
    expect([text("b"), s["red.kept"], links.length]).toEqual(["1", 1, 1]);
    expect(said.join()).toMatch(/<wcs-state mount="red">.*\$remote needs paths or windows/);
  });

  it("$listKeys が正しくなければ、知らせて、データだけを置く。付け外ししても、もう言わない", async () => {
    const { s, els: [el] } = await page({}, "", ["a", "", { $listKeys: { rows: 1 }, rows: [] }]);
    expect(said.join()).toMatch(/<wcs-state mount="a">.*\$listKeys "rows" must be a field name or a function/);
    said.length = 0;
    el.remove();
    document.body.append(el);
    expect([said, s["a.rows"]]).toEqual([[], []]);
  });
});
