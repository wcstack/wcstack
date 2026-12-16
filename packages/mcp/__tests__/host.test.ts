import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPageHost, type PageHost, type StateKey } from "../src/host";
import { canHookModules } from "../src/modules";
import { copySite, reopeningHost, type Site } from "./site";

let site: Site;
let host: PageHost;
const stderr: string[] = [];

beforeAll(async () => {
  site = copySite();
  host = await reopeningHost({ root: site.root, stderr: (line) => stderr.push(line) });
});

afterAll(async () => {
  await host.close();
  site.remove();
});

const keyOf = (keys: readonly StateKey[], key: string): StateKey | undefined => keys.find((k) => k.key === key);

describe("createPageHost", () => {
  it("知らないオプションや型の違う値を断る", async () => {
    await expect(createPageHost({ rot: site.root } as never)).rejects.toThrow(/"rot" is not one of its options/);
    await expect(createPageHost({ timeout: 0 })).rejects.toThrow(/"timeout" is not one of its options, or not of the option's type/);
    await expect(createPageHost(null as never)).rejects.toThrow(/its options must be an object/);
  });

  it("開いている間は二つ目を断る", async () => {
    await expect(createPageHost({ root: site.root })).rejects.toThrow(/already open in this thread/);
  });

  it("root は絶対パスで持つ", () => {
    expect(host.root).toBe(site.root);
    expect(host.page).toBeNull();
  });
});

describe("ページを開く前", () => {
  it("state と DOM の操作は、先に開くよう伝えて失敗する", async () => {
    expect(() => host.describe()).toThrow(/No page is open/);
    expect(() => host.read("count")).toThrow(/No page is open/);
    expect(() => host.snapshot()).toThrow(/No page is open/);
    expect(() => host.tree()).toThrow(/No page is open/);
    await expect(host.write("count", 1)).rejects.toThrow(/No page is open/);
    await expect(host.call("increment")).rejects.toThrow(/No page is open/);
    await expect(host.fire("#inc", "click")).rejects.toThrow(/No page is open/);
  });
});

describe("open", () => {
  it("文書全体のページを開き、state のキーを返す", async () => {
    const opened = await host.open("cart/index.html");
    expect(opened.page).toBe("cart/index.html");
    expect(host.page).toBe("cart/index.html");
    // index.html は、利用者が訪れるとおりディレクトリのアドレスで開く
    expect(opened.location).toBe("/cart/");
    // <wcs-fetch> はホストが動かす(network.test.ts)
    expect(opened.undefinedElements).toEqual([]);
    expect(opened.missingScripts).toEqual([]);
    const keys = opened.state!;
    // データと getter は、今の値の種類と(短ければ)値そのもの
    expect(keyOf(keys, "count")).toEqual({ key: "count", kind: "data", type: "number", value: 0 });
    expect(keyOf(keys, "note")).toEqual({ key: "note", kind: "data", type: "null", value: null });
    expect(keyOf(keys, "items")).toEqual({
      key: "items",
      kind: "list",
      type: "array(2)",
      value: [{ name: "apple", price: 100, qty: 2 }, { name: "banana", price: 50, qty: 1 }],
    });
    // パス getter の値は行ごとなので出さない
    expect(keyOf(keys, "items.*.subtotal")).toEqual({ key: "items.*.subtotal", kind: "getter" });
    expect(keyOf(keys, "total")).toEqual({ key: "total", kind: "getter", type: "number", value: 275 });
    expect(keyOf(keys, "label")).toEqual({ key: "label", kind: "getter", settable: true, type: "string", value: "0 clicks" });
    expect(keyOf(keys, "increment")).toEqual({ key: "increment", kind: "method", signature: "increment()" });
    expect(keyOf(keys, "add")).toEqual({ key: "add", kind: "method", signature: "add(name, price = 0)" });
    expect(keyOf(keys, "later")).toEqual({ key: "later", kind: "method", signature: "async later(ms)" });
    // `$` で始まるキー(ライフサイクル)は出さない
    expect(keys.some((k) => k.key.startsWith("$"))).toBe(false);
  });

  it("src の state と、それが import するモジュールを読み、テーブル内の for も描画する", () => {
    expect(host.read("total")).toBe(275); // (100*2 + 50*1) * 1.1
    // 行はテンプレートから描画され、data-wcs は残らない: スナップショットが data-wcs-bound で補う
    expect(host.snapshot("td.name")).toBe(
      `<td class="name" data-wcs-bound="textContent: items.*.name [0]">apple</td>\n<td class="name" data-wcs-bound="textContent: items.*.name [1]">banana</td>`,
    );
    expect(document.querySelector("td.name")!.hasAttribute("data-wcs-bound")).toBe(false);
    expect(host.snapshot("tbody > tr").split("\n")).toHaveLength(2);
  });

  it("絶対パスでも root の中なら開ける", async () => {
    const opened = await host.open(join(site.root, "inline.html"));
    expect(opened.page).toBe("inline.html");
    expect(opened.undefinedElements).toEqual([]);
    expect(host.read("user.name")).toBe("Ann");
    host.takeConsole();
  });

  it("root の外のファイルは読まない", async () => {
    await expect(host.open("../outside.html")).rejects.toThrow(/is outside the directory this server reads pages from/);
    await expect(host.open(join(site.parent, "outside.html"))).rejects.toThrow(/is outside the directory/);
    await expect(host.open(".")).rejects.toThrow(/is outside the directory/);
    // 失敗しても、開いていたページはそのまま
    expect(host.page).toBe("inline.html");
  });

  it("読めないファイルは理由を付けて断る", async () => {
    await expect(host.open("nope.html")).rejects.toThrow(/Cannot read "nope.html" .*ENOENT/);
    await expect(host.open("")).rejects.toThrow(/"file" must be the page's file/);
    await expect(host.open(42 as never)).rejects.toThrow(/"file" must be the page's file/);
    expect(host.page).toBe("inline.html");
  });

  it("state のないページも開ける(state は null、未定義の要素は template の中も数える)", async () => {
    const opened = await host.open("no-state.html");
    expect(opened.state).toBeNull();
    expect(opened.undefinedElements).toEqual(["my-widget", "other-widget"]);
    expect(host.snapshot("#plain")).toBe(`<p id="plain">static</p>`);
    expect(() => host.describe()).toThrow(/"no-state.html" has no <wcs-state>/);
    expect(() => host.tree()).toThrow(/has no <wcs-state>/);
    await expect(host.write("count", 1)).rejects.toThrow(/has no <wcs-state>/);
  });

  it("state が読み込めないページは失敗し、ページは開いていない状態になる", async () => {
    await expect(host.open("broken.html")).rejects.toThrow();
    expect(host.page).toBeNull();
    expect(() => host.describe()).toThrow(/No page is open/);
    expect(document.body.innerHTML).toBe("");
    host.takeConsole();
  });

  it("ファイルを書き換えて開き直すと、新しい内容で動く(state のモジュールも読み直す)", async () => {
    mkdirSync(join(site.root, "edit"));
    writeFileSync(join(site.root, "edit/index.html"), `<body><wcs-state src="./state.js"></wcs-state><p id="n" data-wcs="textContent: n"></p></body>`);
    writeFileSync(join(site.root, "edit/state.js"), `export default { n: 1 };`);
    await host.open("edit/index.html");
    expect(host.read("n")).toBe(1);
    await host.write("n", 50);

    writeFileSync(join(site.root, "edit/index.html"), `<body><wcs-state src="./state.js"></wcs-state><p id="n" data-wcs="textContent: n|mul(2)"></p></body>`);
    writeFileSync(join(site.root, "edit/state.js"), `export default { n: 2 };`);
    await host.open("edit/index.html");
    expect(host.read("n")).toBe(2);
    expect(host.snapshot("#n")).toContain(">4</p>");
  });

  it.skipIf(!canHookModules)("state が import するモジュールを書き換えても、開き直せば反映される", async () => {
    mkdirSync(join(site.root, "deps/lib"), { recursive: true });
    writeFileSync(join(site.root, "deps/index.html"), `<body><wcs-state src="./state.js"></wcs-state><p id="v" data-wcs="textContent: v"></p></body>`);
    writeFileSync(join(site.root, "deps/state.js"), `import { N } from "./lib/n.js";\nexport default { v: N };`);
    writeFileSync(join(site.root, "deps/lib/n.js"), `import { BASE } from "./base.js";\nexport const N = BASE + 1;`);
    writeFileSync(join(site.root, "deps/lib/base.js"), `export const BASE = 10;`);
    await host.open("deps/index.html");
    expect(host.read("v")).toBe(11);

    // state.js は変えず、その先のモジュールだけを変える
    writeFileSync(join(site.root, "deps/lib/base.js"), `export const BASE = 20;`);
    await host.open("deps/index.html");
    expect(host.read("v")).toBe(21);

    writeFileSync(join(site.root, "deps/lib/n.js"), `import { BASE } from "./base.js";\nexport const N = BASE + 2;`);
    await host.open("deps/index.html");
    expect(host.read("v")).toBe(22);
  });
});

describe("state を読む", () => {
  beforeAll(async () => {
    await host.open("cart/index.html");
  });

  it("キー、ドットパス、行を指定したワイルドカードパス、パス getter を読む", () => {
    expect(host.read("count")).toBe(0);
    expect(host.read("note")).toBeNull();
    expect(host.read("items.*.name", [1])).toBe("banana");
    expect(host.read("items.*.subtotal", [0])).toBe(200);
    expect(host.read("items.0.price")).toBe(100);
    expect(host.read("label")).toBe("0 clicks");
    expect(host.read("items")).toEqual([
      { name: "apple", price: 100, qty: 2 },
      { name: "banana", price: 50, qty: 1 },
    ]);
  });

  it("無い値は undefined", () => {
    expect(host.read("items.*.name", [9])).toBeUndefined();
    expect(host.read("note.deep")).toBeUndefined();
  });

  it("state に無いキーは、キーの一覧を付けて断る", () => {
    expect(() => host.read("cuont")).toThrow(/The state has no "cuont"\. Its keys: count, note, newName, items, /);
    expect(() => host.read("nope.deep")).toThrow(/The state has no "nope"/);
    expect(() => host.read("")).toThrow(/"path" must be a state path/);
    expect(() => host.read(1 as never)).toThrow(/"path" must be a state path/);
  });

  it("メソッドのパスは state_call を案内して断る", () => {
    expect(() => host.read("increment")).toThrow(/"increment" is a method: call it with state_call/);
  });

  it("indexes は * の数と一致し、0 以上の整数であること", () => {
    expect(() => host.read("items.*.name")).toThrow(/"items\.\*\.name" has 1 "\*", so "indexes" must be 1 row index\(es\).*got \[\]/);
    expect(() => host.read("items.*.name", [0, 1])).toThrow(/has 1 "\*"/);
    expect(() => host.read("count", [0])).toThrow(/has 0 "\*", so "indexes" must be left out/);
    expect(() => host.read("items.*.name", [-1])).toThrow(/got \[-1\]/);
    expect(() => host.read("items.*.name", [0.5])).toThrow(/got \[0\.5\]/);
  });

  it("tree はデータと getter をトップレベルのキーで返す(メソッドとパス getter は除く)", () => {
    const tree = host.tree();
    expect(Object.keys(tree)).toEqual(["count", "note", "newName", "items", "total", "label"]);
    expect(tree.total).toBe(275);
    expect(tree.label).toBe("0 clicks");
  });
});

describe("state を書く", () => {
  beforeAll(async () => {
    await host.open("cart/index.html");
  });

  it("書いた値が DOM に届き、読み戻した値を返す", async () => {
    expect(await host.write("count", 5)).toBe(5);
    expect(host.snapshot("#count")).toBe(`<p id="count" data-wcs="textContent: count">5</p>`);
  });

  it("行のフィールドを書くと、それを読む getter も追随する", async () => {
    expect(await host.write("items.*.qty", 3, [1])).toBe(3);
    expect(host.read("items.*.subtotal", [1])).toBe(150);
    expect(host.read("total")).toBe(385); // (200 + 150) * 1.1
    expect(host.snapshot("#total")).toContain(">385</p>");
  });

  it("setter のある getter には書ける", async () => {
    expect(await host.write("label", "7 clicks")).toBe("7 clicks");
    expect(host.read("count")).toBe(7);
  });

  it("setter のない getter、メソッド、state に無いキーには書かない", async () => {
    await expect(host.write("total", 1)).rejects.toThrow(/"total" is a getter without a setter/);
    await expect(host.write("increment", 1)).rejects.toThrow(/"increment" is a method/);
    await expect(host.write("brandNew", 1)).rejects.toThrow(/The state has no "brandNew"/);
    expect(host.describe().some((k) => k.key === "brandNew")).toBe(false);
    await expect(host.write("items.*.qty", 1)).rejects.toThrow(/has 1 "\*"/);
  });

  it("describe は書いた後の値の種類と値を返す", async () => {
    await host.write("note", "memo");
    expect(keyOf(host.describe(), "note")).toEqual({ key: "note", kind: "data", type: "string", value: "memo" });
    await host.write("note", null);
  });

  it("describe は長い値を出さず、種類だけを返す(値は read で読む)", async () => {
    await host.write("note", "x".repeat(198)); // JSON で 200 文字
    expect(keyOf(host.describe(), "note")).toEqual({ key: "note", kind: "data", type: "string", value: "x".repeat(198) });
    await host.write("note", "x".repeat(199));
    const long = keyOf(host.describe(), "note")!;
    expect(long).toEqual({ key: "note", kind: "data", type: "string", digest: expect.any(String) });
    // 別の長い値なら digest も別、同じ値なら同じ
    await host.write("note", "y".repeat(199));
    expect(keyOf(host.describe(), "note")!.digest).not.toBe(long.digest);
    await host.write("note", "x".repeat(199));
    expect(keyOf(host.describe(), "note")!.digest).toBe(long.digest);
    await host.write("note", null);
  });

  it("describe は undefined の値を出さず、投げる getter はその理由を返す", async () => {
    writeFileSync(
      join(site.root, "getters.html"),
      `<body><wcs-state><script type="module">export default { gone: undefined, get broken() { throw new Error("no data yet"); } };</script></wcs-state></body>`,
    );
    await host.open("getters.html");
    expect(keyOf(host.describe(), "gone")).toEqual({ key: "gone", kind: "data", type: "undefined" });
    expect(keyOf(host.describe(), "broken")).toEqual({ key: "broken", kind: "getter", error: "no data yet" });
    host.takeConsole();
    await host.open("cart/index.html");
  });
});

describe("メソッドを呼ぶ", () => {
  beforeAll(async () => {
    await host.open("cart/index.html");
  });

  it("位置引数で呼び、戻り値を返し、DOM が追随する", async () => {
    expect(await host.call("add", ["cherry", 30])).toEqual({ result: 3 });
    expect(host.snapshot("tbody > tr").split("\n")).toHaveLength(3);
    expect(host.read("items.*.name", [2])).toBe("cherry");
  });

  it("引数なしでも呼べ、戻り値がなければ undefined", async () => {
    expect(await host.call("increment")).toEqual({ result: undefined });
    expect(host.read("count")).toBe(1);
  });

  it("async メソッドを待つ", async () => {
    expect(await host.call("later", [5])).toEqual({ result: "done" });
    expect(host.read("count")).toBe(11);
  });

  it("メソッドが投げた例外はそのまま失敗になり、ホストは使い続けられる", async () => {
    await expect(host.call("boom")).rejects.toThrow("boom from method");
    expect(host.read("count")).toBe(11);
  });

  it("メソッドでないキーは、メソッドの一覧を付けて断る", async () => {
    await expect(host.call("nope")).rejects.toThrow(/The state has no method "nope"\. Its methods: increment\(\), add\(name, price = 0\), /);
    await expect(host.call("count")).rejects.toThrow(/The state has no method "count"/);
    await expect(host.call("$connectedCallback")).rejects.toThrow(/The state has no method/);
  });
});

describe("DOM イベントを起こす", () => {
  beforeAll(async () => {
    await host.open("cart/index.html");
  });

  it("click がバインディングを通ってメソッドに届く", async () => {
    expect(await host.fire("#inc", "click")).toEqual({ defaultPrevented: false });
    expect(host.read("count")).toBe(1);
    expect(host.snapshot("#count")).toContain(">1</p>");
  });

  it("value を入れて input を起こすと、双方向バインディングが state に書く", async () => {
    await host.fire("#name", "input", { value: "durian" });
    expect(host.read("newName")).toBe("durian");
    await host.fire("#add", "click");
    expect(host.read("items.*.name", [2])).toBe("durian");
    expect(host.read("newName")).toBe("");
  });

  it("checked と detail も渡せる", async () => {
    await host.fire("#name", "change", { checked: true });
    expect((document.querySelector("#name") as HTMLInputElement).checked).toBe(true);
    let detail: unknown;
    document.querySelector("#inc")!.addEventListener("custom", (event) => {
      detail = (event as CustomEvent).detail;
      event.preventDefault();
    });
    // ハンドラが preventDefault したことが答えに出る
    expect(await host.fire("#inc", "custom", { detail: { n: 1 } })).toEqual({ defaultPrevented: true });
    expect(detail).toEqual({ n: 1 });
  });

  it("一致する要素がない、またはセレクタが不正なら断る", async () => {
    await expect(host.fire("#missing", "click")).rejects.toThrow(/No element on the page matches "#missing"/);
    await expect(host.fire("p[", "click")).rejects.toThrow(/"p\[" is not a selector this host can run/);
  });
});

describe("利用者のクリック", () => {
  beforeEach(async () => {
    await host.open("todo.html");
  });

  it("チェックボックスの click はチェックを切り替え、state が追随する", async () => {
    expect(await host.fire("#agreed", "click")).toEqual({ defaultPrevented: false });
    expect(host.read("agreed")).toBe(true);
    expect((document.querySelector("#agreed") as HTMLInputElement).checked).toBe(true);
    await host.fire("#agreed", "click");
    expect(host.read("agreed")).toBe(false);
  });

  it("for の行のチェックボックスにも届き、表示が追随する", async () => {
    await host.fire("#todos li:nth-child(1) input", "click");
    expect(host.read("todos.*.done", [0])).toBe(true);
    expect(host.read("remaining")).toBe(0);
    // チェックが付き、行の class が追随したことがスナップショットに出る
    expect(host.snapshot("#todos li")).toBe(
      `<li class="done" data-wcs-bound="class.done: todos.*.done [0]"><label><input type="checkbox" checked="" data-wcs-bound="checked: todos.*.done [0]"><span data-wcs-bound="textContent: todos.*.title [0]">first</span></label></li>`,
    );
    expect(host.snapshot("#remaining")).toContain(">0</b>");
  });

  it("ラベルの click は、その先のコントロールに届く", async () => {
    await host.fire("#agree-text", "click");
    expect(host.read("agreed")).toBe(true);
  });

  it("ラジオボタンの click は、それを選ぶ", async () => {
    await host.fire("#large", "click");
    expect(host.read("size")).toBe("l");
  });

  it("送信ボタンの click は、そのフォームを送信する", async () => {
    await host.fire("#draft", "input", { value: "second" });
    // フォームのハンドラが submit をキャンセルしたことが submit に出て、アドレスは動かない
    // (defaultPrevented は click 自身のもの)
    expect(await host.fire("#add", "click")).toEqual({ defaultPrevented: false, submit: { defaultPrevented: true } });
    expect(host.read("todos.*.title", [1])).toBe("second");
    expect(host.read("draft")).toBe("");
    expect(host.snapshot("#todos li").split("\n")).toHaveLength(2);
  });

  it("無効なコントロールへの click は断る", async () => {
    await expect(host.fire("#save", "click")).rejects.toThrow(/"#save" is disabled: a click does nothing on it/);
    expect(host.read("saved")).toBe(0);
  });

  it("detail つきの click は CustomEvent で、既定の動作をしない", async () => {
    expect(await host.fire("#agreed", "click", { detail: 1 })).toEqual({ defaultPrevented: false });
    expect(host.read("agreed")).toBe(false);
  });

  it("click 以外のイベントは、ハンドラを動かすだけ", async () => {
    // チェックボックスに input を起こしても、チェックは切り替わらない（バインディングは input を聞く）
    await host.fire("#agreed", "input");
    expect(host.read("agreed")).toBe(false);
    // checked を渡せば、その値で state に届く
    await host.fire("#agreed", "input", { checked: true });
    expect(host.read("agreed")).toBe(true);
  });

  it("ハンドラが preventDefault したら defaultPrevented は true", async () => {
    await host.fire("#draft", "input", { value: "second" });
    expect(await host.fire("#new", "submit")).toEqual({ defaultPrevented: true });
    expect(host.read("todos.*.title", [1])).toBe("second");
    // リンクの click も、ハンドラが止めればアドレスは動かない
    expect(await host.fire("#kept", "click")).toEqual({ defaultPrevented: true });
    expect(host.read("saved")).toBe(1);
  });

  it("リンクは別のページを読み込まず、求めた先を leaves で一度だけ知らせる", async () => {
    expect(host.takeWhereabouts()).toEqual({});
    expect(await host.fire("#other", "click")).toEqual({ defaultPrevented: false });
    expect(host.takeWhereabouts()).toEqual({ leaves: "/cart/index.html" });
    expect(host.takeWhereabouts()).toEqual({});
    // ページはそのまま、アドレスも戻っている
    expect(host.page).toBe("todo.html");
    expect(window.location.href).toBe("http://localhost/todo.html");
    expect(host.read("remaining")).toBe(1);
    expect(host.snapshot("#remaining")).toContain(">1</b>");
  });

  it("キャンセルされないフォームの送信も同じ", async () => {
    expect(await host.fire("#go", "click")).toEqual({ defaultPrevented: false, submit: { defaultPrevented: false } });
    expect(host.takeWhereabouts()).toEqual({ leaves: "/search?q=tea" });
    expect(host.page).toBe("todo.html");
  });

  it("入力チェックに通らないフォームは送信されず、断ったコントロールとその理由が invalid に出る", async () => {
    writeFileSync(
      join(site.root, "signup.html"),
      `<body><wcs-state><script type="module">export default { joined: 0, join() { this.joined++; } };</script></wcs-state>
      <form id="signup" data-wcs="onsubmit#prevent: join"><input id="email" name="email" type="email" required><input id="nick" name="nick" pattern="[a-z]+" value="A1"><input id="code" name="code"><button id="join">Join</button></form>
      </body>`,
    );
    expect((await host.open("signup.html")).location).toBe("/signup.html");
    (document.querySelector("#code") as HTMLInputElement).setCustomValidity("Ask for a code first");
    expect(await host.fire("#join", "click")).toEqual({
      defaultPrevented: false,
      invalid: [
        { element: `<input id="email" name="email" type="email" required>`, validity: ["valueMissing"] },
        { element: `<input id="nick" name="nick" pattern="[a-z]+" value="A1">`, validity: ["patternMismatch"] },
        { element: `<input id="code" name="code">`, validity: ["customError"], message: "Ask for a code first" },
      ],
    });
    expect(host.read("joined")).toBe(0);
    // 直せば送信され、ハンドラに届く
    (document.querySelector("#code") as HTMLInputElement).setCustomValidity("");
    await host.fire("#email", "input", { value: "ann@example.com" });
    await host.fire("#nick", "input", { value: "ann" });
    expect(await host.fire("#join", "click")).toEqual({ defaultPrevented: false, submit: { defaultPrevented: true } });
    expect(host.read("joined")).toBe(1);
  });

  it("ページ内リンクはハッシュを動かす", async () => {
    expect(await host.fire("#part", "click")).toEqual({ defaultPrevented: false });
    expect(host.takeWhereabouts()).toEqual({ location: "/todo.html#todos" });
    expect(host.takeWhereabouts()).toEqual({});
  });

  it("開き直すと、アドレスはそのページのものに戻る", async () => {
    await host.fire("#other", "click");
    await host.open("todo.html");
    expect(window.location.href).toBe("http://localhost/todo.html");
  });
});

describe("新しいウィンドウを開くリンクとフォーム", () => {
  let server: Server;
  const requests: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      response.setHeader("content-type", "text/html");
      response.end("<p>another page</p>");
    });
    await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    writeFileSync(
      join(site.root, "blank.html"),
      `<body>
        <a id="ext" href="${base}/from-link" target="_blank">elsewhere</a>
        <form action="${base}/from-form" target="_blank"><input name="q" value="1"><button id="go">Go</button></form>
      </body>`,
    );
    await host.open("blank.html");
  });

  afterAll(async () => {
    await new Promise((closed) => server.close(closed));
  });

  it("click しても、そのアドレスを取りに行かない", async () => {
    expect(await host.fire("#ext", "click")).toEqual({ defaultPrevented: false });
    expect(await host.fire("#go", "click")).toEqual({ defaultPrevented: false, submit: { defaultPrevented: false } });
    // 取りに行くなら、ここまでに届いている（設定がなければ GET /from-link が来る）
    await delay(300);
    expect(requests).toEqual([]);
    expect(host.page).toBe("blank.html");
  });
});

