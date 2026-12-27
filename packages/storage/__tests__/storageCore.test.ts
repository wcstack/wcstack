import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { StorageCore } from "../src/core/StorageCore";

describe("StorageCore", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("EventTargetを継承している", () => {
    const core = new StorageCore();
    expect(core).toBeInstanceOf(EventTarget);
  });

  it("wcBindableプロパティが正しく定義されている", () => {
    expect(StorageCore.wcBindable.protocol).toBe("wc-bindable");
    expect(StorageCore.wcBindable.version).toBe(1);
    expect(StorageCore.wcBindable.properties).toHaveLength(5);
    expect(StorageCore.wcBindable.properties[0].name).toBe("value");
    expect(StorageCore.wcBindable.properties[1].name).toBe("loading");
    expect(StorageCore.wcBindable.properties[2].name).toBe("error");
    expect(StorageCore.wcBindable.properties[3].name).toBe("errorInfo");
    expect(StorageCore.wcBindable.properties[4].name).toBe("rejected");
  });

  it("wcBindable inputsがkey/type/json/validateを宣言している", () => {
    const inputs = StorageCore.wcBindable.inputs!;
    expect(inputs.map((i) => i.name)).toEqual(["key", "type", "json", "validate"]);
    // Core は headless なので attribute ヒントは持たない
    expect(inputs.every((i) => i.attribute === undefined)).toBe(true);
  });

  it("wcBindable commandsがload/save/removeを宣言している", () => {
    const commands = StorageCore.wcBindable.commands!;
    expect(commands.map((c) => c.name)).toEqual(["load", "save", "remove"]);
    // load / save / remove は同期メソッドなので async ヒントを持たない
    expect(commands.every((c) => c.async === undefined)).toBe(true);
  });

  it("load/save/remove はどれも key を要る（wc-bindable 0.11 の requires）。名前は宣言したメンバー", () => {
    const decl = StorageCore.wcBindable;
    expect(decl.commands!.map((c) => [c.name, c.requires])).toEqual([["load", ["key"]], ["save", ["key"]], ["remove", ["key"]]]);
    const members = [...decl.properties.map((p) => p.name), ...decl.inputs!.map((i) => i.name)];
    for (const c of decl.commands!) for (const r of c.requires ?? []) expect(members, `${c.name} → ${r}`).toContain(r);
  });

  it("wcBindable inputs/commandsのnameがそれぞれ一意である", () => {
    const inputNames = StorageCore.wcBindable.inputs!.map((i) => i.name);
    const commandNames = StorageCore.wcBindable.commands!.map((c) => c.name);
    expect(new Set(inputNames).size).toBe(inputNames.length);
    expect(new Set(commandNames).size).toBe(commandNames.length);
  });

  it("valueのgetterがdetailを返す", () => {
    const getter = StorageCore.wcBindable.properties[0].getter!;
    const event = new CustomEvent("wcs-storage:value-changed", { detail: { count: 1 } });
    expect(getter(event)).toEqual({ count: 1 });
  });

  it("初期状態が正しい（value は値が無い undefined。5.0 から — 4.x は null）", () => {
    const core = new StorageCore();
    expect(core.value).toBeUndefined();
    expect(core.loading).toBe(false);
    expect(core.error).toBeNull();
    expect(core.key).toBe("");
    expect(core.type).toBe("local");
  });

  it("key未指定時のload()はthrowせずerrorへ流しnullを返す（never-throw）", () => {
    const core = new StorageCore();
    let result: any;
    expect(() => { result = core.load(); }).not.toThrow();
    expect(result).toBeNull();
    expect(core.error).toEqual({ operation: "load", message: "key is required." });
  });

  it("key未指定時のsave()はthrowせずerrorへ流す（never-throw）", () => {
    const core = new StorageCore();
    expect(() => core.save({ data: "test" })).not.toThrow();
    expect(core.error).toEqual({ operation: "save", message: "key is required." });
  });

  it("key未指定時のremove()はthrowせずerrorへ流す（never-throw）", () => {
    const core = new StorageCore();
    expect(() => core.remove()).not.toThrow();
    expect(core.error).toEqual({ operation: "remove", message: "key is required." });
  });

  it("key 未指定の操作は [wcs/command-not-ready] で key の無い間に 1 回だけ言い、storage-key を案内する", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const target = new EventTarget();
      const core = new StorageCore(target);
      core.save({ data: "test" });
      core.load();
      core.remove();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain("[wcs/command-not-ready] save() was refused: there is no key");
      expect(warn.mock.calls[0][0]).toContain("Give the element a `storage-key` (its property is `storageKey`; a StorageCore takes `key`)");
      expect(warn.mock.calls[0][0]).toContain("(Said once until there is a key again.)");
      expect(warn.mock.calls[0][1]).toBe(target);
      // 別の要素は別に 1 回
      new StorageCore().remove();
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls[1][0]).toContain("remove() was refused");
      // key があれば言わない
      const keyed = new StorageCore();
      keyed.key = "k";
      keyed.save(1);
      keyed.load();
      keyed.remove();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it("key が来た後の次の key の無い間では、同じ要素でもまた [wcs/command-not-ready] を言う", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const said = () => warn.mock.calls.filter((c) => String(c[0]).includes("[wcs/command-not-ready]"));
      const core = new StorageCore();
      core.save("morning");
      expect(said()).toHaveLength(1);
      // 空の key は key ではない（同じ不在のうち）
      core.key = "";
      core.save("morning");
      expect(said()).toHaveLength(1);
      // key が来る → 準備ができた
      core.key = "draft";
      core.save("noon");
      expect(localStorage.getItem("draft")).toBe("noon");
      expect(said()).toHaveLength(1);
      // key が外れた（ルートが値を null にした）→ 次の不在。その最初の操作をまた言い、2 回目は言わない
      core.key = "";
      core.load();
      core.save("afternoon");
      expect(said()).toHaveLength(2);
      expect(String(said()[1][0])).toContain("load() was refused");
    } finally {
      warn.mockRestore();
    }
  });

  it("無効なstorageタイプはthrowせずerrorへ流し、typeは現状維持する（never-throw）", () => {
    const core = new StorageCore();
    expect(() => { core.type = "invalid" as any; }).not.toThrow();
    expect(core.error).toEqual({ operation: "type", message: 'Invalid storage type: "invalid". Must be "local" or "session".' });
    // 無効値は無視され、デフォルトの "local" が維持される
    expect(core.type).toBe("local");
  });

  it("key setterは非文字列をStringへ正規化する", () => {
    const core = new StorageCore();
    core.key = 123 as any;
    expect(core.key).toBe("123");
    expect(typeof core.key).toBe("string");
  });

  it("localStorageにJSONオブジェクトを保存・読み込みできる", () => {
    const core = new StorageCore();
    core.key = "test-key";
    core.type = "local";

    core.save({ name: "太郎", age: 30 });
    expect(localStorage.getItem("test-key")).toBe('{"name":"太郎","age":30}');

    const result = core.load();
    expect(result).toEqual({ name: "太郎", age: 30 });
    expect(core.value).toEqual({ name: "太郎", age: 30 });
  });

  it("sessionStorageに保存・読み込みできる", () => {
    const core = new StorageCore();
    core.key = "session-key";
    core.type = "session";

    core.save({ session: true });
    expect(sessionStorage.getItem("session-key")).toBe('{"session":true}');

    const result = core.load();
    expect(result).toEqual({ session: true });
  });

  it("文字列をそのまま保存できる", () => {
    const core = new StorageCore();
    core.key = "str-key";
    core.save("plain text");
    expect(localStorage.getItem("str-key")).toBe("plain text");

    const result = core.load();
    expect(result).toBe("plain text");
  });

  it("数値を保存・読み込みできる", () => {
    const core = new StorageCore();
    core.key = "num-key";
    core.save(42);
    expect(localStorage.getItem("num-key")).toBe("42");

    const result = core.load();
    expect(result).toBe(42);
  });

  it("配列を保存・読み込みできる", () => {
    const core = new StorageCore();
    core.key = "arr-key";
    core.save([1, 2, 3]);

    const result = core.load();
    expect(result).toEqual([1, 2, 3]);
  });

  it("booleanを保存・読み込みできる", () => {
    const core = new StorageCore();
    core.key = "bool-key";
    core.save(true);

    const result = core.load();
    expect(result).toBe(true);
  });

  it("nullを保存するとストレージからキーが削除される", () => {
    const core = new StorageCore();
    core.key = "null-key";
    core.save({ data: "exists" });
    expect(localStorage.getItem("null-key")).not.toBeNull();

    core.save(null);
    expect(localStorage.getItem("null-key")).toBeNull();
    expect(core.value).toBeNull();
  });

  it("undefinedを保存するとストレージからキーが削除される", () => {
    const core = new StorageCore();
    core.key = "undef-key";
    core.save("exists");

    core.save(undefined);
    expect(localStorage.getItem("undef-key")).toBeNull();
  });

  it("undefinedを保存するとキーは消え、valueは値が無いundefined（5.0。4.x は null）", () => {
    const core = new StorageCore();
    core.key = "undef-normalize-key";
    core.save({ data: true });

    core.save(undefined);
    // remove()・欠損キーの load() と同じく、値が無い
    expect(core.value).toBeUndefined();
  });

  it("nullを保存するとvalueがnullになる", () => {
    const core = new StorageCore();
    core.key = "null-normalize-key";
    core.save({ data: true });

    core.save(null);
    expect(core.value).toBeNull();
  });

  it("存在しないキーのload()はundefinedを返す（値が無い。5.0 から — 4.x は null で、束縛の最初の同期が初期値を上書きした）", () => {
    const core = new StorageCore();
    core.key = "nonexistent";

    const result = core.load();
    expect(result).toBeUndefined();
    expect(core.value).toBeUndefined();
  });

  it("JSON以外の文字列はそのまま返す", () => {
    const core = new StorageCore();
    core.key = "raw-key";
    localStorage.setItem("raw-key", "not json");

    const result = core.load();
    expect(result).toBe("not json");
  });

  it("remove()でストレージからキーを削除し、valueを値が無いundefinedにする（5.0。4.x は null）", () => {
    const core = new StorageCore();
    core.key = "remove-key";
    core.save({ data: "test" });
    expect(core.value).toEqual({ data: "test" });

    core.remove();
    expect(localStorage.getItem("remove-key")).toBeNull();
    expect(core.value).toBeUndefined();
  });

  it("target未指定時はイベントが自身にディスパッチされる", () => {
    const core = new StorageCore();
    core.key = "event-key";

    const events: string[] = [];
    core.addEventListener("wcs-storage:loading-changed", () => events.push("loading"));
    core.addEventListener("wcs-storage:value-changed", () => events.push("value"));

    core.save({ test: true });

    expect(events).toEqual(["loading", "value", "loading"]);
  });

  it("target指定時はイベントがtargetにディスパッチされる", () => {
    const target = new EventTarget();
    const core = new StorageCore(target);
    core.key = "target-key";

    const coreEvents: string[] = [];
    const targetEvents: string[] = [];

    core.addEventListener("wcs-storage:value-changed", () => coreEvents.push("value"));
    target.addEventListener("wcs-storage:value-changed", () => targetEvents.push("value"));

    core.save({ data: "test" });

    expect(coreEvents).toEqual([]);
    expect(targetEvents).toEqual(["value"]);
  });

  it("load()時にloading→value→loadingの順でイベントが発火する", () => {
    const core = new StorageCore();
    core.key = "load-event-key";
    localStorage.setItem("load-event-key", '{"loaded":true}');

    const events: string[] = [];
    core.addEventListener("wcs-storage:loading-changed", () => events.push("loading"));
    core.addEventListener("wcs-storage:value-changed", () => events.push("value"));
    core.addEventListener("wcs-storage:error", () => events.push("error"));

    core.load();

    // loading(true), value, loading(false)。開始時の error(null) クリアは
    // 同値ガードで抑止される（error は既に null のため）
    expect(events).toEqual(["loading", "value", "loading"]);
  });

  it("save()時にloading→value→loadingの順でイベントが発火する", () => {
    const core = new StorageCore();
    core.key = "save-event-key";

    const events: string[] = [];
    core.addEventListener("wcs-storage:loading-changed", () => events.push("loading"));
    core.addEventListener("wcs-storage:value-changed", () => events.push("value"));
    core.addEventListener("wcs-storage:error", () => events.push("error"));

    core.save({ saved: true });

    // loading(true), value, loading(false)。開始時の error(null) クリアは
    // 同値ガードで抑止される（error は既に null のため）
    expect(events).toEqual(["loading", "value", "loading"]);
  });

  describe("JSON が保てない値の保存（[wcs/storage-unserializable]）", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    function said(warn: ReturnType<typeof vi.spyOn>): unknown[][] {
      return warn.mock.calls.filter((c: unknown[]) => String(c[0]).includes("[wcs/storage-unserializable]"));
    }

    it("File を持つ値は保存したうえで、どこにあるかを添えて要素ごとに 1 回警告する", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const target = new EventTarget();
      const core = new StorageCore(target);
      core.key = "draft";
      const draft = { title: "t", clips: [{ blob: new File(["x"], "a.webm", { type: "video/webm" }) }] };
      core.save(draft);
      core.save(draft);
      // 保存はする（中身はブラウザで {} になる）
      expect(JSON.parse(localStorage.getItem("draft")!).title).toBe("t");
      expect(said(warn)).toHaveLength(1);
      expect(String(said(warn)[0][0])).toContain('holds a File at "blob"');
      expect(said(warn)[0][1]).toBe(target);
    });

    it.each([
      ["a Blob", new Blob(["x"])],
      ["a Map", new Map([["a", 1]])],
      ["a Set", new Set([1])],
      ["binary data", new Uint8Array([1, 2])],
      ["binary data", new ArrayBuffer(2)],
    ])("%s を見分ける", (what, v) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const core = new StorageCore();
      core.key = "k";
      core.save({ v });
      expect(String(said(warn)[0][0])).toContain(`holds ${what} at "v"`);
    });

    it("値そのものが保てないときは場所を添えない", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const core = new StorageCore();
      core.key = "k";
      core.save(new Map());
      expect(String(said(warn)[0][0])).toContain("holds a Map, which");
    });

    it("JSON が保てる値（Date・null・入れ子のオブジェクト）は警告しない", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const core = new StorageCore();
      core.key = "k";
      core.save({ at: new Date(0), none: null, nested: { list: [1, "a", true] } });
      expect(said(warn)).toHaveLength(0);
    });
  });

  it("save()でストレージエラーが発生した場合にerrorが設定される", () => {
    const core = new StorageCore();
    core.key = "error-save-key";

    const original = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      value: { setItem: () => { throw new Error("QuotaExceededError"); }, removeItem: () => {}, getItem: () => null },
      configurable: true,
    });

    core.save({ large: "data" });
    expect(core.error).toEqual({ operation: "save", message: "QuotaExceededError" });
    expect(core.loading).toBe(false);

    Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
  });

  it("remove()でストレージエラーが発生した場合にerrorが設定される", () => {
    const core = new StorageCore();
    core.key = "error-remove-key";

    const original = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      value: { removeItem: () => { throw new Error("SecurityError"); }, setItem: () => {}, getItem: () => null },
      configurable: true,
    });

    core.remove();
    expect(core.error).toEqual({ operation: "remove", message: "SecurityError" });
    expect(core.loading).toBe(false);

    Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
  });

  it("load()でストレージエラーが発生した場合にerrorが設定される", () => {
    const core = new StorageCore();
    core.key = "error-load-key";

    const original = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      value: { getItem: () => { throw new Error("SecurityError"); }, setItem: () => {}, removeItem: () => {} },
      configurable: true,
    });

    const result = core.load();
    expect(result).toBeNull();
    expect(core.error).toEqual({ operation: "load", message: "SecurityError" });
    expect(core.loading).toBe(false);

    Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
  });

  it("循環参照オブジェクトのsaveでJSON.stringifyのTypeErrorがsaveエラーとして捕捉される", () => {
    const core = new StorageCore();
    core.key = "circular-key";

    const obj: any = {};
    obj.self = obj; // 循環参照 → JSON.stringify が TypeError を投げる

    core.save(obj);

    expect(core.error.operation).toBe("save");
    expect(core.error.message).toContain("circular");
    expect(core.loading).toBe(false);
    // ストレージには書き込まれない
    expect(localStorage.getItem("circular-key")).toBeNull();
  });

  it("Error以外の値がthrowされた場合はString化してmessageに格納する", () => {
    const core = new StorageCore();
    core.key = "non-error-throw-key";

    const original = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      value: { setItem: () => { throw "raw string failure"; }, removeItem: () => {}, getItem: () => null },
      configurable: true,
    });

    core.save({ data: true });
    expect(core.error).toEqual({ operation: "save", message: "raw string failure" });

    Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
  });

  it("DOM非依存でNode.jsランタイムでも動作可能", () => {
    const core = new StorageCore();
    expect(core).toBeInstanceOf(EventTarget);
    expect(core).not.toBeInstanceOf(HTMLElement);
  });

  describe("value setter (staging, no persistence)", () => {
    it("value setterは値を設定しvalue-changedを発火するがストレージへは書き込まない", () => {
      const core = new StorageCore();
      core.key = "stage-key";

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      core.value = { staged: true };

      expect(core.value).toEqual({ staged: true });
      expect(events).toEqual([{ staged: true }]);
      // ストレージには書き込まれない
      expect(localStorage.getItem("stage-key")).toBeNull();
    });

    it("同一値の代入はvalue-changedをスキップする（フィードバックループ防止）", () => {
      const core = new StorageCore();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      const obj = { same: true };
      core.value = obj;
      core.value = obj; // 同一参照なのでスキップ

      expect(events).toHaveLength(1);
    });

    it("今の値と同一の代入はスキップされる（初期の undefined に undefined、null の後の null）", () => {
      const core = new StorageCore();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      core.value = undefined; // 初期値も undefined なのでスキップ
      expect(events).toHaveLength(0);
      core.value = null;
      core.value = null;
      expect(events).toEqual([null]);
      expect(core.value).toBeNull();
    });

    it("value setterでステージングした値をsave()でコミットできる", () => {
      const core = new StorageCore();
      core.key = "stage-commit-key";

      core.value = { committed: false };
      expect(localStorage.getItem("stage-commit-key")).toBeNull();

      // 現在のステージング値を保存
      core.save(core.value);
      expect(localStorage.getItem("stage-commit-key")).toBe('{"committed":false}');
    });
  });

  describe("cross-tab sync", () => {
    it("startSync()でstorageイベントを監視開始する", () => {
      const core = new StorageCore();
      core.key = "sync-key";
      core.type = "local";
      core.startSync();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      // storageイベントをシミュレート
      const event = new StorageEvent("storage", {
        key: "sync-key",
        newValue: '{"synced":true}',
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(events).toHaveLength(1);
      expect(events[0]).toEqual({ synced: true });
      expect(core.value).toEqual({ synced: true });

      core.stopSync();
    });

    it("関係ないキーのstorageイベントは無視する", () => {
      const core = new StorageCore();
      core.key = "my-key";
      core.type = "local";
      core.startSync();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      const event = new StorageEvent("storage", {
        key: "other-key",
        newValue: '{"other":true}',
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(events).toHaveLength(0);

      core.stopSync();
    });

    it("sessionStorage使用時はstorageイベントを無視する", () => {
      const core = new StorageCore();
      core.key = "session-sync-key";
      core.type = "session";
      core.startSync();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      const event = new StorageEvent("storage", {
        key: "session-sync-key",
        newValue: '{"synced":true}',
        storageArea: sessionStorage,
      });
      globalThis.dispatchEvent(event);

      expect(events).toHaveLength(0);

      core.stopSync();
    });

    it("newValueがnullの場合（ほかのタブで消えた）はvalueを値が無いundefinedにする（5.0。4.x は null）", () => {
      const core = new StorageCore();
      core.key = "null-sync-key";
      core.type = "local";
      core.startSync();

      const event = new StorageEvent("storage", {
        key: "null-sync-key",
        newValue: null,
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(core.value).toBeUndefined();

      core.stopSync();
    });

    it("JSON以外のnewValueはそのまま文字列として設定する", () => {
      const core = new StorageCore();
      core.key = "raw-sync-key";
      core.type = "local";
      core.startSync();

      const event = new StorageEvent("storage", {
        key: "raw-sync-key",
        newValue: "not json",
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(core.value).toBe("not json");

      core.stopSync();
    });

    it("stopSync()でstorageイベントの監視を停止する", () => {
      const core = new StorageCore();
      core.key = "stop-sync-key";
      core.type = "local";
      core.startSync();
      core.stopSync();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      const event = new StorageEvent("storage", {
        key: "stop-sync-key",
        newValue: '{"synced":true}',
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(events).toHaveLength(0);
    });

    it("startSync()を2回呼んでも二重登録されない", () => {
      const core = new StorageCore();
      core.key = "double-sync-key";
      core.type = "local";
      core.startSync();
      core.startSync();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      const event = new StorageEvent("storage", {
        key: "double-sync-key",
        newValue: '{"synced":true}',
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(events).toHaveLength(1);

      core.stopSync();
    });

    it("stopSync()を未登録時に呼んでもエラーにならない", () => {
      const core = new StorageCore();
      expect(() => core.stopSync()).not.toThrow();
    });

    it("クロスタブ同期成功時に直前のerrorがnullへクリアされる", () => {
      const core = new StorageCore();
      core.key = "sync-error-clear-key";
      core.type = "local";
      core.startSync();

      // 直前のloadを失敗させてerrorを残す
      const original = globalThis.localStorage;
      Object.defineProperty(globalThis, "localStorage", {
        value: { getItem: () => { throw new Error("SecurityError"); }, setItem: () => {}, removeItem: () => {} },
        configurable: true,
      });
      core.load();
      Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
      expect(core.error).toEqual({ operation: "load", message: "SecurityError" });

      // 他タブからの更新が来るとerrorがクリアされ、新しいvalueが反映される
      const event = new StorageEvent("storage", {
        key: "sync-error-clear-key",
        newValue: '{"fresh":true}',
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(core.error).toBeNull();
      expect(core.value).toEqual({ fresh: true });

      core.stopSync();
    });

    it("クロスタブ同期成功時に残存errorがnullへクリアされてイベント発火し、error既にnullなら同値ガードで発火しない", () => {
      const core = new StorageCore();
      core.load(); // key 未設定 → error = { operation: "load", ... } を残存させる
      core.key = "sync-error-event-key";
      core.type = "local";
      core.startSync();

      const errorEvents: any[] = [];
      core.addEventListener("wcs-storage:error", (e: Event) => {
        errorEvents.push((e as CustomEvent).detail);
      });

      const event = new StorageEvent("storage", {
        key: "sync-error-event-key",
        newValue: '{"x":1}',
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      // 同期成功時に残存 error が null へリセットされたことが観測できる
      expect(errorEvents).toEqual([null]);
      expect(core.error).toBeNull();

      // 2回目の同期: error は既に null → 同値ガードで再発火しない
      globalThis.dispatchEvent(new StorageEvent("storage", {
        key: "sync-error-event-key",
        newValue: '{"x":2}',
        storageArea: localStorage,
      }));
      expect(errorEvents).toEqual([null]);

      core.stopSync();
    });
  });

  describe("ライフサイクル (ready / observe / dispose)", () => {
    it("readyは解決済みPromiseを返す（同期アクセスのため即時ready）", async () => {
      const core = new StorageCore();
      await expect(core.ready).resolves.toBeUndefined();
    });

    it("observe()はreadyを返し、冪等に再呼び出しできる", async () => {
      const core = new StorageCore();
      await expect(core.observe()).resolves.toBeUndefined();
      await expect(core.observe()).resolves.toBeUndefined();
    });

    it("dispose()はクロスタブ同期を停止する", () => {
      const core = new StorageCore();
      core.key = "dispose-stop-key";
      core.type = "local";
      core.startSync();

      core.dispose();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      // dispose後はリスナが解除されているのでstorageイベントは無視される
      const event = new StorageEvent("storage", {
        key: "dispose-stop-key",
        newValue: '{"synced":true}',
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(events).toHaveLength(0);
    });

    it("dispose後に配送された古い世代のstorageイベントは状態を書かない（_genガード）", () => {
      const core = new StorageCore();
      core.key = "stale-gen-key";
      core.type = "local";
      core.startSync();

      // dispose() より前に捕捉したリスナ参照（実装の世代ガードを直接検証するため、
      // stopSync を回避して dispose の _gen++ だけを効かせる）
      const listener = (core as any)._storageListener as (e: StorageEvent) => void;

      // _gen のみをインクリメントして「古い世代のコールバック」を再現する
      (core as any)._gen++;

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      // 捕捉済みの古いリスナを直接呼んでも、世代不一致で何も書き込まれない
      listener(new StorageEvent("storage", {
        key: "stale-gen-key",
        newValue: '{"stale":true}',
        storageArea: localStorage,
      }));

      expect(events).toHaveLength(0);
      expect(core.value).toBeUndefined();

      core.stopSync();
    });

    it("dispose後にstartSync()で再購読できる（dispose→observe復活）", () => {
      const core = new StorageCore();
      core.key = "revive-key";
      core.type = "local";
      core.startSync();
      core.dispose();

      // 再購読
      core.startSync();

      const events: any[] = [];
      core.addEventListener("wcs-storage:value-changed", (e: Event) => {
        events.push((e as CustomEvent).detail);
      });

      const event = new StorageEvent("storage", {
        key: "revive-key",
        newValue: '{"revived":true}',
        storageArea: localStorage,
      });
      globalThis.dispatchEvent(event);

      expect(events).toHaveLength(1);
      expect(core.value).toEqual({ revived: true });

      core.stopSync();
    });
  });

  describe("errorInfo taxonomy (Phase 6)", () => {
    // caught 例外の name を errorInfo 分類に使うため、name を明示した Error を作る。
    const namedError = (name: string, message: string): Error => {
      const e = new Error(message);
      e.name = name;
      return e;
    };

    const withThrowingStorage = (op: "setItem" | "removeItem" | "getItem", err: Error, fn: () => void): void => {
      const original = globalThis.localStorage;
      const stub: any = { setItem: () => {}, removeItem: () => {}, getItem: () => null };
      stub[op] = () => { throw err; };
      Object.defineProperty(globalThis, "localStorage", { value: stub, configurable: true });
      try {
        fn();
      } finally {
        Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
      }
    };

    it("errorInfo は wcBindable property(index 3, error の直後)として宣言される", () => {
      expect(StorageCore.wcBindable.properties[3].name).toBe("errorInfo");
      // 既存 error は index 2 のまま(順序不変)。
      expect(StorageCore.wcBindable.properties[2].name).toBe("error");
    });

    it("初期状態の errorInfo は null", () => {
      expect(new StorageCore().errorInfo).toBeNull();
    });

    it("QuotaExceededError → quota-exceeded / execute / recoverable=true", () => {
      const core = new StorageCore();
      core.key = "quota-key";
      withThrowingStorage("setItem", namedError("QuotaExceededError", "quota full"), () => core.save({ big: "x" }));
      expect(core.errorInfo).toEqual({ code: "quota-exceeded", phase: "execute", recoverable: true, message: "quota full" });
      // 公開 error shape は不変({operation, message} のみ・name は載らない)。
      expect(core.error).toEqual({ operation: "save", message: "quota full" });
    });

    it("SecurityError → not-allowed / execute / recoverable=false", () => {
      const core = new StorageCore();
      core.key = "sec-key";
      withThrowingStorage("removeItem", namedError("SecurityError", "denied"), () => core.remove());
      expect(core.errorInfo).toEqual({ code: "not-allowed", phase: "execute", recoverable: false, message: "denied" });
    });

    it("その他 caught 例外(name 付き)→ storage-error / execute / recoverable=true", () => {
      const core = new StorageCore();
      core.key = "load-key";
      withThrowingStorage("getItem", namedError("TypeError", "boom"), () => core.load());
      expect(core.errorInfo).toEqual({ code: "storage-error", phase: "execute", recoverable: true, message: "boom" });
    });

    it("非 Error の throw も execute の storage-error に分類される(invalid-argument に落ちない)", () => {
      const core = new StorageCore();
      core.key = "nonerr-key";
      const original = globalThis.localStorage;
      // 文字列を throw(name を持たない)。_errName は "" を返し、caught=execute のまま。
      Object.defineProperty(globalThis, "localStorage", {
        value: { getItem: () => { throw "raw string failure"; }, setItem: () => {}, removeItem: () => {} },
        configurable: true,
      });
      try {
        core.load();
      } finally {
        Object.defineProperty(globalThis, "localStorage", { value: original, configurable: true });
      }
      expect(core.errorInfo).toEqual({ code: "storage-error", phase: "execute", recoverable: true, message: "raw string failure" });
    });

    it("validation error(key 未設定)→ invalid-argument / start / recoverable=false", () => {
      const core = new StorageCore();
      core.load(); // key 未設定
      expect(core.errorInfo).toEqual({ code: "invalid-argument", phase: "start", recoverable: false, message: "key is required." });
    });

    it("validation error(不正 type)→ invalid-argument / start", () => {
      const core = new StorageCore();
      (core as any).type = "invalid";
      expect(core.errorInfo).toEqual({
        code: "invalid-argument", phase: "start", recoverable: false,
        message: 'Invalid storage type: "invalid". Must be "local" or "session".',
      });
    });

    it("成功時に errorInfo は null にクリアされ、error と同期して遷移する", () => {
      const core = new StorageCore();
      core.key = "recover-key";
      withThrowingStorage("setItem", namedError("QuotaExceededError", "q"), () => core.save({ a: 1 }));
      expect(core.errorInfo).not.toBeNull();
      // storage を正常に戻して save 成功 → errorInfo が null に戻る。
      core.save("ok");
      expect(core.error).toBeNull();
      expect(core.errorInfo).toBeNull();
    });

    it("wcs-storage:error-info-changed が発火し、error より前に流れる", () => {
      const core = new StorageCore();
      core.key = "order-key";
      const order: string[] = [];
      core.addEventListener("wcs-storage:error-info-changed", () => order.push("errorInfo"));
      core.addEventListener("wcs-storage:error", () => order.push("error"));
      withThrowingStorage("setItem", namedError("QuotaExceededError", "q"), () => core.save({ a: 1 }));
      expect(order).toEqual(["errorInfo", "error"]);
    });
  });

  describe("イベントの中のコマンド（issue #953）", () => {
    /** 最初の 1 回だけ動く。happy-dom の once は、中で同じイベントが起きると、もう一度動く。 */
    const first = (run: () => void) => { let done = false; return () => { if (!done) { done = true; run(); } }; };

    it("loading の知らせの中で保存したものは、外側の保存に上書きされない", () => {
      const core = new StorageCore();
      core.key = "k";
      const values: unknown[] = [];
      core.addEventListener("wcs-storage:value-changed", (e) => values.push((e as CustomEvent).detail));
      core.addEventListener("wcs-storage:loading-changed", first(() => core.save("second")));
      core.save("first");
      expect(localStorage.getItem("k")).toBe("second");
      expect(core.value).toBe("second");
      expect(values.at(-1)).toBe("second");
      expect(core.loading).toBe(false);
    });

    it("loading の知らせの中で key を替えても、呼んだときの key に保存する", () => {
      const core = new StorageCore();
      core.key = "a";
      core.addEventListener("wcs-storage:loading-changed", first(() => { core.key = "b"; }));
      core.save("for a");
      expect(localStorage.getItem("a")).toBe("for a");
      expect(localStorage.getItem("b")).toBeNull();
    });

    it("loading の知らせの中の save が失敗したら、その失敗が残る", () => {
      const core = new StorageCore();
      core.key = "k";
      const loop: Record<string, unknown> = {};
      loop.self = loop;
      core.addEventListener("wcs-storage:loading-changed", first(() => core.save(loop)));
      core.save("first");
      expect(core.error).toMatchObject({ operation: "save" });
      expect(core.value).toBe("first");
      expect(core.loading).toBe(false);
    });

    it("ほかのタブの値を知らせる途中で保存したら、value の最後の知らせは保存した値", () => {
      const core = new StorageCore();
      core.key = "k";
      core.startSync();
      const loop: Record<string, unknown> = {};
      loop.self = loop;
      core.save(loop);
      expect(core.error).not.toBeNull();
      const values: unknown[] = [];
      core.addEventListener("wcs-storage:value-changed", (e) => values.push((e as CustomEvent).detail));
      core.addEventListener("wcs-storage:error", first(() => core.save("mine")));
      window.dispatchEvent(new StorageEvent("storage", { key: "k", newValue: JSON.stringify("theirs"), storageArea: localStorage }));
      expect(core.value).toBe("mine");
      expect(values.at(-1)).toBe("mine");
      core.stopSync();
    });
  });
});
