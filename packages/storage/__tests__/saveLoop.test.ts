import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { StorageCore } from "../src/core/StorageCore";

/**
 * 2 つのタブが、互いの保存に違う内容で応え続けて止まらない形（issue #963）。要素は、応えが間を空けずに 100 回続いたら、
 * 応えの保存をやめて知らせる。応えとみなすのは、届いたタスクの中の保存と、前の応えと同じ文字列の保存だけ。
 *
 * もう一方のタブは `other`（保存された文字列を受け取り、次に保存する文字列を返す）で表す。時計とタスクの終わりは手で進める。
 * 実際の 2 つのタブは e2e/tests/storage-save-loop.spec.ts。
 */
const KEY = "k";
let clock = 0;
let ends: (() => void)[] = [];
let core: StorageCore;
let warn: ReturnType<typeof vi.spyOn>;

class Channel {
  port1: { onmessage: (() => void) | null; close: () => void } = { onmessage: null, close: () => {} };
  port2 = { postMessage: () => { ends.push(() => this.port1.onmessage?.()); } };
}
const endTask = (): void => { const all = ends; ends = []; for (const end of all) end(); };
const settle = async (): Promise<void> => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const stored = (): string | null => localStorage.getItem(KEY);

/** もう一方のタブが保存した: storage イベントが届き、受けた側が動き、そのタスクが終わる。 */
async function arrive(text: string | null, late?: () => void): Promise<void> {
  if (text === null) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, text);
  window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: text }));
  await settle();
  endTask();
  late?.();
}
/** 違う文字列が保存される限り、もう一方のタブが応える。何回届いたかを返す（`most` で打ち切る）。 */
async function exchange(other: (text: string | null, n: number) => string | null, { gap = 1, most = 400, late }: { gap?: number; most?: number; late?: () => void } = {}): Promise<number> {
  let n = 0;
  let text = other(stored(), n);
  while (n < most) {
    n++;
    clock += gap;
    await arrive(text, late);
    if (stored() === text) break;
    text = other(stored(), n);
  }
  return n;
}
/** 届いた値を state に取り込み、自分の形を保存し直すページ（マイクロタスクで当てる）。 */
const answer = (value: () => unknown): void => {
  core.addEventListener("wcs-storage:value-changed", () => {
    if (arriving) void Promise.resolve().then(() => core.save(value()));
  });
};
let arriving = true;