describe("snapshot", () => {
  beforeAll(async () => {
    await host.open("cart/index.html");
  });

  it("セレクタなしでは body を返し、<wcs-state> は含めない", () => {
    const html = host.snapshot();
    expect(html).toContain(`<button id="inc"`);
    expect(html).toContain("<table>");
    expect(html).toContain(">apple</td>");
    expect(html).not.toContain("<wcs-state");
    // 画面に出ない要素もマークアップのまま残る
    expect(html).toContain(`<wcs-fetch id="api"`);
  });

  it("セレクタなしでは、マークアップの中にある <wcs-state> とスクリプトも含めない", async () => {
    await host.open("todo.html");
    const html = host.snapshot();
    expect(html).not.toContain("<wcs-state");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("export default");
    expect(html).not.toContain(`{"n":1}`);
    // 残りはそのまま: 要素、その横のテキスト（エスケープも同じ）、コメント
    expect(html.startsWith(`<main id="app">`)).toBe(true);
    expect(html.endsWith("</main>")).toBe(true);
    expect(html).toContain("Tom &amp; Jerry &lt;3");
    expect(html).toContain("<!-- the state sits inside the markup -->");
    expect(html).toContain(`<section id="data"><p>after the seed</p></section>`);
    expect(html).toContain(">first</span>");
    // DOM 自身の直列化から、その 2 種類の要素を抜き、スナップショットが足すもの
    // (state がチェックしたラジオボタン、行の要素が表示するもの、for が残したコメントのリスト)を足したものに等しい
    const main = document.querySelector("main")!;
    let expected = main.outerHTML;
    for (const el of main.querySelectorAll("wcs-state, script")) expected = expected.replace(el.outerHTML, "");
    expected = expected
      .replace(document.querySelector("#small")!.outerHTML, `<input id="small" type="radio" name="size" value="s" data-wcs="radio: size" checked="">`)
      .replace(
        document.querySelector("#todos li")!.outerHTML,
        `<li data-wcs-bound="class.done: todos.*.done [0]"><label><input type="checkbox" data-wcs-bound="checked: todos.*.done [0]"><span data-wcs-bound="textContent: todos.*.title [0]">first</span></label></li>`,
      )
      .replace("<!--wcs-for-->", "<!--wcs-for: todos-->");
    expect(html).toBe(expected);
    await host.open("cart/index.html");
  });

  it("セレクタつきでは、一致した要素を <wcs-state> やスクリプトごと返す", async () => {
    await host.open("todo.html");
    expect(host.snapshot("#data")).toBe(`<section id="data"><script type="application/json" id="seed">{"n":1}</script><p>after the seed</p></section>`);
    await host.open("cart/index.html");
  });

  it("一致する要素がない、またはセレクタが不正なら断る", () => {
    expect(() => host.snapshot("#missing")).toThrow(/No element on the page matches "#missing"/);
    expect(() => host.snapshot("p[")).toThrow(/"p\[" is not a selector this host can run/);
  });
});

