import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { WorkerCore } from "../src/core/WorkerCore.js";
import { FakeWorker, installWorker, removeWorker, restoreWorker } from "./mocks.js";

beforeEach(() => {
  installWorker();
});

afterEach(() => {
  restoreWorker();
  vi.useRealTimers();
});

describe("WorkerCore - start / spawn", () => {
  it("start で Worker を生成し running が true になる", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    expect(FakeWorker.created).toHaveLength(1);
    expect(FakeWorker.last?.src).toBe("worker.js");
    expect(FakeWorker.last?.options).toEqual({ type: "module" });
    expect(core.running).toBe(true);
  });

  it("type オプションを Worker に渡す", () => {
    const core = new WorkerCore();
    core.start("worker.js", { type: "classic" });
    expect(FakeWorker.last?.options).toEqual({ type: "classic", name: undefined });
  });

  it("name オプションを Worker コンストラクタに渡す", () => {
    const core = new WorkerCore();
    core.start("worker.js", { name: "job" });
    expect(FakeWorker.last?.options?.name).toBe("job");
  });

  it("name 未指定なら name は undefined（省略扱い）", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    expect(FakeWorker.last?.options?.name).toBeUndefined();
  });

  it("src が空なら TypeError を error に立て、生成しない", () => {
    const core = new WorkerCore();
    core.start("");
    expect(FakeWorker.created).toHaveLength(0);
    expect(core.error).toEqual({ name: "TypeError", message: "src is required." });
    expect(core.running).toBe(false);
  });

  it("同じ src での再 start は冪等（再生成しない）", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    core.start("worker.js");
    expect(FakeWorker.created).toHaveLength(1);
  });

  it("異なる src での start は旧 Worker を terminate して張り替える", () => {
    const core = new WorkerCore();
    core.start("a.js");
    const first = FakeWorker.last!;
    core.start("b.js");
    expect(first.terminated).toBe(true);
    expect(FakeWorker.created).toHaveLength(2);
    expect(FakeWorker.last?.src).toBe("b.js");
  });

  it("Worker コンストラクタが Error を投げたら error に正規化（throw しない）", () => {
    const core = new WorkerCore();
    FakeWorker.nextConstructError = new DOMException("blocked", "SecurityError");
    core.start("worker.js");
    expect(core.error).toEqual({ name: "SecurityError", message: "blocked" });
    expect(core.running).toBe(false);
  });

  it("非 Error が投げられた場合も文字列化して error に立てる", () => {
    const core = new WorkerCore();
    FakeWorker.nextConstructError = "boom";
    core.start("worker.js");
    expect(core.error).toEqual({ name: "Error", message: "boom" });
  });

  it("Worker 未対応環境（コンストラクタ不在）でも spawn 失敗を error に集約", () => {
    const core = new WorkerCore();
    removeWorker();
    core.start("worker.js");
    expect(core.running).toBe(false);
    // `new Worker(...)` で Worker が undefined のとき "Worker is not a constructor"
    // の TypeError が投げられ、_normalizeError がその name/message を保持する。
    // フォールバックが Error 等へ退化したら検知できるよう実挙動を固定する。
    expect(core.error?.name).toBe("TypeError");
    expect(core.error?.message).toMatch(/constructor/);
  });
});

