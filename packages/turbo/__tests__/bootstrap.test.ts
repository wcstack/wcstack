import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => { vi.resetModules(); document.head.innerHTML = ""; });
afterEach(() => vi.restoreAllMocks());

it("auto は 1 度だけ耳を付ける", async () => {
  const add = vi.spyOn(document, "addEventListener").mockImplementation(() => {});
  document.body.innerHTML = "<!--wcs-iffy--><p></p>";
  await import("../src/auto");
  const n = add.mock.calls.length;
  expect(n).toBe(8);
  (await import("../src/exports")).bootstrapTurbo();
  expect(add.mock.calls.length).toBe(n);
  expect(document.querySelector("meta")).toBeNull();
});

it("ページが束縛された後に読み込まれたら、知らせて、Turbo の写しを使わせない", async () => {
  vi.spyOn(document, "addEventListener").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  document.body.innerHTML = "<ul><!--wcs-for--></ul>";
  (await import("../src/exports")).bootstrapTurbo();
  expect(warn.mock.calls[0][0]).toContain("Put this script before");
  expect(document.querySelector("meta")!.content).toBe("no-cache");
});