describe("スナップショットに出るフォームの今の状態", () => {
  beforeEach(async () => {
    await host.open("todo.html");
  });

  it("入力された値も、バインディングが入れた値も value に出る(DOM の属性は変えない)", async () => {
    await host.fire("#draft", "input", { value: `say "hi" & bye` });
    expect(host.snapshot("#draft")).toBe(`<input id="draft" data-wcs="value: draft" value="say &quot;hi&quot; &amp; bye">`);
    expect(document.querySelector("#draft")!.hasAttribute("value")).toBe(false);
    await host.write("draft", "from the state");
    expect(host.snapshot("#draft")).toBe(`<input id="draft" data-wcs="value: draft" value="from the state">`);
    // 属性にあった値は、その位置のまま今の値になる
    await host.fire("#search input", "input", { value: "coffee" });
    expect(host.snapshot("#search input")).toBe(`<input name="q" value="coffee">`);
  });

  it("チェックボックスとラジオボタンは checked に出る(外れれば属性も消える)", async () => {
    // state の size が "s" なので、開いた時点で #small にチェックが付いている
    expect(host.snapshot("#small")).toContain(` checked="">`);
    expect(host.snapshot("#large")).not.toContain("checked");
    await host.fire("#large", "click");
    expect(host.snapshot("#small")).not.toContain("checked");
    expect(host.snapshot("#large")).toContain(` checked="">`);
    await host.fire("#news", "click");
    expect(host.snapshot("#news")).toBe(`<input id="news" type="checkbox">`);
  });

  it("テキストエリアは中身に、セレクトは選ばれた option の selected に出る", async () => {
    await host.fire("#memo", "input", { value: "a < b & c" });
    expect(host.snapshot("#memo")).toBe(`<textarea id="memo">a &lt; b &amp; c</textarea>`);
    await host.fire("#level", "change", { value: "1" });
    expect(host.snapshot("#level")).toBe(`<select id="level"><option value="1" selected="">one</option><option value="2">two</option></select>`);
    // 変わっていなければ、DOM の直列化そのまま
    await host.open("todo.html");
    expect(host.snapshot("#memo")).toBe(`<textarea id="memo">first note</textarea>`);
  });
});

