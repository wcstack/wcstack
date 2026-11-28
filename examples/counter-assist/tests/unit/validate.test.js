import { describe, it, expect } from "vitest";
import { BIT, prepareMasters, checkRow, settingsContext, settingsBits, classify, reasonsOf, parseDate, isPhone } from "../../public/js/import/validate.js";

const masters = prepareMasters(
  [{ code: "01", name: "中央" }, { code: "02", name: "北町" }],
  [{ code: "K001", name: "タンス", category: "家具", fee: 1200 }, { code: "K002", name: "布団", category: "寝具", fee: 300 }],
);
const good = ["R26-1", "2026-11-20", "2026-12-01", "01", "みどり市中央1", "山田 太郎", "090-1234-5678", "K001", "2", "2400", ""];
const row = (patch) => good.map((v, i) => (i in patch ? patch[i] : v));

describe("checkRow (what does not depend on the settings)", () => {
  it("a good row has no bits", () => {
    expect(checkRow(good, masters, new Map(), 2).bits).toBe(0);
  });
  const cases = [
    ["unknown 地区", { 3: "99" }, BIT.DISTRICT],
    ["unknown 品目", { 7: "X1" }, BIT.ITEM],
    ["手数料 not fee × 数量", { 9: "1200" }, BIT.FEE],
    ["手数料 not a number", { 9: "abc" }, BIT.FEE],
    ["数量 zero", { 8: "0" }, BIT.QTY],
    ["受付日 not a date", { 1: "2026-13-45" }, BIT.RECV_DATE],
    ["予約日 not a date", { 2: "あした" }, BIT.RESERVE_DATE],
    ["電話 not a phone number", { 6: "電話なし" }, BIT.PHONE],
    ["no 受付番号", { 0: "" }, BIT.NO_RECEIPT],
  ];
  for (const [name, patch, bit] of cases) {
    it(name, () => expect(checkRow(row(patch), masters, new Map(), 2).bits & bit).toBe(bit));
  }
  it("a 受付番号 that appeared before in the file, with the first row", () => {
    const seen = new Map();
    checkRow(good, masters, seen, 2);
    const r = checkRow(good, masters, seen, 9);
    expect(r.bits & BIT.DUP).toBe(BIT.DUP);
    expect(r.dupOf).toBe(2);
    expect(reasonsOf(r.bits, r.dupOf)).toContain("2行目と同じ");
  });
  it("too few columns", () => {
    expect(checkRow(good.slice(0, 5), masters, new Map(), 2).bits & BIT.COLUMNS).toBe(BIT.COLUMNS);
  });
});

describe("settings (年度, a past 予約日)", () => {
  const ctx = settingsContext({ year: 2026, pastPolicy: "error", today: "2026-11-28" });
  it("dates outside the 年度 are errors", () => {
    const ctx = settingsContext({ year: 2026, pastPolicy: "error", today: "2000-01-01" });
    expect(settingsBits(20260331, 20260401, ctx)).toBe(BIT.RECV_OUT);
    expect(settingsBits(20260401, 20270401, ctx)).toBe(BIT.RESERVE_OUT);
    expect(settingsBits(20270331, 20270331, ctx)).toBe(0);
  });
  it("a 予約日 before today is an error or a warning, by the setting", () => {
    const bits = settingsBits(20261120, 20261127, ctx);
    expect(bits).toBe(BIT.PAST);
    expect(classify(bits, ctx)).toEqual({ errorBits: BIT.PAST, warningBits: 0 });
    const warn = settingsContext({ year: 2026, pastPolicy: "warning", today: "2026-11-28" });
    expect(classify(bits, warn)).toEqual({ errorBits: 0, warningBits: BIT.PAST });
  });
  it("another 年度 makes this year's rows errors", () => {
    const ctx25 = settingsContext({ year: 2025, pastPolicy: "warning", today: "2026-11-28" });
    expect(settingsBits(20261120, 20261201, ctx25)).toBe(BIT.RECV_OUT | BIT.RESERVE_OUT);
  });
});

describe("parsers", () => {
  it("dates", () => {
    expect(parseDate("2026-02-29")).toBe(0);
    expect(parseDate("2028-02-29")).toBe(20280229);
    expect(parseDate("2026/4/1")).toBe(20260401);
  });
  it("phones", () => {
    expect(isPhone("090-1234-5678")).toBe(true);
    expect(isPhone("042-123-4567")).toBe(true);
    expect(isPhone("0421234567")).toBe(false);
    expect(isPhone("090-12-345")).toBe(false);
  });
});
