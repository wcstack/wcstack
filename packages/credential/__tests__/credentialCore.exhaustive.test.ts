import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ask, exploreOneOperation, type Env, type OneOperation } from "../../../test-support/io-patterns/one-operation";
import { CredentialCore } from "../src/core/CredentialCore";
import { installGet, installPreventSilentAccess, installStore, removeCredentials } from "./mocks";

/**
 * CredentialCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * `preventSilentAccess()` はレーンの外にあり、終わったときに error だけを書く。
 */

interface Model { value: number; error: string | null; cancelled: boolean }
let env: Env<CredentialCore>;

const config = (Core: typeof CredentialCore): OneOperation<CredentialCore, Model> => ({
  prefix: "wcs-credential:",
  make: () => new Core(),
  outputs: {
    "loading-changed": [["loading", (d) => d]],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
    "cancelled-changed": [["cancelled", (d) => d]],
    "complete": [["value", (d) => d.value]],
  },
  policy: "latest",
  starts: {
    get: (core, id) => core.get({ id } as object),
    store: (core, id) => core.store({ id: String(id), password: "p" }),
  },
  aside: { silent: (core) => core.preventSilentAccess() },
  answers: { ok: { finishing: true }, close: { finishing: true }, fail: { finishing: true } },
  apply: (m, what, id) => what === "ok" ? { ...m, value: id }
    : what === "close" ? { ...m, cancelled: true }
    : what === "silent:ok" ? { ...m, error: null }
    : what === "fail" || what.startsWith("silent:") ? { ...m, error: `fail ${id}` }
    : { ...m, error: null, cancelled: false },
  read: (core) => ({ value: Number(core.value?.id ?? 0), error: core.errorInfo?.message ?? null, cancelled: core.cancelled }),
  first: { value: 0, error: null, cancelled: false },
});
/** 要求の数（CI）。`CORE_CALLS` で変えられる。 */
const LIMIT = Number(process.env.CORE_CALLS ?? 2);
const run = (Core: typeof CredentialCore, reentrant: boolean, calls = LIMIT, depth?: number) =>
  exploreOneOperation(config(Core), { calls, reentrant, depth, onEnv: (e) => { env = e; } });

beforeEach(() => {
  const answer = (id: number, value: unknown): Promise<any> => new Promise((resolve, reject) => {
    ask(env, id, (how) => {
      if (how === "ok") resolve(value);
      else reject(Object.assign(new Error(`fail ${id}`), how === "close" ? { name: "NotAllowedError" } : {}));
    });
  });
  installGet(({ id }) => answer(id, { id: String(id), type: "password" }));
  installStore(({ id }) => answer(Number(id), undefined));
  installPreventSilentAccess(() => answer(env.calls.findLast((c) => !c.lane)!.id, undefined));
});
afterEach(removeCredentials);

describe("CredentialCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(CredentialCore, reentrant);
      if (process.env.CORE_CALLS) console.info(`CredentialCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 止められた実行も書く", async () => {
    class Broken extends (CredentialCore as any) {
      _commitStep(_ticket: unknown, step: () => void): void { step(); }
    }
    const { broken } = await run(Broken as unknown as typeof CredentialCore, true, 2, 3);
    expect(broken.get("LoadingWhileRunning")).toBe("get → ok(1){complete: get}");
  }, 60_000);

  it("壊した版: error を、置き換わった後でも知らせる（#952 の形）", async () => {
    class Broken extends (CredentialCore as any) {
      _setError(error: any, info: any): void {
        const self = this as any;
        self._commitErrorInfo(info);
        if (self._error === error) return;
        self._error = error;
        self._target.dispatchEvent(new CustomEvent("wcs-credential:error", { detail: error, bubbles: true }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof CredentialCore, true, 2, 3);
    expect(broken.get("PairAgrees")).toBe("get → fail(1){error-info-changed: get}");
  }, 60_000);
});