describe("スナップショットの data-wcs-bound", () => {
  beforeAll(() => {
    writeFileSync(
      join(site.root, "rows.html"),
      `<body><wcs-state><script type="module">export default { shown: true, groups: [{ name: "a", items: [{ t: "x" }, { t: "y" }] }, { name: "b", items: [] }] };</script></wcs-state>
<ul id="g"><template data-wcs="for: groups"><li>{{ .name }}: <template data-wcs="for: .items"><i data-wcs="title: .t">{{ .t }}</i></template></li></template></ul>
<template data-wcs="if: shown"><p id="if" data-wcs="class.on: shown">{{ shown }}</p></template>
<p id="mixed" data-wcs="class.on: shown">{{ shown }}</p>
Shown: {{ shown }}
</body>`,
    );
  });

  it("行の要素に、表示する state のパスと行番号が付き、行が増えれば番号も増える", async () => {
    await host.open("todo.html");
    await host.write("draft", "second");
    await host.call("add");
    expect(host.snapshot("#todos li").split("\n")[1]).toBe(
      `<li data-wcs-bound="class.done: todos.*.done [1]"><label><input type="checkbox" data-wcs-bound="checked: todos.*.done [1]"><span data-wcs-bound="textContent: todos.*.title [1]">second</span></label></li>`,
    );
  });

  it("行が並べ替わると番号が追随し、消えた行の分は残らない", async () => {
    await host.open("todo.html");
    await host.write("todos", [{ title: "b", done: false }, { title: "a", done: true }]);
    await host.write("todos", [{ title: "a", done: true }]);
    expect(host.snapshot("#todos li")).toBe(
      `<li class="done" data-wcs-bound="class.done: todos.*.done [0]"><label><input type="checkbox" checked="" data-wcs-bound="checked: todos.*.done [0]"><span data-wcs-bound="textContent: todos.*.title [0]">a</span></label></li>`,
    );
  });

  it("入れ子の行、{{ }} の文字、if の中身にも付き、要素の data-wcs が言うことは繰り返さない", async () => {
    // 別のページを開いた後でも、新しいページのバインディングが届く
    await host.open("cart/index.html");
    await host.open("rows.html");
    // for が残したコメントは、描画するリストを言う(入れ子なら行番号つき)。if のコメントはそのまま
    // body に直接書いた文字も出る
    expect(host.snapshot().split("\n")).toEqual([
      `<ul id="g"><li data-wcs-bound="text: groups.*.name [0]">a: <i title="x" data-wcs-bound="title: groups.*.items.*.t [0,0]; text: groups.*.items.*.t [0,0]">x</i><i title="y" data-wcs-bound="title: groups.*.items.*.t [0,1]; text: groups.*.items.*.t [0,1]">y</i><!--wcs-for: groups.*.items [0]--></li><li data-wcs-bound="text: groups.*.name [1]">b: <!--wcs-for: groups.*.items [1]--></li><!--wcs-for: groups--></ul>`,
      `<p id="if" class="on" data-wcs-bound="class.on: shown; text: shown">true</p><!--wcs-if-->`,
      `<p id="mixed" data-wcs="class.on: shown" class="on" data-wcs-bound="text: shown">true</p>`,
      "Shown: true",
    ]);
    await host.write("groups.*.items", [{ t: "z" }], [1]);
    expect(host.snapshot("#g li:nth-child(2)")).toBe(
      `<li data-wcs-bound="text: groups.*.name [1]">b: <i title="z" data-wcs-bound="title: groups.*.items.*.t [1,0]; text: groups.*.items.*.t [1,0]">z</i><!--wcs-for: groups.*.items [1]--></li>`,
    );
    await host.write("shown", false);
    expect(host.snapshot()).not.toContain(`id="if"`);
  });

  it("空のリストでも、for が残したコメントがリストを言う", async () => {
    await host.open("todo.html");
    await host.write("todos", []);
    expect(host.snapshot("#todos")).toBe(`<ul id="todos">\n    <!--wcs-for: todos-->\n  </ul>`);
  });

  it("台帳の知らない形の報告は無視する", async () => {
    await host.open("todo.html");
    const before = host.snapshot("#todos li");
    // 別の実行系(ソース)が、ノードやパスのない報告を送ってくる
    const registry = (globalThis as Record<string, any>).__WCSTACK_DEVTOOLS_HOOK__;
    let send: ((event: unknown) => void) | null = null;
    registry.register({ id: "other-runtime", _setSink(sink: ((event: unknown) => void) | null) { send = sink; } });
    send!({ type: "state:binding-added" });
    send!({ type: "state:binding-added", binding: { propName: "checked", statePathName: "todos.*.done" } });
    send!({ type: "state:binding-added", binding: { node: document.querySelector("#draft"), propName: 1, statePathName: "draft" } });
    send!({ type: "state:binding-removed" });
    registry.unregister("other-runtime");
    expect(host.snapshot("#todos li")).toBe(before);
    expect(host.snapshot("#draft")).toBe(`<input id="draft" data-wcs="value: draft">`);
  });
});

