import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Storage } from "../src/components/Storage";
import { registerComponents } from "../src/registerComponents";

// 5.0: 要素のキーは `storage-key`（プロパティは storageKey）だけ（docs/migration-v5.md#storage-key、docs/v5-direction-2026-11.md
// §3.1 の 8、2026-11-28 の著者の決定）。`key` は読まないので、渡されたままのページは何も読み込まず、何も保存しない —
// 要素ごとに 1 回 [wcs/storage-key-removed] で言う。4.34 はこれを [wcs/v5-migration] で予告した。
registerComponents();

describe("<wcs-storage> の key は 5.0 で外れた", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  const told = (): string[] => warn.mock.calls.map((c) => String(c[0])).filter((w) => w.includes("[wcs/storage-key-removed]"));
  const text = (key: string, kept: string): string =>
    `[@wcstack/storage] [wcs/storage-key-removed] <wcs-storage key="${key}">: since 5.0 the key is storage-key only (property storageKey), and key is not read. ${kept} Write storage-key="${key}" (docs/migration-v5.md#storage-key).`;
  const NONE = "This element has no key: nothing is loaded and nothing is saved.";

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("key は宣言にも監視する属性にも無く、読むと undefined", () => {
    expect(Storage.wcBindable.inputs!.map((i) => i.name)).not.toContain("key");
    expect(Storage.observedAttributes).toEqual(["storage-key", "type", "json"]);
    const el = document.createElement("wcs-storage") as Storage;
    el.setAttribute("key", "cart");
    expect(el.key).toBeUndefined();
    expect(el.storageKey).toBe("");
  });

  it("key 属性だけの要素は、保存値を読み込まず、保存もせず、つながったときに要素ごとに 1 回言う", () => {
    localStorage.setItem("cart", '{"n":1}');
    document.body.innerHTML = `<wcs-storage key="cart"></wcs-storage><wcs-storage key="prefs"></wcs-storage>`;
    const el = document.querySelector("wcs-storage") as Storage;
    expect(told()).toEqual([text("cart", NONE), text("prefs", NONE)]);
    expect(el.value).toBeUndefined();
    el.value = { n: 2 };
    expect(localStorage.getItem("cart")).toBe('{"n":1}');
    expect(el.error).toEqual({ operation: "save", message: "key is required." });
    // 入れ直しても、後から key を書いても、もう言わない
    document.body.removeChild(el);
    document.body.appendChild(el);
    (el as any).key = "again";
    expect(told()).toHaveLength(2);
  });

  it("key プロパティへの代入は、何も設定せず、言う（4.5 までの React / Vue の回避策の形）", () => {
    localStorage.setItem("cart", '{"n":1}');
    const el = document.createElement("wcs-storage") as Storage;
    document.body.appendChild(el);
    (el as any).key = "cart";
    expect(told()).toEqual([text("cart", NONE)]);
    expect(el.hasAttribute("key")).toBe(false);
    expect(el.storageKey).toBe("");
    expect(el.value).toBeUndefined();
  });

  it("定義の前に代入された key（要素自身のプロパティ）も、つながったときに言う", () => {
    const el = document.createElement("wcs-storage") as Storage;
    // アップグレードの前の代入: 要素自身のプロパティになり、アクセサを覆う
    Object.defineProperty(el, "key", { value: "cart", writable: true, configurable: true, enumerable: true });
    document.body.appendChild(el);
    expect(told()).toEqual([text("cart", NONE)]);
    expect(el.storageKey).toBe("");
  });

  it("storage-key と違う key があれば、使うほうのキーを言う。同じ値なら（古い版のために両方書いた形）言わない", () => {
    localStorage.setItem("new", '"N"');
    localStorage.setItem("old", '"O"');
    document.body.innerHTML = `<wcs-storage key="old" storage-key="new"></wcs-storage><wcs-storage key="same" storage-key="same"></wcs-storage>`;
    expect(told()).toEqual([text("old", 'This element keeps its value under "new" (4.x took the key).')]);
    expect((document.querySelector("wcs-storage") as Storage).value).toBe("N");
  });

  it("空の key・null・undefined、storage-key だけの要素には言わない", () => {
    document.body.innerHTML = `<wcs-storage key=""></wcs-storage><wcs-storage storage-key="cart"></wcs-storage>`;
    const [empty, named] = [...document.querySelectorAll("wcs-storage")] as any[];
    empty.key = null;
    empty.key = undefined;
    empty.key = "";
    named.key = "cart";
    expect(told()).toEqual([]);
  });
});
