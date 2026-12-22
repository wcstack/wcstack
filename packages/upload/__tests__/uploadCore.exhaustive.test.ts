import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ask, exploreOneOperation, type Call, type Env, type OneOperation } from "../../../test-support/io-patterns/one-operation";
import { UploadCore } from "../src/core/UploadCore";
import { createMockFile } from "./helpers/mockXhr";

/**
 * UploadCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 */

interface Model { value: number; status: number; error: string | null; progress: number }
let env: Env<UploadCore>;
const FILES = [createMockFile("a.txt", 1, "text/plain")];

const config = (Core: typeof UploadCore): OneOperation<UploadCore, Model> => ({
  prefix: "wcs-upload:",
  make: () => new Core(),
  outputs: {
    "loading-changed": [["loading", (d) => d]],
    "progress": [["progress", (d) => d]],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
    "response": [["value", (d) => d.value]], // status は HTTP エラーでは知らせない（README の「Status」のとおり）
  },
  policy: "latest",
  starts: { upload: (core, id) => core.upload(`/${id}`, FILES) },
  abort: (core) => core.abort(),
  answers: { ok: { finishing: true }, refuse: { finishing: true }, drop: { finishing: true }, half: { finishing: false } },
  apply: (m, what, id) => what === "ok" ? { ...m, value: id, status: 200, progress: 100 }
    : what === "refuse" ? { ...m, status: 500, error: "HTTP 500 no" }
    : what === "drop" ? { ...m, error: "Network error" }
    : what === "half" ? { ...m, progress: 50 }
    : what === "abort" ? m
    : { ...m, error: null, progress: 0 },
  read: (core) => ({ value: Number(core.value ?? 0), status: core.status, error: core.errorInfo?.message ?? null, progress: core.progress }),
  // 止められた実行は、その先を書かない: 送り終えた知らせの中で次を始めると前の応答は value に出ず、
  // 始まる途中で取り消すと、前の結果がまだ残っている
  written: (before, how, on) => on === "progress" && how !== "half" ? { ...before, progress: how === "ok" ? 100 : 0 }
    : how === "start" && on === "loading-changed" ? before : null,
  first: { value: 0, status: 0, error: null, progress: 0 },
});
/** 要求の数（CI）。`CORE_CALLS` で変えられる。 */
const LIMIT = Number(process.env.CORE_CALLS ?? 2);
const run = (Core: typeof UploadCore, reentrant: boolean, calls = LIMIT, depth?: number) =>
  exploreOneOperation(config(Core), { calls, reentrant, depth, onEnv: (e) => { env = e; } });

beforeEach(() => {
  vi.stubGlobal("XMLHttpRequest", class extends EventTarget {
    readonly upload = new EventTarget();
    status = 0;
    statusText = "";
    responseText = "";
    private id = 0;
    private call: Call | null = null;
    open(_method: string, url: string): void { this.id = Number(url.slice(1)); }
    getResponseHeader(): null { return null; }
    send(): void {
      this.call = ask(env, this.id, (how) => {
        if (how === "half") {
          this.upload.dispatchEvent(Object.assign(new Event("progress"), { lengthComputable: true, loaded: 1, total: 2 }));
          return;
        }
        this.call = null;
        if (how !== "drop") Object.assign(this, how === "ok" ? { status: 200, responseText: String(this.id) } : { status: 500, statusText: "no" });
        this.dispatchEvent(new Event(how === "drop" ? "error" : "load"));
      });
    }
    /** 送信中のものだけが、その場で abort を発火する（仕様のとおり、同期）。 */
    abort(): void {
      if (!this.call) return;
      this.call.answer = null;
      this.call = null;
      this.dispatchEvent(new Event("abort"));
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("UploadCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(UploadCore, reentrant);
      if (process.env.CORE_CALLS) console.info(`UploadCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 止められた実行も書く", async () => {
    class Broken extends (UploadCore as any) {
      _commitStep(_ticket: unknown, step: () => void): void { step(); }
    }
    const { broken } = await run(Broken as unknown as typeof UploadCore, true, 2, 3);
    expect(broken.get("LoadingWhileRunning")).toBe("upload → ok(1){progress: upload}");
  }, 60_000);

  it("壊した版: 取り消した後で、送信中の XHR を手放す", async () => {
    class Broken extends (UploadCore as any) {
      _abortXhr(): void {
        (this as any)._xhr?.abort();
        (this as any)._xhr = null;
      }
    }
    const { broken } = await run(Broken as unknown as typeof UploadCore, true, 2, 3);
    expect(broken.get("LatestWins")).toBe("upload → abort{loading-changed: upload} → abort");
  }, 60_000);
});