describe("state の変化(takeChanges)", () => {
  beforeAll(() => {
    writeFileSync(
      join(site.root, "changes.html"),
      `<body><wcs-state><script type="module">export default {
        count: 0, long: "", fail: false, list: [1],
        get broken() { if (this.fail) throw new Error("bad"); return 1; },
        later() { setTimeout(() => { this.count = 99; }, 80); },
        pushIt() { this.list.push(2); },
      };</script></wcs-state><p data-wcs="textContent: count"></p></body>`,
    );
  });

  it("開いた直後と、読むだけの操作の後は空", async () => {
    await host.open("todo.html");
    expect(host.takeChanges()).toEqual([]);
    host.read("todos");
    host.snapshot();
    expect(host.takeChanges()).toEqual([]);
  });

  it("書かれたパスを行の位置ごとに、続けてそれを読む getter を返し、取り出せば空になる", async () => {
    await host.open("todo.html");
    await host.fire("#todos li:nth-child(1) input", "click");
    expect(host.takeChanges()).toEqual([
      { path: "todos.*.done", indexes: [0], value: true },
      { path: "remaining", value: 0, written: false },
    ]);
    expect(host.takeChanges()).toEqual([]);
  });

  it("取り出すまでの操作の分をまとめ、同じパスは最初に書かれた位置に一度だけ出す", async () => {
    await host.open("todo.html");
    await host.write("draft", "x");
    await host.call("add"); // todos と draft を書く
    expect(host.takeChanges()).toEqual([
      { path: "draft", value: "" },
      { path: "todos", value: [{ title: "first", done: false }, { title: "x", done: false }] },
      { path: "remaining", value: 2, written: false },
    ]);
  });

  it("setter のある getter に書くと、setter が書いたものと getter の両方が出る", async () => {
    await host.open("cart/index.html");
    await host.write("label", "7 clicks");
    expect(host.takeChanges()).toEqual([{ path: "count", value: 7 }, { path: "label", value: "7 clicks" }]);
  });

  it("長い値は type だけ、投げる getter は error で出る", async () => {
    await host.open("changes.html");
    await host.write("long", "x".repeat(300));
    expect(host.takeChanges()).toEqual([{ path: "long", type: "string" }]);
    await host.write("fail", true);
    expect(host.takeChanges()).toEqual([{ path: "fail", value: true }, { path: "broken", error: "bad", written: false }]);
    host.takeConsole();
  });

  it("メソッドが返った後の書き込み(タイマー)は、その後に取り出したときに出る", async () => {
    await host.open("changes.html");
    await host.call("later");
    expect(host.takeChanges()).toEqual([]);
    for (let i = 0; i < 300 && host.read("count") !== 99; i++) await delay(10);
    expect(host.takeChanges()).toEqual([{ path: "count", value: 99 }]);
  });

  it("その場で書き換えた値(push)は、どの drain も伝えないが、トップレベルの値の違いとして出る", async () => {
    await host.open("changes.html");
    await host.call("pushIt");
    expect(host.takeChanges()).toEqual([{ path: "list", value: [1, 2], written: false }]);
  });

  it("ページを開く前、state のないページ、ページを開き直した後は空", async () => {
    await host.open("no-state.html");
    expect(host.takeChanges()).toEqual([]);
    await host.open("cart/index.html");
    await host.write("count", 3);
    await host.open("cart/index.html");
    expect(host.takeChanges()).toEqual([]);
  });
});

