import { describe, it, expect, vi, afterEach } from "vitest";
import { FUNCTIONS, str, toBool } from "../src/functions";
import { parseFormat } from "../src/format";
import { markdown } from "../src/markdown";
import { segments, toPath } from "../src/paths";
import { matches } from "../src/regex";

const run = (name: string, args: object, lang = "en-US") => FUNCTIONS[name].run(args, lang);

describe("パス", () => {
  it("JSON Pointer を state のパスにする", () => {
    expect(toPath("/user/name", "d.items.*")).toBe("d.user.name");
    expect(toPath("name", "d.items.*")).toBe("d.items.*.name");
    expect(toPath("/", "d")).toBe("d");
    expect(segments("/a~01")).toEqual(["a~1"]);
  });
  it.each(["/a.b", "/a/*", "/$x", "/a b", "/__proto__/x", "/constructor", "/a~1b;c"])("state のパスにできないキーを断る: %s", (p) => {
    expect(() => segments(p)).toThrow(/cannot be used in a path/);
  });
});

describe("正規表現", () => {
  it.each([
    ["^[a-z]+@[a-z]+\\.com$", "a@b.com", true], ["^(?=.*\\d).{8,}$", "abcdefg1", true], ["^(?:foo|bar|baz){1,5}$", "foobar", true],
    ["^\\d{3}-\\d{4}$", "123-4567", true], ["^[^\\]a]+$", "a", false], ["x", "y".repeat(5000), false], ["^a{2}b?$", "aab", true], ["^a{1,}$", "aaa", true], ["", "", true],
  ])("%s を %s に当てる", (p, v, ok) => { expect(matches(p, v)).toBe(ok); });
  it.each(["(a+)+$", "(a?){1000}a{1000}", "(a|ab)*c", "^" + "a?".repeat(40) + "$", ".*a.*b.*c"])("長くかかりうるものは当てる前に断る: %s", (p) => {
    const t = performance.now();
    expect(() => matches(p, "a".repeat(2000))).toThrow(/too long/);
    expect(performance.now() - t).toBeLessThan(200);
  });
  it.each(["(\\w)\\1", "(?<=a)b", "(?<n>a)", "\\p{L}"])("方言にない書き方を断る: %s", (p) => { expect(() => matches(p, "ab")).toThrow(/The pattern uses/); });
  it("壊れたもの、長すぎるものを断る", () => {
    expect(() => matches("(", "a")).toThrow();
    expect(() => matches("a".repeat(257), "a")).toThrow(/longer/);
  });
});

describe("関数", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("文字列と真偽への変換は仕様のとおり", () => {
    expect([null, undefined, 1, true, { a: 1 }, ["x"]].map(str)).toEqual(["", "", "1", "true", '{"a":1}', '["x"]']);
    expect([true, "TRUE", "hello", "", 0, 2, null, { valid: true }, { valid: false }, {}, []].map(toBool)).toEqual([true, true, false, false, false, true, false, true, false, false, false]);
  });
  it("検査", () => {
    const ok = (name: string, args: object) => (run(name, args) as any).valid;
    expect([null, "", [], "a", 0].map((value) => ok("required", { value }))).toEqual([false, false, false, true, true]);
    expect(ok("regex", { value: "ab", pattern: "^a" })).toBe(true);
    expect([ok("length", { value: "abc", min: 2 }), ok("length", { value: ["a"], max: 0 }), ok("length", { value: 5, min: 1 })]).toEqual([true, false, false]);
    expect([ok("numeric", { value: "5", min: 1, max: 9 }), ok("numeric", { value: "" }), ok("numeric", { value: null }), ok("numeric", { value: 10, max: 9 }), ok("numeric", { value: 1 })]).toEqual([true, false, false, false, true]);
    expect(["a@b.co", "a@b", "a b@c.d"].map((value) => ok("email", { value }))).toEqual([true, false, false]);
    expect([run("and", { values: [true, "false"] }), run("or", { values: [false, { valid: true }] }), run("not", { value: 0 })]).toEqual([false, true, true]);
  });
  it("数", () => {
    expect(run("formatNumber", { value: 1234.5 })).toBe("1,234.5");
    expect(run("formatNumber", { value: "1234.5", decimals: 2, grouping: false })).toBe("1234.50");
    expect([null, "", "x"].map((value) => run("formatNumber", { value }))).toEqual(["", "", ""]);
    expect(run("formatCurrency", { value: 1200, currency: "JPY" }, "ja-JP")).toMatch(/1,200/);
  });
  it("日付は頁の言語で、頁の時刻で書く", () => {
    const f = (value: unknown, format: string, lang?: string) => run("formatDate", { value, format }, lang);
    expect(f("2027-01-02T15:04:05", "yyyy yy MMMM MMM MM M EEEE E dd d HH H hh h mm ss a")).toBe("2027 27 January Jan 01 1 Saturday Sat 02 2 15 15 03 3 04 05 PM");
    expect(f("2027-01-02", "d MMM")).toBe("2 Jan");
    expect(f("2027-01-02T00:00:00", "MMMM d'日' (EEEE) 'o''clock' ''h", "ja")).toBe("1月 2日 (土曜日) o'clock '12");
    expect(f("09:30", "H:mm")).toBe("9:30");
    expect([null, "nothing", ""].map((v) => f(v, "d"))).toEqual(["", "", ""]);
  });
  it("複数形", () => {
    const f = (value: unknown, more = {}) => run("pluralize", { value, one: "item", other: "items", ...more });
    expect([f(1), f(2), f(0), f(0, { zero: "none" }), f("x"), run("pluralize", { value: 1, other: "o" })]).toEqual(["item", "items", "items", "none", "items", "o"]);
  });
  it("formatString の値がほかから来るとき", () => { expect(run("formatString", { value: 3 })).toBe("3"); });
  it("openUrl は http(s) だけを開く", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    for (const url of ["https://a.example/", "javascript:alert(1)", null]) run("openUrl", { url });
    expect(open.mock.calls).toEqual([["https://a.example/", "_blank", "noopener"]]);
  });
});

