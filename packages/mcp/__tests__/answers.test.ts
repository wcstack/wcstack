import { changesAnswer, stateAnswer, stateAnswerSince } from "../src/answers";
import type { StateChange, StateKey } from "../src/host";

const KEYS: StateKey[] = [
  { key: "name", kind: "data", type: "string", value: "ann" },
  { key: "nothing", kind: "data", type: "null", value: null },
  { key: "later", kind: "data", type: "undefined" },
  { key: "rows", kind: "list", type: "array(40)" },
  { key: "tags", kind: "list", type: "array(1)", value: ["a"] },
  { key: "total", kind: "getter", type: "number", value: 3, settable: true },
  { key: "page.url", kind: "getter", type: "undefined" },
  { key: "rows.*.sum", kind: "getter", settable: true },
  { key: "broken", kind: "getter", error: "no" },
  { key: "save", kind: "method", signature: "async save()" },
  { key: "bound", kind: "method" },
];

describe("stateAnswer", () => {
  it("種類ごとに、名前と値を一度ずつ書く。空の部分はない", () => {
    expect(stateAnswer(KEYS)).toEqual({
      data: { name: "ann", nothing: null, tags: ["a"] },
      getters: { total: 3 },
      rowGetters: ["rows.*.sum"],
      settable: ["total", "rows.*.sum"],
      methods: ["async save()", "bound()"],
      notShown: { later: "undefined", rows: "array(40)", "page.url": "getter, undefined" },
      errors: { broken: "no" },
    });
    expect(stateAnswer([])).toEqual({});
    // どのキーも、どこかに一度はある
    const text = JSON.stringify(stateAnswer(KEYS));
    for (const { key } of KEYS) expect(text).toContain(key);
  });

  it("__proto__ という名前のキーも、ただの名前", () => {
    expect(JSON.stringify(stateAnswer([{ key: "__proto__", kind: "data", type: "number", value: 1 }]))).toBe(`{"data":{"__proto__":1}}`);
  });
});

describe("stateAnswerSince", () => {
  const many: StateKey[] = Array.from({ length: 30 }, (_, i) => ({ key: `key${i}`, kind: "data", type: "number", value: i }));

  it("違うもの、なくなったもの、残りの数を言う", () => {
    const now: StateKey[] = [...many.slice(1), { key: "key0", kind: "data", type: "string", value: "0" }, { key: "added", kind: "method", signature: "added(x)" }];
    expect(stateAnswerSince([...many, { key: "lost", kind: "data", type: "null", value: null }], now)).toEqual({
      data: { key0: "0" }, methods: ["added(x)"], gone: ["lost"], asBefore: expect.stringMatching(/^29 more key\(s\) /),
    });
  });

  it("全部書くほうが短ければ、全部書く", () => {
    expect(stateAnswerSince(many.slice(0, 2), many.slice(0, 2))).toEqual({ data: { key0: 0, key1: 1 } });
    const other = many.map((key) => ({ ...key, value: "new" }));
    expect(stateAnswerSince(many, other)).toEqual(stateAnswer(other));
  });
});

describe("stateAnswerSince の長い値", () => {
  it("種類が同じでも、中身が違えば notShown に出る", () => {
    const many: StateKey[] = Array.from({ length: 30 }, (_, i) => ({ key: `key${i}`, kind: "data", type: "object", digest: `d${i}` }));
    const now = many.map((key, i) => (i === 3 ? { ...key, digest: "other" } : key));
    expect(stateAnswerSince(many, now)).toEqual({ notShown: { key3: "object" }, asBefore: expect.stringMatching(/^29 more/) });
  });
});

describe("stateAnswerSince の settable", () => {
  const many: StateKey[] = Array.from({ length: 30 }, (_, i) => ({ key: `key${i}`, kind: "getter", type: "number", value: i, settable: true }));
  const changed = (key: Partial<StateKey>): StateKey[] => many.map((one, i) => (i === 0 ? { ...one, ...key } : one));

  it("値が変わっただけの getter は、書き込めるとは改めて言わない(ほかが書き込めなくなったように読める)", () => {
    expect(stateAnswerSince(many, changed({ value: "new" }))).toEqual({ getters: { key0: "new" }, asBefore: expect.any(String) });
    expect(stateAnswerSince(many, [...many, { key: "more", kind: "getter", type: "number", value: 1, settable: true }])).toEqual({ getters: { more: 1 }, settable: ["more"], asBefore: expect.any(String) });
    // 書き込めなくなったものがあれば、全部書く
    const now = changed({ settable: undefined });
    expect(stateAnswerSince(many, now)).toEqual(stateAnswer(now));
  });
});

describe("changesAnswer", () => {
  it("書かれたものとそうでないものを分け、行のパスには番号を付ける", () => {
    const changes: StateChange[] = [
      { path: "groups.*.items.*.done", indexes: [0, 2], value: true },
      { path: "groups.*.items.*.done", indexes: [1, 0], value: false },
      { path: "query", value: null },
      { path: "rows", type: "array(40)" },
      { path: "left", value: 2, written: false },
      { path: "shown", type: "array(40)", written: false },
      { path: "broken", error: "no", written: false },
    ];
    expect(changesAnswer(changes)).toEqual({
      written: { "groups.*.items.*.done [0,2]": true, "groups.*.items.*.done [1,0]": false, query: null },
      unwritten: { left: 2 },
      notShown: { rows: "array(40)", shown: "unwritten, array(40)" },
      errors: { broken: "no" },
    });
    expect(changesAnswer([])).toEqual({});
  });
});