describe("console", () => {
  it("ページの出力を保持し、stderr に流し、take で空にする", async () => {
    await host.open("cart/index.html");
    host.takeConsole();
    stderr.length = 0;
    await host.call("say", ["hello"]);
    expect(host.takeConsole()).toEqual([{ level: "log", text: "page says hello" }]);
    expect(stderr).toEqual(["[log] page says hello"]);
    expect(host.takeConsole()).toEqual([]);
  });

  it("バインディングのパスの間違いを @wcstack/state が報告し、それが残る", async () => {
    host.takeConsole();
    await host.open("inline.html");
    const printed = host.takeConsole();
    expect(printed.length).toBeGreaterThan(0);
    expect(printed.map((m) => m.text).join("\n")).toContain("titel");
  });

  it("report でホストの外の失敗を足せる", () => {
    host.report("error", "outside a call");
    expect(host.takeConsole()).toEqual([{ level: "error", text: "outside a call" }]);
  });
});

describe("onChange", () => {
  it("state の変更で呼ばれ、解除後は呼ばれない", async () => {
    await host.open("cart/index.html");
    let calls = 0;
    const stop = host.onChange(() => { calls++; });
    await host.write("count", 99);
    expect(calls).toBeGreaterThan(0);

    stop();
    calls = 0;
    await host.write("count", 1);
    expect(calls).toBe(0);
  });

  it("リスナーが投げても他のリスナーとホストは止まらない", async () => {
    await host.open("cart/index.html");
    host.takeConsole();
    let reached = false;
    const stopBad = host.onChange(() => { throw new Error("listener broke"); });
    const stopGood = host.onChange(() => { reached = true; });
    await host.write("count", 2);
    stopBad();
    stopGood();
    expect(reached).toBe(true);
    expect(host.takeConsole().some((m) => m.text.includes("A change listener threw: listener broke"))).toBe(true);
  });
});

