import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { StorageCore } from "../src/core/StorageCore";

/**
 * StorageCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 読み書きは同期で、操作は呼んだその場で終わる。別のタブの保存は、storage イベントで届く。
 *
 * 状態の数を掛け合わせないように、二つに分ける: 1 つの鍵と、2 つの鍵の切り替え。
 */
type Lane = "one key" | "two keys";
const IN: Record<Lane, string[]> = {
  "one key": ["saveA", "saveB", "load", "remove", "set", "refused", "startSync", "stopSync", "dispose", "fill", "other k1"],
  "two keys": ["saveA", "remove", "use1", "use2", "startSync", "other k1", "other k2"],
};
interface World {
  readonly core: StorageCore;
  readonly data: Map<string, string>;
  readonly listeners: Set<(event: unknown) => void>;
  /** 書き込みを断る（容量が尽きた）。 */
  full: boolean;
  /** ゴースト: 鍵ごとに保存されているべき文字列、最後に決まった値と、その失敗、別のタブを聞いているか。 */
  readonly kept: Map<string, string>;
  value: unknown;
  code: string | null;
  synced: boolean;
}
let world: World;
beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => world.data.get(key) ?? null,
    setItem: (key: string, text: string) => { if (world.full) throw new DOMException("full", "QuotaExceededError"); world.data.set(key, text); },
    removeItem: (key: string) => { world.data.delete(key); },
  });
  vi.stubGlobal("MessageChannel", class { port1 = { close() {} }; port2 = { postMessage() {} }; });
  vi.stubGlobal("addEventListener", (_type: string, listener: (event: unknown) => void) => { world.listeners.add(listener); });
  vi.stubGlobal("removeEventListener", (_type: string, listener: (event: unknown) => void) => { world.listeners.delete(listener); });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const read = (w: World): void => { w.value = w.kept.get(w.core.key); w.code = null; };
const config = (Core: typeof StorageCore, lane: Lane): OneResource<World> => {
  const save = (text: string) => (w: World): void => {
    if (w.full) w.code = "quota-exceeded";
    else { w.kept.set(w.core.key, text); read(w); }
    w.core.save(text);
  };
  const use = (key: string) => (w: World): void => { w.core.key = key; read(w); w.core.load(); };
  return {
    prefix: "wcs-storage:",
    outputs: { "value-changed": [["value", (d) => d ?? undefined]] /* CustomEvent の detail は、undefined を null で運ぶ */, "loading-changed": [["loading", (d) => d]], "error": [["error", (d) => d]], "error-info-changed": [["errorInfo", (d) => d]] },
    make() {
      const core = new Core();
      core.key = "k1";
      return { core, data: new Map(), listeners: new Set(), full: false, kept: new Map(), value: undefined, code: null, synced: false };
    },
    commands: {
      saveA: save("a"),
      saveB: save("b"),
      load: (w) => { read(w); w.core.load(); },
      remove: (w) => { w.kept.delete(w.core.key); read(w); w.core.remove(); },
      // 操作ではない書き込みと、断られる呼び出し
      set: (w) => { w.value = "s"; w.core.value = "s"; },
      refused: (w) => { w.code = "invalid-argument"; w.core.type = "none" as "local"; },
      use1: use("k1"),
      use2: use("k2"),
      startSync: (w) => { w.synced = true; w.core.startSync(); },
      stopSync: (w) => { w.synced = false; w.core.stopSync(); },
      dispose: (w) => { w.synced = false; w.core.dispose(); },
    },
    refuses: (_w, command) => !IN[lane].includes(command),
    happens: (w) => Object.fromEntries(Object.entries({
      fill: () => { w.full = !w.full; },
      ...Object.fromEntries(["k1", "k2"].map((key) => [`other ${key}`, () => {
        const text = w.data.get(key) === "c" ? null : "c";
        if (text === null) { w.data.delete(key); w.kept.delete(key); } else { w.data.set(key, text); w.kept.set(key, text); }
        if (w.synced && key === w.core.key) read(w);
        for (const listener of [...w.listeners]) listener({ key, newValue: text });
      }])),
    }).filter(([name]) => IN[lane].includes(name))),
    key: (w) => [[...w.data].sort(), [...w.kept].sort(), w.full, w.core.key, w.core.value, w.value, w.core.loading, w.core.errorInfo?.code, w.code, w.listeners.size, w.synced],
    now: (w) => ({
      KeepsTheLast: JSON.stringify([...w.data].sort()) === JSON.stringify([...w.kept].sort()),
      ValueIsLast: w.core.value === w.value,
      LastArrivalWins: (w.core.errorInfo?.code ?? null) === w.code,
      LoadingIsOver: !w.core.loading,
      ListensOnce: w.listeners.size === (w.synced ? 1 : 0),
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof StorageCore, lane: Lane, reentrant: boolean) => exploreOneResource(config(Core, lane), { reentrant, onWorld: (w) => { world = w; } });

/** 壊した版: イベントの中で次の操作が呼ばれても、自分の続きを知らせる。 */
class TellsOn extends StorageCore {
  constructor() {
    super();
    const core = this as any;
    core._tell = (value: unknown, failure: unknown = null, name?: string): void => {
      core._setLoading(true);
      core._setError(null);
      if (failure === null) core._setValue(value); else core._setError(failure, name);
      core._setLoading(false);
    };
  }
}

describe("StorageCore の全列挙", () => {
  for (const lane of ["one key", "two keys"] as const) for (const reentrant of [false, true]) {
    it(`${lane === "one key" ? "1 つの鍵" : "2 つの鍵"}、再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(StorageCore, lane, reentrant);
      if (process.env.CORE_STATES) console.info(`StorageCore（${lane}）: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版（次の操作の後も、自分の続きを知らせる）は、最短の反例で落ちる", async () => {
    expect([...(await run(TellsOn, "two keys", true)).broken]).toEqual([["ValueIsLast", "saveA{loading-changed: remove}"]]);
  }, 60_000);
});