describe("WorkerCore - post", () => {
  it("準備のできていない要素への post を、worker の無い間に 1 回だけ、要素を添えて警告する（[wcs/command-not-ready]）", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const said = () => warn.mock.calls.filter((c) => String(c[0]).includes("[wcs/command-not-ready]"));
      const target = new EventTarget();
      const core = new WorkerCore(target);
      core.post({ a: 1 });
      core.post({ a: 1 });
      expect(said()).toHaveLength(1);
      expect(String(said()[0][0])).toContain("post() was refused: no worker is running, so the message is lost.");
      expect(String(said()[0][0])).toContain("(Said once until a worker starts again.)");
      expect(said()[0][1]).toBe(target);
      // (error にも流れる — 従来どおり)
      expect(core.error).not.toBeNull();
      // 別の要素ではまた言う
      const other = new WorkerCore();
      other.post({ a: 1 });
      expect(said()).toHaveLength(2);
    } finally {
      warn.mockRestore();
    }
  });

  it("worker が動いた後の次の不在では、同じ要素でもまた警告する（[wcs/command-not-ready]）", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const said = () => warn.mock.calls.filter((c) => String(c[0]).includes("[wcs/command-not-ready]"));
      const core = new WorkerCore();
      core.post("morning");
      expect(said()).toHaveLength(1);
      // 起動に失敗しても準備はできていない（同じ不在のうち）
      FakeWorker.nextConstructError = new Error("blocked");
      core.start("worker.js");
      core.post("morning");
      expect(said()).toHaveLength(1);
      // 起動 → 準備ができた
      core.start("worker.js");
      core.post("noon");
      expect(FakeWorker.last?.posted.map((p) => p.data)).toEqual(["noon"]);
      expect(said()).toHaveLength(1);
      // ルートを離れた（dispose）→ 次の不在。その最初の post をまた言い、2 回目は言わない
      core.dispose();
      core.post("afternoon");
      core.post("afternoon");
      expect(said()).toHaveLength(2);
      // terminate も同じ: 起動し直してから止めると、また言う
      core.start("worker.js");
      core.terminate();
      core.post("evening");
      expect(said()).toHaveLength(3);
    } finally {
      warn.mockRestore();
    }
  });
  it("Worker 未起動で post すると InvalidStateError", () => {
    const core = new WorkerCore();
    core.post({ a: 1 });
    expect(core.error).toEqual({
      name: "InvalidStateError",
      message: "Worker is not running. Call start(src) before post().",
    });
  });

  it("起動中は postMessage に委譲する", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    core.post({ a: 1 });
    expect(FakeWorker.last?.posted).toEqual([{ data: { a: 1 }, transfer: undefined }]);
  });

  it("transfer 配列を第2引数として渡す", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    const buf = new ArrayBuffer(8);
    core.post(buf, [buf]);
    expect(FakeWorker.last?.posted[0].transfer).toEqual([buf]);
  });

  it("transfer 指定時は元バッファが detach される（転送=コピーでない）", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    const buf = new ArrayBuffer(8);
    expect(buf.byteLength).toBe(8);
    core.post(buf, [buf]);
    // 実 Worker と同様、転送されたバッファは元コンテキストで detach される。
    expect(buf.byteLength).toBe(0);
  });

  it("空の transfer 配列は transfer なしとして渡す", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    core.post("x", []);
    expect(FakeWorker.last?.posted[0]).toEqual({ data: "x", transfer: undefined });
  });

  it("クローン不能な値は DataCloneError として error に集約", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    core.post(() => {});
    expect(core.error?.name).toBe("DataCloneError");
  });

  it("クローン不能な値の post は、要素を添えて 1 回だけ警告する（[wcs/post-uncloneable]、Vue の toRaw は 1 段だけと案内）", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const target = new EventTarget();
      const core = new WorkerCore(target);
      core.start("worker.js");
      core.post(() => {});
      core.post(() => {});
      const said = warn.mock.calls.filter((c) => String(c[0]).includes("[wcs/post-uncloneable]"));
      expect(said).toHaveLength(1);
      expect(String(said[0][0])).toContain("toRaw() unwraps one level only");
      expect(said[0][1]).toBe(target);
      // ほかの失敗では言わない
      const other = new WorkerCore();
      other.start("worker.js");
      (FakeWorker.last as unknown as { postMessage: () => void }).postMessage = () => { throw new Error("boom"); };
      other.post("x");
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("[wcs/post-uncloneable]"))).toHaveLength(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("start → terminate 後の post は InvalidStateError（順序契約）", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    core.terminate();
    core.post({ a: 1 });
    expect(core.error).toEqual({
      name: "InvalidStateError",
      message: "Worker is not running. Call start(src) before post().",
    });
  });
});

