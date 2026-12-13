import { formatMessage, MAX_MESSAGE_CHARS, shorten, tapConsole } from "../src/consoleTap";

describe("tapConsole", () => {
  it("全レベルを保持し、forward に流し、take で空になる", () => {
    const forwarded: string[] = [];
    const tap = tapConsole((line) => forwarded.push(line));
    try {
      console.log("a", 1);
      console.info("b");
      console.debug("c");
      console.warn("d %s", "e");
      console.error(new Error("boom").message);
      expect(tap.take()).toEqual([
        { level: "log", text: "a 1" },
        { level: "info", text: "b" },
        { level: "debug", text: "c" },
        { level: "warn", text: "d e" },
        { level: "error", text: "boom" },
      ]);
      expect(forwarded).toEqual(["[log] a 1", "[info] b", "[debug] c", "[warn] d e", "[error] boom"]);
      expect(tap.take()).toEqual([]);
    } finally {
      tap.restore();
    }
  });

  it("連続する同じメッセージは count にまとめる", () => {
    const tap = tapConsole(() => undefined);
    try {
      console.warn("same");
      console.warn("same");
      console.warn("same");
      console.warn("other");
      console.warn("same");
      expect(tap.take()).toEqual([
        { level: "warn", text: "same", count: 3 },
        { level: "warn", text: "other" },
        { level: "warn", text: "same" },
      ]);
    } finally {
      tap.restore();
    }
  });

  it("上限を超えた分は古い方から捨て、その数を伝える", () => {
    const tap = tapConsole(() => undefined, 2);
    try {
      console.log("1");
      console.log("2");
      console.log("3");
      console.log("4");
      expect(tap.take()).toEqual([
        { level: "warn", text: "2 earlier message(s) were dropped (the host keeps the last 2)." },
        { level: "log", text: "3" },
        { level: "log", text: "4" },
      ]);
      // 捨てた数も take で戻る
      console.log("5");
      expect(tap.take()).toEqual([{ level: "log", text: "5" }]);
    } finally {
      tap.restore();
    }
  });

  it("push はページが出力していないメッセージを足す", () => {
    const forwarded: string[] = [];
    const tap = tapConsole((line) => forwarded.push(line));
    try {
      tap.push("error", "caught outside a call");
      expect(tap.take()).toEqual([{ level: "error", text: "caught outside a call" }]);
      expect(forwarded).toEqual(["[error] caught outside a call"]);
    } finally {
      tap.restore();
    }
  });

  it("restore で console の元のメソッドに戻る", () => {
    const before = { log: console.log, error: console.error };
    const tap = tapConsole(() => undefined);
    expect(console.log).not.toBe(before.log);
    tap.restore();
    expect(console.log).toBe(before.log);
    expect(console.error).toBe(before.error);
  });
});

describe("formatMessage", () => {
  it("Error はメッセージにする(Error 以外の名前は付ける)", () => {
    expect(formatMessage(["failed:", new Error("[wcs/binding-path-missing] Did you mean \"title\"?")])).toBe(`failed: [wcs/binding-path-missing] Did you mean "title"?`);
    expect(formatMessage([new TypeError("x is not a function")])).toBe("TypeError: x is not a function");
  });

  it("要素は開始タグ、ほかのノードは種類で表す", () => {
    const element = {
      nodeType: 1,
      localName: "p",
      attributes: [{ name: "id", value: "typo" }, { name: "data-wcs", value: "textContent: titel" }, { name: "hidden", value: "" }],
    };
    expect(formatMessage(["on", element])).toBe(`on <p id="typo" data-wcs="textContent: titel" hidden>`);
    expect(formatMessage([{ nodeType: 1, localName: "div" }])).toBe("<div>");
    expect(formatMessage([{ nodeType: 3, data: "hello" }])).toBe(`#text "hello"`);
    expect(formatMessage([{ nodeType: 3 }])).toBe(`#text ""`);
    expect(formatMessage([{ nodeType: 8, data: "wcs-for" }])).toBe("<!--wcs-for-->");
    expect(formatMessage([{ nodeType: 8 }])).toBe("<!---->");
    expect(formatMessage([{ nodeType: 9, nodeName: "#document" }])).toBe("#document");
    expect(formatMessage([{ nodeType: 11 }])).toBe("#node");
  });

  it("オブジェクトは短く展開し、関数は名前で表す", () => {
    expect(formatMessage([{ a: 1, b: { c: [1, 2] } }])).toBe("{ a: 1, b: { c: [ 1, 2 ] } }");
    expect(formatMessage([function named() {}, () => 1])).toBe("[function named] [function (anonymous)]");
    expect(formatMessage(["n=%d s=%s", 3, "x", null, undefined, true])).toBe("n=3 s=x null undefined true");
  });

  it("長すぎるメッセージは切って、残りの文字数を伝える", () => {
    const text = formatMessage(["x".repeat(MAX_MESSAGE_CHARS + 50)]);
    expect(text).toBe(`${"x".repeat(MAX_MESSAGE_CHARS)}… (+50 characters)`);
    expect(formatMessage(["x".repeat(MAX_MESSAGE_CHARS)])).toHaveLength(MAX_MESSAGE_CHARS);
  });
});

describe("shorten", () => {
  it("スタックの中の inline スクリプト(data: URL)は、行と桁だけを残す", () => {
    const url = `data:text/javascript;charset=utf-8,${encodeURIComponent("export default { late() { throw new Error('x'); } };".repeat(40))}`;
    const stack = `Error: late throw\n    at Timeout._onTimeout (${url}:3:12)\n    at ${url}:1:5\n    at async file:///site/state.js:2:1`;
    expect(shorten(stack)).toBe("Error: late throw\n    at Timeout._onTimeout (<inline script>:3:12)\n    at <inline script>:1:5\n    at async file:///site/state.js:2:1");
    expect(shorten("data:application/javascript;base64,QUJD")).toBe("<inline script>");
  });

  it("push したメッセージも短くする", () => {
    const tap = tapConsole(() => undefined);
    try {
      tap.push("error", "y".repeat(MAX_MESSAGE_CHARS + 1));
      expect(tap.take()).toEqual([{ level: "error", text: `${"y".repeat(MAX_MESSAGE_CHARS)}… (+1 characters)` }]);
    } finally {
      tap.restore();
    }
  });
});
