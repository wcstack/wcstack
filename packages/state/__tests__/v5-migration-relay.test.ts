/**
 * v5-migration-relay.test.ts — 後付け v5-migration を入れた時点のこと。4.34 は、前のページが送ったフォームの予告を
 * 次の読み込みで言った（送信でページが読み直されると、コンソールは消えるので sessionStorage に残した）。5.0 はその
 * フォームを送らないので（submit-default.test.ts）、その予告も記録も無い。文書の無い所（サーバー）でも入れられる。
 * 入れるたびに別のモジュールを使う（1 回の記録もフックも、モジュールのもの）。
 */
import { describe, it, expect, afterEach, vi } from "vitest";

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
  afterEach(() => vi.unstubAllGlobals());

  it("4.34 のページが残した送信の記録があっても、何も言わず、読みもしない（5.0 はそのフォームを送らない）", async () => {
    sessionStorage.setItem(KEY, `<form data-wcs="onsubmit: save">`);
    try {
      expect(await install()).toEqual([]);
      expect(sessionStorage.getItem(KEY)).toBe(`<form data-wcs="onsubmit: save">`);
    } finally {
      sessionStorage.clear();
    }
  });

  it("文書も保存場所も無い所（サーバー）でも入る", async () => {
    vi.stubGlobal("sessionStorage", undefined);
    vi.stubGlobal("document", undefined);
    expect(await install()).toEqual([]);
  });
});