describe("順番", () => {
  it("同時に出した操作は出した順に一つずつ進む", async () => {
    await host.open("cart/index.html");
    const results = await Promise.all([
      host.call("later", [20]),
      host.write("count", 100),
      host.call("increment"),
    ]);
    // later は count に 10 を足してから終わる
    expect(results).toEqual([{ result: "done" }, 100, { result: undefined }]);
    expect(host.read("count")).toBe(101);
  });

  it("失敗した操作の後も次の操作は進む", async () => {
    await host.open("cart/index.html");
    const failed = host.call("boom");
    const next = host.write("count", 3);
    await expect(failed).rejects.toThrow("boom from method");
    expect(await next).toBe(3);
  });
});

describe("close", () => {
  it("ホストが開くページは一つ。閉じた後は操作できず、二度閉じても何も起きない。閉じれば次のホストを作れる", async () => {
    await host.close();
    const own = await createPageHost({ root: site.root, stderr: () => undefined });
    // 読めないファイルは、まだ何も開いていない
    await expect(own.open("nope.html")).rejects.toThrow(/Cannot read/);
    await own.open("cart/index.html");
    await expect(own.open("inline.html")).rejects.toThrow(/another page takes another host/);
    const before = console.log;
    await own.close();
    expect(console.log).not.toBe(before);
    await own.close();
    await expect(own.open("cart/index.html")).rejects.toThrow(/The page host is closed/);
    expect(() => own.describe()).toThrow(/The page host is closed/);
    expect(own.page).toBeNull();

    host = await reopeningHost({ root: site.root, stderr: () => undefined });
    await host.open("inline.html");
    expect(host.read("title")).toBe("Hello");
  });

  it("root がディレクトリでなければ作らない", async () => {
    await host.close();
    await expect(createPageHost({ root: join(site.root, "inline.html") })).rejects.toThrow(/is not a directory/);
    await expect(createPageHost({ root: join(site.root, "nowhere") })).rejects.toThrow(/is not a directory/);
    host = await reopeningHost({ root: site.root, stderr: () => undefined });
  });
});

