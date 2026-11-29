/**
 * v5-migration-relay.test.ts — 後付け v5-migration を入れた時点のこと（4.34）: 前のページが送ったフォームの予告を
 * 次の読み込みで言う（送信でページが読み直されると、コンソールは消える）。ウィンドウも保存場所も無い所（サーバー、
 * 保存を拒むフレーム）でも入れられる。入れるたびに別のモジュールを使う（1 回の記録もフックも、モジュールのもの）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const KEY = "wcs:v5-migration:submit";

async function install(): Promise<string[]> {
  vi.resetModules();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { v5Migration } = await import("../src/features/v5-migration");
    v5Migration.install();
    return warn.mock.calls.map((c) => String(c[0]));
  } finally {
    warn.mockRestore();
  }
}

describe("v5-migration を入れた時点", () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("前のページが送ったフォームがあれば、その予告を言って記録を消す", async () => {
    sessionStorage.setItem(KEY, `<form data-wcs="onsubmit: save">`);
    const told = await install();
    expect(told.length).toBe(1);
    expect(told[0]).toContain(`[wcs/v5-migration] <form data-wcs="onsubmit: save">: nothing prevented the submission`);
    expect(told[0]).toContain("(docs/migration-v5.md#submit-default)");
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("何も無ければ何も言わない", async () => {
    expect(await install()).toEqual([]);
  });

  it("保存場所が読めないフレームでも入る", async () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    try {
      expect(await install()).toEqual([]);
    } finally {
      get.mockRestore();
    }
  });

  it("ウィンドウも文書も保存場所も無い所（サーバー）でも入る", async () => {
    vi.stubGlobal("sessionStorage", undefined);
    vi.stubGlobal("addEventListener", undefined);
    vi.stubGlobal("document", undefined);
    expect(await install()).toEqual([]);
  });
});