describe("WorkerCore - 受信 (message / messageerror / error)", () => {
  it("worker からの message を取り込み message プロパティに反映", () => {
    const core = new WorkerCore();
    const seen: any[] = [];
    core.start("worker.js");
    (core as any)._target.addEventListener("wcs-worker:message", (e: CustomEvent) => seen.push(e.detail));
    FakeWorker.last!.emitMessage({ result: 42 });
    expect(core.message).toEqual({ result: 42 });
    expect(seen).toEqual([{ result: 42 }]);
  });

  it("同じ値の message でも毎回イベントを再発火する（冪等ガード無し）", () => {
    const core = new WorkerCore();
    const seen: any[] = [];
    core.start("worker.js");
    (core as any)._target.addEventListener("wcs-worker:message", (e: CustomEvent) => seen.push(e.detail));
    FakeWorker.last!.emitMessage("same");
    FakeWorker.last!.emitMessage("same");
    expect(seen).toEqual(["same", "same"]);
  });

  it("messageerror は DataError として error に立てる", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    FakeWorker.last!.emitMessageError();
    expect(core.error).toEqual({
      name: "DataError",
      message: "Failed to deserialize a message received from the worker.",
    });
  });

  it("worker のスクリプトエラーは位置情報込みで error に立てる", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    FakeWorker.last!.emitError({ message: "boom", filename: "worker.js", lineno: 3, colno: 7 });
    expect(core.error).toEqual({
      name: "Error",
      message: "boom",
      filename: "worker.js",
      lineno: 3,
      colno: 7,
    });
  });

  it("message が空のスクリプトエラーは既定メッセージにフォールバック", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    FakeWorker.last!.emitError({});
    expect(core.error?.message).toBe("Worker script error.");
  });
});

describe("WorkerCore - restart-on-error", () => {
  it("restartOnError 無効ならエラーで再生成しない", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    FakeWorker.last!.emitError({ message: "x" });
    expect(FakeWorker.created).toHaveLength(1);
  });

  it("restartOnError 有効なら interval 後に再生成する", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, restartInterval: 1000 });
    FakeWorker.last!.emitError({ message: "x" });
    expect(FakeWorker.created).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(FakeWorker.created).toHaveLength(2);
    expect(core.running).toBe(true);
  });

  it("maxRestarts に達したら再生成しない", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, maxRestarts: 0 });
    FakeWorker.last!.emitError({ message: "x" });
    vi.advanceTimersByTime(0);
    expect(FakeWorker.created).toHaveLength(1);
  });

  it("restartCount は累積（安定稼働してもリセットされず maxRestarts は累積上限）", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, maxRestarts: 1 });
    // 1回目のエラー → 累積1回目の restart（上限内）
    FakeWorker.last!.emitError({ message: "x" });
    vi.advanceTimersByTime(0);
    expect(FakeWorker.created).toHaveLength(2);
    // 再 spawn 後に安定稼働（message を受信）してもカウンタはリセットされない
    FakeWorker.last!.emitMessage("stable");
    // 2回目のエラー → 累積上限に達しているため再生成しない
    FakeWorker.last!.emitError({ message: "y" });
    vi.advanceTimersByTime(0);
    expect(FakeWorker.created).toHaveLength(2);
  });

  it("再 spawn 成功後は error がクリアされ running=true になる", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, restartInterval: 1000 });
    FakeWorker.last!.emitError({ message: "boom", filename: "worker.js", lineno: 1, colno: 1 });
    // エラー直後は error が立ち、まだ旧 worker のまま
    expect(core.error).toEqual({
      name: "Error",
      message: "boom",
      filename: "worker.js",
      lineno: 1,
      colno: 1,
    });
    vi.advanceTimersByTime(1000);
    // 再 spawn 成功 → 正常稼働中なので error はクリアされる
    expect(FakeWorker.created).toHaveLength(2);
    expect(core.running).toBe(true);
    expect(core.error).toBeNull();
  });

  it("再 spawn が失敗した場合は新しい error が立つ（クリアで打ち消されない）", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, restartInterval: 1000 });
    FakeWorker.last!.emitError({ message: "boom" });
    // 再 spawn 時にコンストラクタを失敗させる
    FakeWorker.nextConstructError = new DOMException("blocked", "SecurityError");
    vi.advanceTimersByTime(1000);
    expect(core.running).toBe(false);
    expect(core.error).toEqual({ name: "SecurityError", message: "blocked" });
  });

  it("リスタート待ち中の post は旧 worker に届く", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, restartInterval: 1000 });
    const oldWorker = FakeWorker.last!;
    oldWorker.emitError({ message: "boom" });
    // まだ再 spawn 前: post は現在の（旧）worker に届く
    core.post({ a: 1 });
    expect(oldWorker.posted).toEqual([{ data: { a: 1 }, transfer: undefined }]);
    // 再 spawn 後は新 worker が現在の worker になる
    vi.advanceTimersByTime(1000);
    const newWorker = FakeWorker.last!;
    expect(newWorker).not.toBe(oldWorker);
    core.post({ b: 2 });
    expect(newWorker.posted).toEqual([{ data: { b: 2 }, transfer: undefined }]);
    expect(oldWorker.posted).toHaveLength(1);
  });

  it("再生成待ち中に terminate するとタイマがキャンセルされる", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, restartInterval: 1000 });
    FakeWorker.last!.emitError({ message: "x" });
    core.terminate();
    vi.advanceTimersByTime(1000);
    expect(FakeWorker.created).toHaveLength(1);
    expect(core.running).toBe(false);
  });
});

