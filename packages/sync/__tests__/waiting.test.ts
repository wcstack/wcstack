/**
 * waiting.test.ts — ほかの人の仕事を、だれがどれだけ待たせるか。仮想の時計で測るので、機械の速さに左右されない。上限は測った値の約 2 倍で、
 * 横に、直す前の値を書く。超えたら、上限を上げる前に、何が列に並ぶようになったかを調べる。
 */
import { describe, expect, it, vi } from "vitest";
import { createStateHub } from "../../state/src/hub";
import { dial, mount, tick, virtualTime } from "./pages";

const nap = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
/** 仮想の時計で何 ms かかるか。 */
async function took(f: () => Promise<unknown>): Promise<number> {
  const from = Date.now();
  let end = 0;
  const p = Promise.resolve(f()).finally(() => (end = Date.now()));
  while (!end && Date.now() - from < 60_000) await tick(1);
  expect(end).toBeGreaterThan(0);
  await p;
  return end - from;
}
const core = (more: object): object => ({ protocol: "wc-bindable", version: 1, ...more });

virtualTime();

describe("ほかの人を待たせない", () => {
  it("1 人が打っている間も、ほかの人の変更はすぐ保存され、打鍵ごとには保存しない（#1104）", async () => {
    let saves = 0;
    class Slow extends EventTarget {
      static wcBindable = core({ properties: [{ name: "v", event: "v" }], inputs: [{ name: "v" }] });
      static stores = { v: "save" };
      v = "";
      async save(v: string): Promise<void> {
        saves++;
        await nap(100);
        this.v = v;
      }
    }
    const state = (): any => ({ $remote: { paths: ["a", "b"], status: "st" }, st: null, a: "", b: "" });
    const hub: any = createStateHub(state(), { access: { shape: (t: any) => ({ a: t.text(99), b: t.text(99) }), write: ["a", "b"] } } as any);
    hub.bind(new Slow(), { v: "a" });
    dial((_url, onPatch) => {
      const s = hub.session({ id: "u" });
      s.addEventListener("wcs-state:patch", (e: any) => queueMicrotask(() => onPatch(structuredClone(e.detail))));
      return { close() {}, invoke: async (name, ...args) => s[name](...structuredClone(args)) };
    });
    const p = mount(state());
    await tick();
    for (let i = 1; i <= 60; i++) {
      p.s.a = "x".repeat(i);
      p.drain();
      await tick(30);
    }
    const other = hub.session({ id: "o" });
    await other.open("o", null);
    expect(await took(() => other.push("o", 1, [["=", ["b"], "hi"]]))).toBeLessThanOrEqual(200); // (100; 5.5.0: 4,200)
    expect(saves).toBeLessThanOrEqual(30); // (19; 5.5.0: 60)
    p.leave();
  });

  class Rows extends EventTarget {
    static wcBindable = core({ properties: [{ name: "rows", event: "rows" }] });
    static tables = { rows: { find: "find", get: "get", save: "save" } };
    lag = 0;
    all = new Map<string, any>([["r", { id: "r", g: 0 }]]);
    async find(q: any): Promise<any> {
      await nap(this.lag);
      return { rows: [...this.all.values()].filter((r) => q.where.every(([f, , v]: any) => r[f] === v)), total: 0 };
    }
    async get(keys: string[]): Promise<any[]> {
      return keys.flatMap((k) => this.all.get(k) ?? []);
    }
    async save({ put }: any): Promise<void> {
      for (const { row } of put) this.all.set(row.id, row);
    }
  }
  /** 人数ぶんの、別々の問い。 */
  async function asking(n: number): Promise<{ table: Rows; people: any[] }> {
    const table = new Rows(),
      people: any[] = [];
    const hub: any = createStateHub(
      { $remote: { paths: ["note"], windows: { rows: { query: "ask" } } }, $listKeys: { rows: "id" }, rows: [], ask: null, note: "" },
      {
        access: {
          shape: (t: any) => ({ note: t.text(9), rows: t.table({ id: t.id(), g: t.integer() }, { where: { g: ["is"] }, limit: 50 }) }),
          write: ["rows", "note"],
        },
      } as any,
    );
    hub.bind(table, { rows: "rows" });
    for (let i = 0; i < n; i++) {
      people.push(hub.session({ id: `u${i}` }));
      await people[i].open(`p${i}`, null);
      await took(() => people[i].window("rows", { where: { g: i }, limit: 9 }));
    }
    return { table, people };
  }
  it("1 人の遅い検索は、ほかの人の変更を待たせない（#1112）", async () => {
    const { table, people } = await asking(2);
    table.lag = 1000;
    void people[0].window("rows", { where: { g: 7 } });
    await tick(5);
    expect(await took(() => people[1].push("p1", 1, [["=", ["note"], "x"]]))).toBeLessThanOrEqual(10); // (0; 5.6.0: 995)
  });
  it("問いが 40 個開いていても、行の追加は find 40 回分を待たない（#1112）", async () => {
    const { table, people } = await asking(40);
    table.lag = 20;
    expect(await took(() => people[0].push("p0", 1, [["~", ["rows"], "id", [], [[null, { id: "x", g: 0 }]]]]))).toBeLessThanOrEqual(200); // (100; 5.6.0: 800)
  });

  it("サーバーが落ちたとき、100 のページは同じ瞬間につなぎ直さない（#1104）", async () => {
    let n = 1;
    vi.spyOn(Math, "random").mockImplementation(() => (n = (n * 48271) % 2147483647) / 2147483647);
    const closes: ((code: number) => void)[] = [],
      at = new Map<number, number>();
    dial((_url, _onPatch, onClose) => {
      const t = Math.floor(Date.now() / 10);
      at.set(t, (at.get(t) ?? 0) + 1);
      closes.push(onClose);
      return { close() {}, invoke: () => new Promise(() => {}) };
    });
    const pages = Array.from({ length: 100 }, () => mount({ $remote: { paths: ["a"] }, a: "" }));
    at.clear();
    for (const close of closes.splice(0)) close(1006);
    await tick(6000);
    expect([...at.values()].reduce((a, b) => a + b)).toBe(100);
    expect(Math.max(...at.values())).toBeLessThanOrEqual(30); // (約 15; 5.5.0: 100)
    for (const p of pages) p.leave();
  });
});