describe("ページの外枠", () => {
  it("<html> と <body> の属性も、ページのもの", async () => {
    writeFileSync(join(site.root, "dark.html"), `<html lang="ja"><body class="dark" onload="boom()" data-wcs="class.dark: dark"><wcs-state json='{"dark":true}'></wcs-state></body></html>`);
    await host.open("dark.html");
    expect(document.documentElement.getAttribute("lang")).toBe("ja");
    expect(document.body.className).toBe("dark");
    // エンジンは、<body> の束縛が働かないことを言う。onload の誤りも出る
    const printed = JSON.stringify(host.takeConsole());
    expect(printed).toContain("[wcs/body-binding]");
    expect(printed).toContain("Uncaught exception in the page: boom is not defined");
  });

  it("残っている <template> の中のスクリプトも、body 全体のスナップショットには出ない", async () => {
    writeFileSync(join(site.root, "tpl.html"), `<body><wcs-state json='{"n":1}'></wcs-state><x-card><template><p class="kept">a</p><div><script>secret()</script><b>b</b></div></template></x-card></body>`);
    await host.open("tpl.html");
    expect(host.snapshot()).toBe(`<x-card><template><p class="kept">a</p><div><b>b</b></div></template></x-card>`);
  });
});

describe("無効なコントロール", () => {
  it("無効な <fieldset> の中や、無効なボタンの中の要素へのクリックも断る", async () => {
    writeFileSync(join(site.root, "disabled.html"), `<body><wcs-state><script type="module">export default { n: 0, hit() { this.n++; } };</script></wcs-state>
      <fieldset disabled><legend><button id="legend" data-wcs="onclick: hit"></button></legend><button id="inside" data-wcs="onclick: hit"></button><a id="link" data-wcs="onclick: hit"></a></fieldset>
      <button disabled id="off" data-wcs="onclick: hit"><span id="label">x</span></button></body>`);
    await host.open("disabled.html");
    await expect(host.fire("#inside", "click")).rejects.toThrow(`"#inside" is disabled: a click does nothing on it.`);
    await expect(host.fire("#label", "click")).rejects.toThrow(/"#label" is disabled \(it is in <button disabled id="off"/);
    expect(host.read("n")).toBe(0);
    // 最初の <legend> の中と、コントロールでないものは、押せる
    await host.fire("#legend", "click");
    await host.fire("#link", "click");
    expect(host.read("n")).toBe(2);
  });
});

describe("root の外へのリンク", () => {
  it("root の中のリンクがさす、外のファイルも読まない", async () => {
    mkdirSync(join(site.parent, "elsewhere"), { recursive: true });
    writeFileSync(join(site.parent, "elsewhere/secret.html"), "<p>secret</p>");
    writeFileSync(join(site.parent, "elsewhere/s.json"), `{"secret":1}`);
    mkdirSync(join(site.root, "..dots"), { recursive: true });
    writeFileSync(join(site.root, "..dots/fine.html"), "<p>fine</p>");
    // (Windows でも権限のいらない junction)
    symlinkSync(join(site.parent, "elsewhere"), join(site.root, "link"), "junction");
    await expect(host.open("link/secret.html")).rejects.toThrow(/is outside the directory this server reads pages from/);
    writeFileSync(join(site.root, "reads.html"), `<body><wcs-state><script type="module">export default { s: null, async go() { this.s = await (await fetch("/link/s.json")).json(); } };</script></wcs-state></body>`);
    await host.open("reads.html");
    expect(await host.call("go")).toEqual({ pending: true });
    expect(host.takeRequests().map((r) => r.url)).toEqual(["/link/s.json"]);
    // 名前が ".." で始まるだけのディレクトリは、root の中
    expect((await host.open("..dots/fine.html")).page).toBe("..dots/fine.html");
  });
});

describe("部品の state", () => {
  it("Declarative Custom Component の中の書き込みは、ページの state の変化ではない", async () => {
    writeFileSync(join(site.root, "dcc.html"), `<body><wcs-state json='{"count":0}'></wcs-state>
      <my-counter data-wc-definition><template shadowrootmode="open"><wcs-state><script type="module">export default { count: 0, hit() { this.count++; } };</script></wcs-state><button data-wcs="onclick: hit; textContent: count"></button></template></my-counter>
      <my-counter id="one"></my-counter></body>`);
    await host.open("dcc.html");
    host.takeConsole();
    const button = document.querySelector("#one")!.shadowRoot!.querySelector("button")!;
    button.click();
    for (let i = 0; i < 100 && button.textContent !== "1"; i++) await delay(5);
    expect(button.textContent).toBe("1");
    expect(host.takeChanges()).toEqual([]);
  });
});