describe("WorkerCore - terminate / dispose", () => {
  it("terminate で Worker を終了し running を false に", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    const w = FakeWorker.last!;
    core.terminate();
    expect(w.terminated).toBe(true);
    expect(core.running).toBe(false);
  });

  it("未起動での terminate は no-op", () => {
    const core = new WorkerCore();
    expect(() => core.terminate()).not.toThrow();
    expect(core.running).toBe(false);
  });

  it("dispose は Worker を終了し error をリセットするが message は保持", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    FakeWorker.last!.emitMessage("keep");
    FakeWorker.last!.emitError({ message: "x" });
    core.dispose();
    expect(core.running).toBe(false);
    expect(core.error).toBeNull();
    expect(core.message).toBe("keep");
  });

  it("dispose は保留中の restart タイマーをキャンセルし再生成しない", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, restartInterval: 1000 });
    FakeWorker.last!.emitError({ message: "boom" });
    core.dispose();
    vi.advanceTimersByTime(1000);
    expect(FakeWorker.created).toHaveLength(1);
    expect(core.running).toBe(false);
  });
});

describe("WorkerCore - ライフサイクル (ready / observe / dispose の _gen ガード)", () => {
  it("ready は解決済み Promise を返す", async () => {
    const core = new WorkerCore();
    await expect(core.ready).resolves.toBeUndefined();
  });

  it("observe() は ready を返し、冪等に再呼び出しできる", async () => {
    const core = new WorkerCore();
    await expect(core.observe()).resolves.toBeUndefined();
    await expect(core.observe()).resolves.toBeUndefined();
  });

  it("dispose は _gen をインクリメントして進行中の非同期を無効化する", () => {
    const core = new WorkerCore();
    const before = (core as any)._gen;
    core.dispose();
    expect((core as any)._gen).toBe(before + 1);
  });

  it("世代が古い restart タイマーは発火しても再生成しない（_gen ガード）", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("worker.js", { restartOnError: true, restartInterval: 1000 });
    // restart タイマーを予約（スケジュール時の _gen を捕捉）
    FakeWorker.last!.emitError({ message: "boom" });
    expect(FakeWorker.created).toHaveLength(1);
    // タイマーをキャンセルせずに _gen だけを進める（dispose 相当の世代失効を模す）
    (core as any)._gen++;
    vi.advanceTimersByTime(1000);
    // 世代が一致しないため再 spawn は起きない
    expect(FakeWorker.created).toHaveLength(1);
    expect(core.running).toBe(true);
  });
});

