import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ask, exploreOneOperation, type Env, type OneOperation } from "../../../test-support/io-patterns/one-operation";
import { EyedropperCore } from "../src/core/EyedropperCore";
import { removeEyeDropper } from "./mocks";

/**
 * EyedropperCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 */

interface Model { value: number; error: string | null; cancelled: boolean }
let env: Env<EyedropperCore>;

const config = (Core: typeof EyedropperCore): OneOperation<EyedropperCore, Model> => ({
  prefix: "wcs-eyedropper:",
  make: () => new Core(),
  outputs: {
    "loading-changed": [["loading", (d) => d]],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
    "cancelled-changed": [["cancelled", (d) => d]],
    "complete": [["value", (d) => d.value]],
  },
  policy: "latest",
  starts: { open: (core) => core.open() },
  abort: (core) => core.abort(),
  answers: { ok: { finishing: true }, close: { finishing: true }, fail: { finishing: true } },
  apply: (m, what, id) => what === "ok" ? { ...m, value: id }
    : what === "close" || what === "abort" ? { ...m, cancelled: true }
    : what === "fail" ? { ...m, error: `fail ${id}` }
    : { ...m, error: null, cancelled: false },
  read: (core) => ({ value: Number(core.value?.sRGBHex ?? 0), error: core.errorInfo?.message ?? null, cancelled: core.cancelled }),
  first: { value: 0, error: null, cancelled: false },
});
/** 要求の数（CI）。`CORE_CALLS` で変えられる。 */
const LIMIT = Number(process.env.CORE_CALLS ?? 2);
const run = (Core: typeof EyedropperCore, reentrant: boolean, calls = LIMIT, depth?: number) =>
  exploreOneOperation(config(Core), { calls, reentrant, depth, onEnv: (e) => { env = e; } });

beforeEach(() => {
  (globalThis as any).EyeDropper = class {
    open({ signal }: { signal: AbortSignal }): Promise<{ sRGBHex: string }> {
      return new Promise((resolve, reject) => {
        const aborted = (): void => reject(new DOMException("aborted", "AbortError"));
        if (signal.aborted) return aborted();
        const { id } = env.current!; // open() は引数を取らない: 生きた signal で開くのは、今の要求だけ
        const call = ask(env, id, (how) => {
          if (how === "ok") resolve({ sRGBHex: String(id) });
          else reject(Object.assign(new Error(`fail ${id}`), how === "close" ? { name: "AbortError" } : {}));
        });
        signal.addEventListener("abort", () => { call!.answer = null; aborted(); });
      });
    }
  };
});
afterEach(removeEyeDropper);

describe("EyedropperCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(EyedropperCore, reentrant);
      if (process.env.CORE_CALLS) console.info(`EyedropperCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 止められた実行も書く", async () => {
    class Broken extends (EyedropperCore as any) {
      _commitStep(_ticket: unknown, step: () => void): void { step(); }
    }
    const { broken } = await run(Broken as unknown as typeof EyedropperCore, true, 2, 3);
    expect(broken.get("LoadingWhileRunning")).toBe("open → abort{cancelled-changed: open}");
  }, 60_000);

  it("壊した版: error を、置き換わった後でも知らせる（#952 の形）", async () => {
    class Broken extends (EyedropperCore as any) {
      _setError(error: any, info: any): void {
        const self = this as any;
        self._commitErrorInfo(info);
        if (self._error === error) return;
        self._error = error;
        self._target.dispatchEvent(new CustomEvent("wcs-eyedropper:error", { detail: error, bubbles: true }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof EyedropperCore, true, 2, 3);
    expect(broken.get("PairAgrees")).toBe("open → fail(1){error-info-changed: open}");
  }, 60_000);
});
