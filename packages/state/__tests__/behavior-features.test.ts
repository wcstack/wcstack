/**
 * behavior-features.test.ts — 状態の `$behavior`（その木の振る舞い）と `$features`（その状態が要る後付け）、
 * `bootstrapState` の設定の検査（docs/state-engine-rewrite/config-impl-plan.ja.md §2）。
 * 後付けは入れない（core だけ）。`hooks.load` は分割 auto が埋める受け口で、ここでは偽物を置く。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, DirtyStrategy, Engine, getBindingsReady, installFeatures, ssr } from "../src/index";
import { config, getConfig, setConfig } from "../src/config";
import { hooks, loadFeatures } from "../src/hooks";
import { M } from "../src/messages";

// the core's own message (no diagnostics add-on here): [@wcstack/state] #<number> <values>
const core = (id: M) => new RegExp(String.raw`^\[@wcstack/state\] #${id}( |$)`);

const flush = () => new Promise((r) => setTimeout(r, 0));
const make = (state: Record<string, any>) => new Engine(state, new DirtyStrategy());
let seq = 0;

beforeAll(() => {
  bootstrapState();
});
afterEach(() => {
  hooks.load = null;
});

/** A root `<wcs-state>` in a shadow root, `state` set before it connects; not awaited. */
function mountPage(html: string, state: Record<string, any>, attrs = "") {
  const h = document.createElement(`behavior-test-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state${attrs}></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  return { root, el };
}

describe("$behavior", () => {
  it("選べるのは enableMustache だけ。書かなければ true", () => {
    expect(make({}).mustache).toBe(true);
    expect(make({ $behavior: { enableMustache: false } }).mustache).toBe(false);
  });

  it("知らないキー・boolean でない値・オブジェクトでない $behavior（null・配列も）は投げる", () => {
    expect(() => make({ $behavior: { debug: true } })).toThrow(core(M.OptionInvalid));
    expect(() => make({ $behavior: { debug: true } })).toThrow('"$behavior" "debug"');
    expect(() => make({ $behavior: { enableMustache: "no" } })).toThrow('"$behavior" "enableMustache"');
    expect(() => make({ $behavior: 5 })).toThrow('"state" "$behavior"');
    expect(() => make({ $behavior: null })).toThrow('"state" "$behavior"');
    expect(() => make({ $behavior: [] })).toThrow('"state" "$behavior"');
    // undefined is no declaration
    expect(make({ $behavior: undefined }).mustache).toBe(true);
  });

  // 5.0 で外した 2 つ（同じ値のガードと、向きを見る最初の同期は常に有効）は、知らないキーと同じに拒む
  it.each(["sameValueGuard", "enableDirectionalInitialSync"])("5.0 で外した %s は、true と書いても投げる", (key) => {
    expect(() => make({ $behavior: { [key]: true } })).toThrow(core(M.OptionInvalid));
    expect(() => make({ $behavior: { [key]: false } })).toThrow(`"$behavior" "${key}"`);
  });

  it("再セットは同じ $behavior なら通り、変わる（省いて既定に戻るのも）と投げる", () => {
    const e = make({ n: 1, $behavior: { enableMustache: false } });
    e.reset({ n: 2, $behavior: { enableMustache: false } });
    expect(e.proxy.n).toBe(2);
    expect(() => e.reset({ n: 3 })).toThrow(core(M.BehaviorChanged));
    expect(() => e.reset({ n: 3, $behavior: { enableMustache: true } })).toThrow(core(M.BehaviorChanged));
    const d = make({ n: 1 });
    d.reset({ n: 2, $behavior: { enableMustache: true } });
    expect(d.proxy.n).toBe(2);
  });

  it("同じ値（プリミティブ）の書き込みは何も起こさない。どの木でも外せない", () => {
    const e = make({ n: 1 });
    const landed: unknown[] = [];
    hooks.written = (_engine, _p, _row, _old, value) => { landed.push(value); };
    try {
      e.proxy.n = 1;
      e.proxy.n = 2;
    } finally {
      hooks.written = null;
    }
    expect(landed).toEqual([2]);
  });
});

describe("bootstrapState の設定", () => {
  const DEFAULTS = { ...getConfig(), tagNames: { ...getConfig().tagNames } };
  afterEach(() => {
    setConfig(DEFAULTS);
  });

  it("undefined の値は飛ばし、tagNames はオブジェクトだけを受ける", () => {
    setConfig({ locale: undefined, commentForPrefix: "x-for" });
    expect(config.locale).toBe(DEFAULTS.locale);
    expect(config.commentForPrefix).toBe("x-for");
    expect(() => setConfig({ tagNames: "my-state" as any })).toThrow('"bootstrapState" "tagNames"');
    expect(config.tagNames).toEqual(DEFAULTS.tagNames);
  });

  it.each([
    [{ tagNames: null }, "tagNames"],
    [{ tagNames: ["my-state"] }, "tagNames"],
    [{ bindAttributeName: null }, "bindAttributeName"],
    [{ tagNames: { stat: "my-state" } }, "tagNames.stat"],
    [{ tagNames: { state: 1 } }, "tagNames.state"],
  ])("null・配列・定義していないタグ名・文字列でないタグ名は投げる（%#）", (partial, key) => {
    expect(() => setConfig(partial as any)).toThrow(`"bootstrapState" "${key}"`);
  });

  it("投げたときは、ほかの正しい値も当てない（タグ名の undefined は飛ばす）", () => {
    expect(() => setConfig({ commentForPrefix: "x-for", tagNames: { state: "my-state", nope: "x" } } as any)).toThrow('"tagNames.nope"');
    expect(config.commentForPrefix).toBe(DEFAULTS.commentForPrefix);
    expect(config.tagNames).toEqual(DEFAULTS.tagNames);
    setConfig({ tagNames: { state: undefined, ssr: "my-ssr" } });
    expect(config.tagNames).toEqual({ ...DEFAULTS.tagNames, ssr: "my-ssr" });
  });

  it.each(["enableMustache", "sameValueGuard", "enableDirectionalInitialSync", "debug", "commentTextPrefix", "enablePropagationContext"])(
    "4.0 で $behavior へ移ったキー・消えたキー（%s）は投げる",
    (key) => {
      expect(() => setConfig({ [key]: true } as any)).toThrow(core(M.OptionInvalid));
    },
  );
});

describe("on*#delegate: は delegation の後付けが要る（5.0。core だけのページ）", () => {
  it("後付けが無ければ、入れる入口を案内して初期化に失敗する。#delegate の無い on*: は要素で聞く", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el } = mountPage(`<button data-wcs="onclick#delegate: go">x</button>`, { go() {} });
    await expect(el.connectedCallbackPromise).rejects.toThrow("[wcs/feature-not-installed] #delegate needs the add-on @wcstack/state/features/delegation");
    error.mockRestore();
    const seen: unknown[] = [];
    const { root, el: ok } = mountPage(`<button data-wcs="onclick: go">x</button>`, { go(e: Event) { seen.push(e.currentTarget); } });
    await ok.connectedCallbackPromise;
    const button = root.querySelector("button") as HTMLElement;
    button.click();
    expect(seen).toEqual([button]);
  });
});

describe("script-guard の後付けが無い core だけのページ（5.0）", () => {
  it("attr.on*: と href の javascript: の URL を、4.x のとおり書く（全部入りの入口は拒む — script-guard.test.ts）", async () => {
    const { root, el } = mountPage(`<a data-wcs="href: link; attr.onclick: code">x</a>`, { link: "javascript:void(0)", code: "go()" });
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    const a = root.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("javascript:void(0)");
    expect(a.getAttribute("onclick")).toBe("go()");
    expect(hooks.planned).toBeUndefined();
  });
});

describe("$features（読み込む口が無い: 全部入り・バンドラは検査だけ）", () => {
  it("入っていない名前は、入れる入口を案内して初期化に失敗する", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { el } = mountPage(``, { $features: ["temporal"] });
    await expect(el.connectedCallbackPromise).rejects.toThrow("[wcs/feature-not-installed] $features needs the add-on @wcstack/state/features/temporal");
    error.mockRestore();
  });

  it("別の写しのエンジンの後付け（hooks が別物）は入れずに投げ、名前も入ったことにしない", () => {
    const install = vi.fn();
    expect(() => installFeatures([{ name: "fake-foreign", hooks: {}, install }])).toThrow(
      '[wcs/feature-foreign] The add-on "fake-foreign" is from another copy of @wcstack/state',
    );
    expect(install).not.toHaveBeenCalled();
    expect(() => make({ $features: ["fake-foreign"] })).toThrow("[wcs/feature-not-installed]");
  });

  it("入っている名前は通り、配列でなければ投げる", () => {
    installFeatures([{ name: "fake-installed", hooks, install() {} }]);
    expect(make({ $features: ["fake-installed"] }).proxy).toBeDefined();
    expect(() => make({ $features: "fake-installed" })).toThrow(core(M.FeaturesNotArray));
  });

  it("再セットは同期なので、検査だけをする", async () => {
    const { el } = mountPage(``, { n: 1 });
    await el.connectedCallbackPromise;
    expect(() => el.setInitialState({ n: 2, $features: ["fake-missing"] })).toThrow("[wcs/feature-not-installed]");
  });
});

describe("loadFeatures と hooks.load（分割 auto の受け口）", () => {
  it("待つものが無ければ undefined（起動の microtask を増やさない）", () => {
    expect(loadFeatures({ $features: ["fake-a"] })).toBeUndefined();
    hooks.load = vi.fn(async () => {});
    installFeatures([{ name: "fake-there", hooks, install() {} }]);
    expect(loadFeatures({})).toBeUndefined();
    expect(loadFeatures({ $features: "fake-a" })).toBeUndefined();
    expect(loadFeatures({ $features: ["fake-there"] })).toBeUndefined();
    expect(hooks.load).not.toHaveBeenCalled();
  });

  it("足りない名前だけを読み込み、終わってからエンジンを作る", async () => {
    let release!: () => void;
    const load = vi.fn((names: string[]) => new Promise<void>((resolve) => {
      release = () => {
        installFeatures(names.map((name) => ({ name, hooks, install() {} })));
        resolve();
      };
    }));
    hooks.load = load;
    installFeatures([{ name: "fake-have", hooks, install() {} }]);
    const { root, el } = mountPage(`<p>{{ n }}</p>`, { n: 1, $features: ["fake-have", "fake-b", "fake-c"] });
    await flush();
    expect(load).toHaveBeenCalledWith(["fake-b", "fake-c"]);
    expect(el.engine).toBe(null);
    expect(root.querySelector("p")!.textContent).toBe("{{ n }}");
    release();
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    expect(root.querySelector("p")!.textContent).toBe("1");
  });

  it("読み込みの失敗は、その要素の初期化の失敗になる", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    hooks.load = () => Promise.reject(new Error("network down"));
    const { el } = mountPage(``, { $features: ["fake-offline"] });
    await expect(el.connectedCallbackPromise).rejects.toThrow("network down");
    error.mockRestore();
  });

  // installs the real ssr add-on: last in the file
  it("enable-ssr は読み込みの後に検査する（$features で ssr を読み込めば通る）", async () => {
    hooks.load = async (names) => {
      expect(names).toEqual(["ssr"]);
      installFeatures([ssr]);
    };
    const { root, el } = mountPage(`<p>{{ n }}</p>`, { n: 4, $features: ["ssr"] }, " enable-ssr");
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    expect(root.querySelector("p")!.textContent).toBe("4");
  });
});
