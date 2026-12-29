import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { bootstrapState, getBindingsReady } from "@wcstack/state";
import { StorageCore } from "../src/core/StorageCore";
import { registerComponents } from "../src/registerComponents";

/**
 * 保存されていたものを受け取る前に確かめる口（`json` / `validate` / `rejected`、issue #945）。
 * 後半は実物の @wcstack/state（隣の dist）に束ね、issue の 3 つの壊れたデータを通す。
 */
const KEY = "tasks";
const isTasks = (v: unknown): boolean => Array.isArray(v) && v.every((t) => typeof t?.name === "string");
const flush = (): Promise<void> => new Promise((r) => setTimeout(r));

beforeEach(() => localStorage.clear());
afterEach(() => { document.body.innerHTML = ""; localStorage.clear(); });

describe("StorageCore の json / validate / rejected", () => {
  const core = (stored: string | null, set: Partial<StorageCore> = {}): { core: StorageCore; log: string[] } => {
    if (stored !== null) localStorage.setItem(KEY, stored);
    const c = new StorageCore();
    const log: string[] = [];
    for (const name of ["value-changed", "rejected-changed", "error-info-changed"]) {
      c.addEventListener(`wcs-storage:${name}`, (e) => {
        const d = (e as CustomEvent).detail;
        log.push(`${name.replace("-changed", "")}=${name === "error-info-changed" ? d?.code : JSON.stringify(d)}`);
      });
    }
    c.key = KEY;
    Object.assign(c, set);
    return { core: c, log };
  };

  it("既定は 5.0 と同じ: JSON でない文字列はその文字列が値で、rejected は null", () => {
    const { core: c, log } = core("[{");
    expect(c.load()).toBe("[{");
    expect([c.json, c.validate, c.rejected, c.error]).toEqual([false, null, null, null]);
    expect(log).toEqual(['value="[{"']);
  });

  it("json: JSON でない文字列は拒む。値は無く、rejected に元の文字列、errorInfo は invalid-data", () => {
    const { core: c, log } = core("[{", { json: true });
    expect(c.load()).toBeUndefined();
    expect(c.value).toBeUndefined();
    expect(c.rejected).toBe("[{");
    expect(c.error).toEqual({ operation: "load", message: 'The text stored under "tasks" is not JSON.' });
    expect(c.errorInfo).toMatchObject({ code: "invalid-data", phase: "execute", recoverable: false });
    // rejected・value・errorInfo の順に知らせる
    expect(log).toEqual(['rejected="[{"', "value=null", "error-info=invalid-data"]);
    expect(localStorage.getItem(KEY)).toBe("[{"); // 読むだけでは消さない
    expect(c.loading).toBe(false);
  });

  it("json: 文字列も JSON で保存し、自分で読み戻せる（付けなければ今までどおりそのまま）", () => {
    const { core: c } = core(null, { json: true });
    c.save("hello");
    expect(localStorage.getItem(KEY)).toBe('"hello"');
    expect(c.load()).toBe("hello");
    expect(c.rejected).toBeNull();
    c.json = false;
    c.save("hello");
    expect(localStorage.getItem(KEY)).toBe("hello");
  });

  it("validate: false・投げる・関数でない値", () => {
    const { core: c } = core('{"version":1}', { validate: isTasks });
    expect(c.load()).toBeUndefined();
    expect(c.error.message).toBe('`validate` refused what is stored under "tasks".');
    c.validate = () => { throw new Error("boom"); };
    expect(c.rejected).toBe('{"version":1}');
    c.load();
    expect(c.error.message).toBe('`validate` threw on what is stored under "tasks": boom');
    c.validate = () => { throw "text"; };
    c.load();
    expect(c.error.message).toContain(": text");
    c.validate = "x" as never;
    expect(c.validate).toBeNull();
    expect(c.value).toEqual({ version: 1 }); // 確かめるものが無くなり、持っている文字列を受け取る
    expect(c.rejected).toBeNull();
    expect(c.error).toBeNull();
  });

  it("保存の無いキーは拒まない", () => {
    const validate = vi.fn(() => false);
    const { core: c } = core(null, { json: true, validate });
    expect(c.load()).toBeUndefined();
    expect(validate).not.toHaveBeenCalled();
    expect([c.rejected, c.error]).toEqual([null, null]);
  });

  it("validate / json を後から渡すと、読み込んだものを判定し直す。判定が変わらなければ何も知らせない", () => {
    const { core: c, log } = core('[{"name":"a"},null]');
    c.load();
    log.length = 0;
    c.json = true;
    c.validate = (v) => Array.isArray(v);
    expect(log).toEqual([]);
    c.validate = isTasks;
    expect(c.value).toBeUndefined();
    expect(log).toEqual(['rejected="[{\\"name\\":\\"a\\"},null]"', "value=null", "error-info=invalid-data"]);
  });

  it("ページが保存した・置いた・消した値と、キーや type を替えた後は、前の文字列を判定し直さない", () => {
    const changes: ((c: StorageCore) => void)[] = [
      (c) => c.save({ version: 2 }),
      (c) => { c.value = { version: 2 }; },
      (c) => c.remove(),
      (c) => { c.key = "other"; },
      (c) => { c.type = "session"; },
    ];
    for (const change of changes) {
      const { core: c } = core('{"version":1}');
      c.load();
      change(c);
      const value = c.value;
      c.validate = isTasks;
      expect(c.value).toBe(value);
      expect(c.rejected).toBeNull();
    }
  });

  it("rejected は保存しても残り、次に読み込みが通ると null に戻る（error は保存で消える）", () => {
    const { core: c } = core("{", { json: true });
    c.load();
    c.save([]);
    expect([c.error, c.rejected]).toEqual([null, "{"]);
    c.load();
    expect(c.rejected).toBeNull();
  });

  it("rejected を受けた側が次の操作をしたら、拒んだ読み込みの残りは知らせない", () => {
    const { core: c } = core("{", { json: true });
    const values: unknown[] = [];
    c.addEventListener("wcs-storage:value-changed", (e) => values.push((e as CustomEvent).detail));
    c.addEventListener("wcs-storage:rejected-changed", () => c.save(["kept"]), { once: true });
    c.load();
    expect(values).toEqual([["kept"]]);
    expect(c.value).toEqual(["kept"]);
    expect(c.error).toBeNull();
    expect(c.loading).toBe(false);
  });

  it("まだ値が無いときに別タブの値を拒んでも、value の変更は知らせない", () => {
    const { core: c } = core(null, { json: true });
    const changed = vi.fn();
    c.addEventListener("wcs-storage:value-changed", changed);
    c.startSync();
    try {
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: "{" }));
      expect(c.rejected).toBe("{");
      expect(c.value).toBeUndefined();
      expect(changed).not.toHaveBeenCalled();
    } finally {
      c.dispose();
    }
  });

  it("別タブから正常値が届き、rejected が消えた通知の中で保存に失敗したら、その失敗を残す", () => {
    const { core: c } = core("{", { json: true });
    c.load();
    expect(c.rejected).toBe("{");
    c.startSync();
    try {
      vi.stubGlobal("localStorage", {
        setItem() { throw new DOMException("full", "QuotaExceededError"); },
      });
      const errors: unknown[] = [];
      c.addEventListener("wcs-storage:error", (e) => errors.push((e as CustomEvent).detail?.operation ?? null));
      c.addEventListener("wcs-storage:rejected-changed", () => c.save(["changed"]), { once: true });
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: "[1]" }));
      expect(c.rejected).toBeNull();
      expect(c.value).toEqual([1]);
      expect(c.error?.operation).toBe("save");
      expect(c.errorInfo?.code).toBe("quota-exceeded");
      expect(errors).toEqual([null, "save"]);
    } finally {
      vi.unstubAllGlobals();
      c.dispose();
    }
  });

  it.each([["拒否", "[1]", "{"], ["復旧", "{", "[1]"]])(
    "別タブの値の%sを知らせる間に type が断られたら、そのエラーを残す",
    (_phase, stored, next) => {
      const { core: c } = core(stored, { json: true });
      c.load();
      c.startSync();
      try {
        c.addEventListener("wcs-storage:rejected-changed", () => { c.type = "none" as "local"; }, { once: true });
        window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: next }));
        expect(c.error?.operation).toBe("type");
        expect(c.errorInfo?.code).toBe("invalid-argument");
      } finally {
        c.dispose();
      }
    },
  );

  it("別のタブから壊れた値が届いたら、今の値を保ち、rejected と error で知らせる。次に正しい値が届けば戻る", () => {
    const { core: c } = core('[{"name":"a"}]', { json: true, validate: isTasks });
    c.load();
    c.startSync();
    const arrive = (newValue: string): void => { window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue })); };
    arrive('{"version":2}');
    expect(c.value).toEqual([{ name: "a" }]);
    expect(c.rejected).toBe('{"version":2}');
    expect(c.error).toMatchObject({ operation: "load", message: expect.any(String) });
    expect(c.errorInfo?.code).toBe("invalid-data");
    arrive('[{"name":"b"}]');
    expect(c.value).toEqual([{ name: "b" }]);
    expect([c.rejected, c.error]).toEqual([null, null]);
    // 知らせを受けた側が保存したら、その後に error を書かない
    c.addEventListener("wcs-storage:rejected-changed", () => c.save([]), { once: true });
    arrive("{");
    expect(c.error).toBeNull();
    c.dispose();
  });
});