describe("WorkerCore - error 同値ガード", () => {
  it("成功した start は null→null の error 通知を抑制する", () => {
    const core = new WorkerCore();
    let count = 0;
    (core as any)._target.addEventListener("wcs-worker:error", () => count++);
    core.start("worker.js"); // _setError(null) but error already null
    expect(count).toBe(0);
    expect(core.error).toBeNull();
  });
});

describe("WorkerCore - errorInfo taxonomy (Phase 6)", () => {
  it("初期状態の errorInfo は null", () => {
    expect(new WorkerCore().errorInfo).toBeNull();
  });

  it("errorInfo は wcBindable property(error の直後)として宣言される", () => {
    const names = WorkerCore.wcBindable.properties.map((p) => p.name);
    expect(names).toContain("errorInfo");
    expect(names.indexOf("errorInfo")).toBe(names.indexOf("error") + 1);
  });

  it("Worker 不在(コンストラクタ TypeError)→ capability-missing / probe / recoverable=false", () => {
    removeWorker();
    const core = new WorkerCore();
    core.start("worker.js");
    // 公開 error shape は不変(TypeAPI "... is not a constructor")。
    expect(core.error?.name).toBe("TypeError");
    expect(core.error?.message).toMatch(/constructor/);
    expect(core.errorInfo).toEqual({
      code: "capability-missing", phase: "probe", recoverable: false, message: core.error!.message,
    });
  });

  it("Worker 未宣言(構築 ReferenceError)→ capability-missing / probe", () => {
    const core = new WorkerCore();
    // 素の Node/SSR で `Worker` 未宣言のとき `new Worker()` は ReferenceError を投げる。
    FakeWorker.nextConstructError = new ReferenceError("Worker is not defined");
    core.start("worker.js");
    expect(core.error).toEqual({ name: "ReferenceError", message: "Worker is not defined" });
    expect(core.errorInfo).toEqual({
      code: "capability-missing", phase: "probe", recoverable: false, message: "Worker is not defined",
    });
  });

  it("src 未指定の検証 TypeError → invalid-argument / start / recoverable=false", () => {
    const core = new WorkerCore();
    core.start("");
    // 公開 error shape は不変。
    expect(core.error).toEqual({ name: "TypeError", message: "src is required." });
    expect(core.errorInfo).toEqual({
      code: "invalid-argument", phase: "start", recoverable: false, message: "src is required.",
    });
  });

  it("worker スクリプトエラー(name=Error)→ worker-error / execute", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    FakeWorker.last!.emitError({ message: "boom" });
    expect(core.errorInfo).toEqual({
      code: "worker-error", phase: "execute", recoverable: false, message: "boom",
    });
  });

  it("messageerror(name=DataError)→ worker-error / execute", () => {
    const core = new WorkerCore();
    core.start("worker.js");
    FakeWorker.last!.emitMessageError();
    expect(core.errorInfo?.code).toBe("worker-error");
    expect(core.errorInfo?.phase).toBe("execute");
  });

  it("未起動 post の InvalidStateError → worker-error / execute", () => {
    const core = new WorkerCore();
    core.post({ a: 1 });
    expect(core.errorInfo?.code).toBe("worker-error");
    expect(core.errorInfo?.phase).toBe("execute");
  });

  it("成功 clear(別 src での start)で errorInfo も null に戻る(mirror clear)", () => {
    const core = new WorkerCore();
    core.start("a.js");
    FakeWorker.last!.emitError({ message: "boom" });
    expect(core.errorInfo).not.toBeNull();
    core.start("b.js"); // 別 src → _setError(null) → errorInfo も null
    expect(core.error).toBeNull();
    expect(core.errorInfo).toBeNull();
  });

  it("dispose は error と errorInfo を null に戻してイベントで知らせる（再起動の null も同値ガードに潰されない）", () => {
    const core = new WorkerCore();
    core.start("a.js");
    FakeWorker.last!.emitError({ message: "boom" });
    expect(core.errorInfo).not.toBeNull();
    const errors: unknown[] = [];
    core.addEventListener("wcs-worker:error", (e) => errors.push((e as CustomEvent).detail));
    const infos: unknown[] = [];
    core.addEventListener("wcs-worker:error-info-changed", (e) => infos.push((e as CustomEvent).detail));
    core.dispose();
    expect(core.error).toBeNull();
    expect(core.errorInfo).toBeNull();
    expect(errors).toEqual([null]);
    expect(infos).toEqual([null]);
  });

  it("errorInfo は error と同期して遷移し、error より前に error-info-changed が流れる", () => {
    const core = new WorkerCore();
    core.start("a.js");
    const order: string[] = [];
    core.addEventListener("wcs-worker:error-info-changed", () => order.push("errorInfo"));
    core.addEventListener("wcs-worker:error", () => order.push("error"));
    FakeWorker.last!.emitError({ message: "x" });
    expect(order).toEqual(["errorInfo", "error"]);
    expect(core.errorInfo).not.toBeNull();
  });
});