describe("formatString の文", () => {
  it("パス、呼び出し、入れ子、逃がした ${ を読む", () => {
    expect(parseFormat("Hi ${/name}, \\${x} ${ formatDate(value: ${/now}, format:'d \\'x\\' MMM') }!")).toEqual([
      "Hi ", { "@path": "/name" }, ", ${x} ", { "@call": "formatDate", args: { value: { "@path": "/now" }, format: "d 'x' MMM" } }, "!",
    ]);
    expect(parseFormat('${f(a:1, b:-2.5, c:true, d:false, e:null, g:"q", h:name)}${g()}')).toEqual([
      { "@call": "f", args: { a: 1, b: -2.5, c: true, d: false, e: null, g: "q", h: { "@path": "name" } } }, { "@call": "g", args: {} },
    ]);
    expect(parseFormat("plain")).toEqual(["plain"]);
    expect(parseFormat("")).toEqual([]);
  });
  it.each(["${/a", "${f(a:1}", "${f(a", "${f(a:'x)}", "${'x\\", "${f(a:1", "${${/a}"])("閉じていないものを断る: %s", (s) => { expect(() => parseFormat(s)).toThrow(/missing|not closed/); });
});

describe("Markdown", () => {
  it("見出し、段落、一覧、強調、コード、リンク", () => {
    expect(markdown("# A\ntext **b** *i* `c`\nmore\n\n- x\n- y\n1. one\n\nend [l](https://a.example/?a=1&b=2)")).toBe(
      "<h1>A</h1><p>text <strong>b</strong> <em>i</em> <code>c</code>\nmore</p><ul><li>x</li><li>y</li></ul><ol><li>one</li></ol>"
      + '<p>end <a href="https://a.example/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">l</a></p>');
    expect(markdown("- a\ntext\n# h")).toBe("<ul><li>a</li></ul><p>text</p><h1>h</h1>");
  });
  it("HTML と、http(s) でないリンクは文字のまま", () => {
    expect(markdown('<b onclick="x">[a](javascript:alert(1))')).toBe('<p>&lt;b onclick=&quot;x&quot;&gt;[a](javascript:alert(1))</p>');
    expect(markdown('[a](https://x/"onclick=1)')).toBe('<p><a href="https://x/&quot;onclick=1" target="_blank" rel="noopener noreferrer">a</a></p>');
  });
  it("長い文字列でも時間はかからない", () => {
    const t = performance.now();
    for (const s of ["[".repeat(20000), "*a".repeat(20000), "`".repeat(20000), "- ".repeat(20000)]) markdown(s);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