describe("<wcs-storage> を state に束ねる（issue #945 の再現）", () => {
  beforeAll(() => { bootstrapState(); registerComponents(); });

  async function open(stored: string, binding = "validate: isTasks; value: tasks; rejected: damaged"): Promise<{ read: (path: string) => any; el: any }> {
    localStorage.setItem(KEY, stored);
    const host = document.createElement("div");
    host.innerHTML = `<wcs-storage storage-key="${KEY}" json data-wcs="${binding}"></wcs-storage><wcs-state></wcs-state>`;
    document.body.appendChild(host);
    const stateEl = host.querySelector("wcs-state") as any;
    stateEl.setInitialState({ tasks: [{ name: "初期" }], damaged: null, isTasks });
    await stateEl.connectedCallbackPromise;
    await getBindingsReady(document);
    await flush();
    return {
      el: host.querySelector("wcs-storage"),
      read: (path) => { let v: any; stateEl.createState("readonly", (s: any) => { v = s.$resolve(path, []); }); return v; },
    };
  }

  it.each([["途中で切れた JSON", '[{"name":"a"},{"na'], ["形の違うデータ", '{"version":1}'], ["要素の壊れた配列", '[{"name":"a"},null]']])(
    "%s: 初期値が残り、damaged に元の文字列が残る", async (_name, stored) => {
      const { read, el } = await open(stored);
      expect(read("tasks")).toEqual([{ name: "初期" }]);
      expect(read("damaged")).toBe(stored);
      expect(el.rejected).toBe(stored);
      expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([{ name: "初期" }]);
    });

  it("正しいデータはそのまま入る", async () => {
    const { read } = await open('[{"name":"a"}]');
    expect(read("tasks")).toEqual([{ name: "a" }]);
    expect(read("damaged")).toBeNull();
  });

  it("validate: を value: の後に書くと、最初の読み込みには効かない（lint の wcs/storage-validate-after-value）", async () => {
    const { read } = await open('{"version":1}', "value: tasks; validate: isTasks; rejected: damaged");
    expect(read("tasks")).not.toEqual([{ name: "初期" }]);
  });

  it("json は属性とプロパティで渡せる。validate / rejected はプロパティ", () => {
    const el = document.createElement("wcs-storage") as any;
    expect([el.json, el.validate, el.rejected]).toEqual([false, null, null]);
    el.json = true;
    expect(el.hasAttribute("json")).toBe(true);
    el.validate = isTasks;
    expect(el.validate).toBe(isTasks);
    el.json = null;
    expect(el.json).toBe(false);
    localStorage.setItem(KEY, "{");
    el.setAttribute("storage-key", KEY);
    document.body.appendChild(el);
    el.validate = null;
    expect(el.value).toBe("{");
    el.setAttribute("json", "");
    expect(el.rejected).toBe("{");
  });
});