describe("イベントの中で呼ばれたコマンド（#953）", () => {
  // happy-dom は once のリスナーを、呼んだ後に外す（標準は呼ぶ前）。中でもう一度発火すると、また呼ばれる
  const onFirst = (core: WorkerCore, event: string, run: () => void, when: (detail: any) => boolean = () => true) => {
    let done = false;
    core.addEventListener(`wcs-worker:${event}`, (e) => {
      if (done || !when((e as CustomEvent).detail)) return;
      done = true;
      run();
    });
  };
  const alive = () => FakeWorker.created.filter((w) => !w.terminated).map((w) => w.src);

  it("エラーのイベントの中で terminate() すると、再起動しない", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("a.js", { restartOnError: true, restartInterval: 100 });
    onFirst(core, "error-info-changed", () => core.terminate());
    FakeWorker.last!.emitError({ message: "boom" });
    vi.advanceTimersByTime(1000);
    expect(FakeWorker.created).toHaveLength(1);
    expect(core.running).toBe(false);
  });

  it("エラーのイベントの中で dispose() しても、外した要素の worker は戻らない", () => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("a.js", { restartOnError: true, restartInterval: 100 });
    onFirst(core, "error", () => core.dispose());
    FakeWorker.last!.emitError({ message: "boom" });
    vi.advanceTimersByTime(1000);
    expect(alive()).toEqual([]);
    expect(core.error).toBeNull();
  });

  it("src を切り替える途中のイベントで別の worker を始めると、動くのは後のほうだけ", () => {
    const core = new WorkerCore();
    core.start("a.js");
    onFirst(core, "running-changed", () => core.start("c.js"));
    core.start("b.js");
    expect(alive()).toEqual(["c.js"]);
    expect(core.running).toBe(true);
  });

  it("前の失敗が消えるイベントの中で terminate() すると、始めない", () => {
    const core = new WorkerCore();
    core.post("x"); // 動いていないので error が残る
    onFirst(core, "error", () => core.terminate());
    core.start("a.js");
    expect(FakeWorker.created).toHaveLength(0);
  });

  it.each(["running-changed", "error"])("再起動の途中の %s で terminate() すると、起動し直さない", (event) => {
    vi.useFakeTimers();
    const core = new WorkerCore();
    core.start("a.js", { restartOnError: true, restartInterval: 100 });
    FakeWorker.last!.emitError({ message: "boom" });
    onFirst(core, event, () => core.terminate());
    vi.advanceTimersByTime(1000);
    expect(FakeWorker.created).toHaveLength(1);
    expect(core.running).toBe(false);
  });

  it("dispose() のイベントの中で始めた worker の失敗は消さない", () => {
    const core = new WorkerCore();
    core.start("a.js");
    onFirst(core, "running-changed", () => core.start(""));
    core.dispose();
    expect(core.error?.message).toBe("src is required.");
  });
});
