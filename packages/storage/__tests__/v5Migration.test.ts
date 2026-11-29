import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// 5.0 で <wcs-storage> について変わることの予告（4.34。docs/migration-v5.md#storage-key）: `key` は `storage-key` だけになる。
// ページにつき 1 回（モジュールの中に覚える）なので、テストごとに別のモジュールを使う。保存値の最初の同期の予告は
// @wcstack/state の後付けが出す（state は要素が定義されるまで書かないので、両方の値が見えるのはそこ）。

let seq = 0;

/** A fresh copy of the element's module (its once-only notices start over), under a tag of its own. */
async function fresh(): Promise<string> {
  vi.resetModules();
  const { Storage } = await import("../src/components/Storage");
  const tag = `wcs-storage-v5-${seq++}`;
  customElements.define(tag, class extends Storage {});
  return tag;
}

describe("5.0 の予告（wcs/v5-migration）", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  const notices = (): string[] => warn.mock.calls.map((c) => String(c[0])).filter((w) => w.includes("[wcs/v5-migration]"));

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = "";
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    document.body.innerHTML = "";
  });

  describe("key は storage-key だけになる", () => {
    it("key を書いた要素がつながると、storage-key の書き方をページにつき 1 回言う", async () => {
      const tag = await fresh();
      document.body.innerHTML = `<${tag} key="cart"></${tag}><${tag} key="prefs"></${tag}>`;
      expect(notices()).toEqual([
        `[@wcstack/storage] [wcs/v5-migration] <wcs-storage key="cart">: 5.0 takes the key as storage-key only (property storageKey) — React and Vue keep key for themselves. Write storage-key="cart" (docs/migration-v5.md#storage-key).`,
      ]);
    });

    it("storage-key だけの要素には言わない。つながった後に key を足すと言う", async () => {
      const tag = await fresh();
      document.body.innerHTML = `<${tag} storage-key="cart"></${tag}>`;
      expect(notices()).toEqual([]);
      (document.querySelector(tag) as any).key = "later";
      expect(notices().length).toBe(1);
      expect(notices()[0]).toContain(`key="later"`);
    });
  });
});
