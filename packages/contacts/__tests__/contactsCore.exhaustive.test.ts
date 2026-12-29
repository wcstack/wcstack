import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ask, exploreOneOperation, type Env, type OneOperation } from "../../../test-support/io-patterns/one-operation";
import { ContactsCore } from "../src/core/ContactsCore";
import { installSelect, removeContacts } from "./mocks";

/**
 * ContactsCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 */

interface Model { value: number; error: string | null; cancelled: boolean }
let env: Env<ContactsCore>;

const config = (Core: typeof ContactsCore): OneOperation<ContactsCore, Model> => ({
  prefix: "wcs-contacts:",
  make: () => new Core(),
  outputs: {
    "loading-changed": [["loading", (d) => d]],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
    "cancelled-changed": [["cancelled", (d) => d]],
    "complete": [["value", (d) => d.value]],
  },
  policy: "exhaust",
  starts: { select: (core, id) => core.select([String(id) as "name"]) },
  answers: { ok: { finishing: true }, close: { finishing: true }, fail: { finishing: true } },
  apply: (m, what, id) => what === "ok" ? { ...m, value: id }
    : what === "close" ? { ...m, cancelled: true }
    : what === "fail" ? { ...m, error: `fail ${id}` }
    : { ...m, error: null, cancelled: false },
  read: (core) => ({ value: Number(core.value?.[0]?.name?.[0] ?? 0), error: core.errorInfo?.message ?? null, cancelled: core.cancelled }),
  first: { value: 0, error: null, cancelled: false },
});
/** 要求の数（CI）。`CORE_CALLS` で変えられる。 */
const LIMIT = Number(process.env.CORE_CALLS ?? 3);
const run = (Core: typeof ContactsCore, reentrant: boolean, calls = LIMIT, depth?: number) =>
  exploreOneOperation(config(Core), { calls, reentrant, depth, onEnv: (e) => { env = e; } });

beforeEach(() => {
  installSelect(([id]) => new Promise((resolve, reject) => {
    ask(env, Number(id), (how) => {
      if (how === "ok") resolve([{ name: [id] }]);
      else if (how === "close") resolve([]); // 選ばずに閉じると、空の配列で終わる
      else reject(new Error(`fail ${id}`));
    });
  }));
});
afterEach(removeContacts);

describe("ContactsCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(ContactsCore, reentrant);
      if (process.env.CORE_CALLS) console.info(`ContactsCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 止められた実行も書く", async () => {
    class Broken extends (ContactsCore as any) {
      _commitStep(_ticket: unknown, step: () => void): void { step(); }
    }
    const { broken } = await run(Broken as unknown as typeof ContactsCore, true, 2, 3);
    expect(broken.get("StaleIsSilent")).toBe("select → close(1) → select{loading-changed: dispose}");
  }, 60_000);

  it("壊した版: 終わりを知らせた後にレーンを空ける（#953）", async () => {
    class Broken extends (ContactsCore as any) {
      _end(ticket: any): void {
        (this as any)._setLoading(false);
        (this as any)._lane.finalize(ticket);
      }
    }
    const { broken } = await run(Broken as unknown as typeof ContactsCore, true, 2, 3);
    expect(broken.get("AsksOnce")).toBe("select → ok(1){loading-changed: select}");
  }, 60_000);
});