beforeEach(() => {
  clock = 10_000;
  ends = [];
  arriving = true;
  localStorage.clear();
  vi.stubGlobal("MessageChannel", Channel);
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  core = new StorageCore();
  core.key = KEY;
  core.startSync();
  // save() 自身の value-changed では応えない（state は自分の書き込みの戻りを受けない）
  const save = core.save.bind(core);
  core.save = (v: unknown) => { arriving = false; try { save(v); } finally { arriving = true; } };
});
afterEach(() => {
  core.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("止まらない応えを止める（#963）", () => {
  const shapes: [string, () => unknown, (text: string | null, n: number) => string | null][] = [
    ["2 つの形（配備の前と後）", () => ({ name: "Ada" }), () => '{"first":"Ada"}'],
    ["キーの順だけ違う", () => ({ a: 1, b: 1 }), () => '{"b":1,"a":1}'],
    ["毎回違う文字列（乱数や時刻を入れる getter）", () => ({ n: 1, at: clock }), (_t, n) => `{"n":1,"at":"${n}"}`],
    ["文字列", () => "mine", () => "theirs"],
    ["片方が消す", () => null, () => '{"a":1}'],
    ["3 つのタブ（別のタブの形が交互に届く）", () => ({ a: 1 }), (_t, n) => (n % 2 ? '{"b":1}' : '{"c":1}')],
  ];
  it.each(shapes)("%s: 100 回で応えの保存をやめ、error と警告で知らせる", async (_name, mine, other) => {
    answer(mine);
    const arrived = await exchange(other);
    expect(arrived).toBe(101);
    expect(stored()).toBe(other(null, 100)); // もう一方が保存したものが残る
    expect(core.error).toEqual({ operation: "save", message: 'Not saved: another tab keeps replacing what this one saves under "k".' });
    expect(core.errorInfo).toEqual({ code: "save-loop", phase: "execute", recoverable: false, message: core.error.message });
    expect(core.loading).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("[wcs/storage-save-loop]");
  });

  it("タスクが分かれるページ（React など、次のフレームに当てる場合）も、同じ文字列を返し続けるなら止まる", async () => {
    const arrived = await exchange(() => '{"b":1}', { late: () => { clock += 16; core.save({ a: 1 }); } });
    expect(arrived).toBe(102); // 1 回目は、前の応えが無い
    expect(core.errorInfo?.code).toBe("save-loop");
  });

  it("1 つの応えの中で 2 度保存しても、1 回と数える", async () => {
    answer(() => { core.save({ a: 0 }); return { a: 1 }; });
    expect(await exchange(() => '{"b":1}')).toBe(101);
  });

  it("止めた後: ページが変えたものは保存し、それへの応えには応えない。警告は 1 回だけ", async () => {
    let mine: unknown = { a: 1 };
    answer(() => mine);
    await exchange(() => '{"b":1}');
    clock += 5_000;
    mine = { a: 2 };
    core.save(mine);
    expect([stored(), core.error, core.errorInfo]).toEqual(['{"a":2}', null, null]);
    expect(await exchange(() => '{"b":2}')).toBe(1);
    expect([stored(), core.errorInfo?.code]).toEqual(['{"b":2}', "save-loop"]);
    expect(core.value).toEqual({ b: 2 });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("キーが変わったら、数え直す", async () => {
    answer(() => ({ a: 1 }));
    await exchange(() => '{"b":1}');
    core.key = KEY; // 同じキーを書いても、そのまま
    expect(await exchange(() => '{"b":2}')).toBe(1);
    core.key = "other";
    core.key = KEY;
    expect(await exchange(() => '{"b":1}')).toBe(101);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("正しいページは止めない", () => {
  it("同じ文字列で応えるページ（README の形）は、いくら続いても数えない", async () => {
    core.addEventListener("wcs-storage:value-changed", (e) => { if (arriving) core.save({ ...(e as CustomEvent).detail }); });
    for (let i = 0; i < 300; i++) { clock++; await arrive(`{"n":${i}}`); expect(stored()).toBe(`{"n":${i}}`); }
    expect([core.error, warn.mock.calls.length]).toEqual([null, 0]);
  });

  it("両方のタブが、タイマーで違う値を保存し続ける", async () => {
    let n = 0;
    const arrived = await exchange((_t, i) => `{"b":${i}}`, { gap: 20, most: 300, late: () => { clock += 5; core.save({ a: n++ }); } });
    expect(arrived).toBe(300);
    expect([stored(), core.error, warn.mock.calls.length]).toEqual(['{"a":299}', null, 0]);
  });

  it("間が空く応え（人の操作のたびに 1 往復するなど）は、続いたと数えない", async () => {
    answer(() => ({ a: 1 }));
    expect(await exchange(() => '{"b":1}', { gap: 250, most: 300 })).toBe(300);
    expect([core.error, warn.mock.calls.length]).toEqual([null, 0]);
  });

  it("届いてからしばらく後の、前の応えと同じ値の保存は、応えではない", async () => {
    expect(await exchange(() => '{"b":1}', { most: 300, late: () => { clock += 250; core.save({ a: 1 }); } })).toBe(300);
    expect(core.error).toBeNull();
  });

  it("互いの内容を合わせるページは、落ち着くまで応えてよい", async () => {
    const all: Record<string, number> = { me: 1 };
    core.addEventListener("wcs-storage:value-changed", (e) => { if (arriving) { Object.assign(all, (e as CustomEvent).detail); core.save(all); } });
    for (let i = 0; i < 30; i++) { clock++; await arrive(`{"tab${i}":1}`); } // 30 のタブが同時に開き、それぞれ自分の分だけを保存した
    expect(Object.keys(JSON.parse(stored()!))).toHaveLength(31);
    expect(core.error).toBeNull();
  });
});
