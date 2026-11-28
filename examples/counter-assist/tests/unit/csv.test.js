import { describe, it, expect } from "vitest";
import { CsvParser, parseCsv, detectEncoding, decoderFor } from "../../public/js/import/csv.js";
import { encodeSjis } from "../../scripts/sjis-encode.js";
import { generateRows, rowsToCsvText, HEADER } from "../../scripts/make-csv.js";

const tricky = [
  "受付番号,備考",
  'A1,"カンマ, 入り"',
  'A2,"改行\r\nあり"',
  'A3,"引用符 ""二重"" あり"',
  'A4,""',
  "A5,ふつう",
  'A6,"改行\nLFだけ, と ""引用"""',
].join("\r\n");

const expected = [
  ["受付番号", "備考"],
  ["A1", "カンマ, 入り"],
  ["A2", "改行\r\nあり"],
  ["A3", '引用符 "二重" あり'],
  ["A4", ""],
  ["A5", "ふつう"],
  ["A6", '改行\nLFだけ, と "引用"'],
];

function parseInChunks(text, size) {
  const rows = [];
  const p = new CsvParser((f) => rows.push(f));
  for (let i = 0; i < text.length; i += size) p.push(text.slice(i, i + size));
  return { rows, end: p.end() };
}

describe("CsvParser", () => {
  it("handles quotes, commas, doubled quotes and newlines in fields", () => {
    expect(parseCsv(tricky).rows).toEqual(expected);
  });

  it("gives the same records whatever the chunk boundaries (every split position, 1–7 chars)", () => {
    for (const size of [1, 2, 3, 5, 7]) expect(parseInChunks(tricky, size).rows).toEqual(expected);
    for (let cut = 1; cut < tricky.length; cut++) {
      const rows = [];
      const p = new CsvParser((f) => rows.push(f));
      p.push(tricky.slice(0, cut));
      p.push(tricky.slice(cut));
      p.end();
      expect(rows, `cut at ${cut}`).toEqual(expected);
    }
  });

  it("numbers records from 1 (the header) and skips blank lines", () => {
    const nos = [];
    const p = new CsvParser((f, no) => nos.push(no));
    p.push("h\r\n\r\na\r\nb\r\n");
    p.end();
    expect(nos).toEqual([1, 2, 3]);
  });

  it("reports a field that never closes its quote", () => {
    const r = parseCsv('h,x\r\nA1,ok\r\nA2,"開いたまま\r\nA3,ok\r\n');
    expect(r.rows).toEqual([["h", "x"], ["A1", "ok"]]);
    expect(r.unterminatedQuote).toBe(3);
  });

  it("a last record without a newline is kept", () => {
    expect(parseCsv("a,b\r\n1,2").rows).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("encodings", () => {
  const text = rowsToCsvText(generateRows({ rows: 300, errors: 5, seed: 3, today: "2026-11-28" }));

  it("tells UTF-8 with a BOM, UTF-8 and Shift_JIS apart", () => {
    const utf8 = new TextEncoder().encode(text);
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
    const sjis = new Uint8Array(encodeSjis(text));
    expect(detectEncoding(bom.subarray(0, 4096))).toBe("utf-8-bom");
    expect(detectEncoding(utf8.subarray(0, 4096))).toBe("utf-8");
    expect(detectEncoding(sjis.subarray(0, 4096))).toBe("shift_jis");
  });

  it("a multi-byte character cut by the first chunk does not make UTF-8 look like Shift_JIS", () => {
    const utf8 = new TextEncoder().encode("受付番号,備考\r\nあいうえお");
    expect(detectEncoding(utf8.subarray(0, utf8.length - 1))).toBe("utf-8");
  });

  for (const enc of ["utf-8-bom", "utf-8", "shift_jis"]) {
    it(`reads the generated file in ${enc}, streamed in 1 KB chunks, to the same records`, () => {
      const bytes =
        enc === "shift_jis"
          ? new Uint8Array(encodeSjis(text))
          : enc === "utf-8-bom"
            ? new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)])
            : new TextEncoder().encode(text);
      const dec = decoderFor(detectEncoding(bytes.subarray(0, 1024)));
      const rows = [];
      const p = new CsvParser((f) => rows.push(f));
      for (let i = 0; i < bytes.length; i += 1024) p.push(dec.decode(bytes.subarray(i, i + 1024), { stream: true }));
      p.push(dec.decode());
      p.end();
      expect(rows[0]).toEqual(HEADER);
      expect(rows).toEqual(parseCsv(text).rows);
      expect(rows).toHaveLength(301);
      expect(rows.some((r) => r[10].includes("\n"))).toBe(true); // a 備考 with a newline survived
    });
  }
});
