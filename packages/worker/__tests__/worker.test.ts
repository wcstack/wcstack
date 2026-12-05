import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { WcsWorker } from "../src/components/Worker.js";
import { registerComponents } from "../src/registerComponents.js";
import { FakeWorker, installWorker, restoreWorker } from "./mocks.js";

registerComponents();

function makeElement(attrs: Record<string, string> = {}): WcsWorker {
  const el = document.createElement("wcs-worker") as WcsWorker;
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

beforeEach(() => {
  installWorker();
  document.body.innerHTML = "";
});

afterEach(() => {
  restoreWorker();
  vi.useRealTimers();
});

describe("WcsWorker - 属性アクセサ", () => {
  it("src / type / name の getter/setter が属性をリフレクトする", () => {
    const el = makeElement();
    el.src = "w.js";
    el.type = "classic";
    el.name = "job";
    expect(el.getAttribute("src")).toBe("w.js");
    expect(el.getAttribute("type")).toBe("classic");
    expect(el.getAttribute("name")).toBe("job");
    expect(el.src).toBe("w.js");
    expect(el.type).toBe("classic");
    expect(el.name).toBe("job");
  });

  it("type は classic 以外は module に正規化される", () => {
    const el = makeElement();
    expect(el.type).toBe("module");
    el.setAttribute("type", "weird");
    expect(el.type).toBe("module");
  });

  it("空属性の既定値", () => {
    const el = makeElement();
    expect(el.src).toBe("");
    expect(el.name).toBe("");
  });

  it("boolean 属性 (manual / keep-alive / restart-on-error) の setter", () => {
    const el = makeElement();
    el.manual = true;
    el.keepAlive = true;
    el.restartOnError = true;
    expect(el.hasAttribute("manual")).toBe(true);
    expect(el.hasAttribute("keep-alive")).toBe(true);
    expect(el.hasAttribute("restart-on-error")).toBe(true);
    el.manual = false;
    el.keepAlive = false;
    el.restartOnError = false;
    expect(el.hasAttribute("manual")).toBe(false);
    expect(el.hasAttribute("keep-alive")).toBe(false);
    expect(el.hasAttribute("restart-on-error")).toBe(false);
  });

  it("maxRestarts は数値・既定 Infinity・NaN フォールバック", () => {
    const el = makeElement();
    expect(el.maxRestarts).toBe(Infinity);
    el.maxRestarts = 5;
    expect(el.maxRestarts).toBe(5);
    el.setAttribute("max-restarts", "abc");
    expect(el.maxRestarts).toBe(Infinity);
    el.setAttribute("max-restarts", "Infinity");
    expect(el.maxRestarts).toBe(Infinity);
  });

  it("maxRestarts の負数はそのまま透過し restart 完全抑止になる（観測可能挙動）", () => {
    const el = makeElement();
    // parseInt("-1", 10) === -1（NaN ではない）。Core 側で _restartCount(0) < -1
    // が常に false となり restart が一切起きない、観測可能な値として固定する。
    el.setAttribute("max-restarts", "-1");
    expect(el.maxRestarts).toBe(-1);
  });

  it("maxRestarts の空文字は既定 Infinity にフォールバック", () => {
    const el = makeElement();
    // 空文字は falsy なので parseInt を通らず Infinity 既定に落ちる。
    el.setAttribute("max-restarts", "");
    expect(el.maxRestarts).toBe(Infinity);
  });

  it("restartInterval は数値・既定 0・NaN フォールバック", () => {
    const el = makeElement();
    expect(el.restartInterval).toBe(0);
    el.restartInterval = 250;
    expect(el.restartInterval).toBe(250);
    el.setAttribute("restart-interval", "abc");
    expect(el.restartInterval).toBe(0);
  });

  it("restartInterval の負数はそのまま透過する", () => {
    const el = makeElement();
    // parseInt("-1", 10) === -1（NaN ではない）。setTimeout は負値を 0 と扱うため
    // 実害はないが getter は素直に透過させる契約を固定する。
    el.setAttribute("restart-interval", "-1");
    expect(el.restartInterval).toBe(-1);
  });

  it("restartInterval の空文字は既定 0 にフォールバック", () => {
    const el = makeElement();
    // 空文字は falsy なので parseInt を通らず 0 既定に落ちる。
    el.setAttribute("restart-interval", "");
    expect(el.restartInterval).toBe(0);
  });

  it("undefined はマークアップに書かれた属性へ戻し、null は属性を外す（P1 / P2）", () => {
    const host = document.createElement("div");
    host.innerHTML = '<wcs-worker src="a.js" type="classic" name="job" manual keep-alive restart-on-error max-restarts="3" restart-interval="100"></wcs-worker>';
    const el = host.firstElementChild as WcsWorker;
    el.src = "b.js";
    el.type = "module";
    el.name = "other";
    el.manual = false;
    el.keepAlive = false;
    el.restartOnError = false;
    el.maxRestarts = 9;
    el.restartInterval = 900;
    el.src = undefined;
    el.type = undefined;
    el.name = undefined;
    el.manual = undefined;
    el.keepAlive = undefined;
    el.restartOnError = undefined;
    el.maxRestarts = undefined;
    el.restartInterval = undefined;
    expect(el.src).toBe("a.js");
    expect(el.type).toBe("classic");
    expect(el.name).toBe("job");
    expect(el.manual).toBe(true);
    expect(el.keepAlive).toBe(true);
    expect(el.restartOnError).toBe(true);
    expect(el.maxRestarts).toBe(3);
    expect(el.restartInterval).toBe(100);
    el.src = null;
    el.type = null;
    el.name = null;
    el.manual = null;
    el.keepAlive = null;
    el.restartOnError = null;
    el.maxRestarts = null;
    el.restartInterval = null;
    for (const attr of ["src", "type", "name", "manual", "keep-alive", "restart-on-error", "max-restarts", "restart-interval"]) {
      expect(el.hasAttribute(attr)).toBe(false);
    }
    expect(el.type).toBe("module");
    expect(el.maxRestarts).toBe(Infinity);
    expect(el.restartInterval).toBe(0);
  });
});

describe("WcsWorker - 自動起動とライフサイクル", () => {
  it("connect 時に src があれば自動 spawn する", () => {
    const el = makeElement({ src: "w.js" });
    document.body.appendChild(el);
    expect(FakeWorker.created).toHaveLength(1);
    expect(el.running).toBe(true);
  });

  it("name 属性が Worker コンストラクタに渡る", () => {
    const el = makeElement({ src: "w.js", name: "job" });
    document.body.appendChild(el);
    expect(FakeWorker.last?.options?.name).toBe("job");
  });

  it("manual なら自動 spawn しない", () => {
    const el = makeElement({ src: "w.js", manual: "" });
    document.body.appendChild(el);
    expect(FakeWorker.created).toHaveLength(0);
  });

  it("src 無しでは spawn しない", () => {
    const el = makeElement();
    document.body.appendChild(el);
    expect(FakeWorker.created).toHaveLength(0);
  });

  // router は遷移で同じノードを入れ直し、state は新しい params からの src をマイクロタスクで書く
  // （timing-and-firing-contract §23、docs/seam-apps.md の shift-desk）
  describe("入れ直しはマイクロタスクで、そのときの src で起動する", () => {
    const flush = (): Promise<void> => new Promise((r) => queueMicrotask(r));

    it("入れ直しの間に src が書かれると、前の src を起動せず、新しい src を 1 回だけ起動する", async () => {
      const el = makeElement({ src: "a.js" });
      document.body.appendChild(el);
      queueMicrotask(() => { el.src = "b.js"; });
      el.remove();
      document.body.appendChild(el);
      await flush();
      await flush();
      expect(FakeWorker.created.map((w) => w.src)).toEqual(["a.js", "b.js"]);
    });

    it("同じタスクで 2 回入れ直しても 1 回だけ起動し、manual が書かれれば起動しない", async () => {
      const el = makeElement({ src: "a.js" });
      document.body.appendChild(el);
      el.remove();
      document.body.appendChild(el);
      el.remove();
      document.body.appendChild(el);
      await flush();
      expect(FakeWorker.created).toHaveLength(2);
      el.remove();
      document.body.appendChild(el);
      el.manual = true;
      await flush();
      expect(FakeWorker.created).toHaveLength(2);
    });

    it("入れ直しと同じタスクの terminate() は起動させず、start() は 1 回だけ起動する", async () => {
      const el = makeElement({ src: "a.js" });
      document.body.appendChild(el);
      el.remove();
      document.body.appendChild(el);
      el.terminate();
      await flush();
      expect(FakeWorker.created).toHaveLength(1);
      el.remove();
      document.body.appendChild(el);
      el.start();
      await flush();
      expect(FakeWorker.created).toHaveLength(2);
    });

    it("起動の前に外した要素は起動しない", async () => {
      const el = makeElement({ src: "a.js" });
      document.body.appendChild(el);
      el.remove();
      document.body.appendChild(el);
      el.remove();
      await flush();
      expect(FakeWorker.created).toHaveLength(1);
    });
  });

  it("接続後の src 属性変更で再 spawn する", () => {
    const el = makeElement();
    document.body.appendChild(el);
    el.setAttribute("src", "w.js");
    expect(FakeWorker.created).toHaveLength(1);
  });

  it("manual だと src 変更で spawn しない", () => {
    const el = makeElement({ manual: "" });
    document.body.appendChild(el);
    el.setAttribute("src", "w.js");
    expect(FakeWorker.created).toHaveLength(0);
  });

  it("未接続での src 設定は spawn しない", () => {
    const el = makeElement();
    el.setAttribute("src", "w.js");
    expect(FakeWorker.created).toHaveLength(0);
  });

  it("src 属性の除去 (newValue=null) では spawn しない", () => {
    const el = makeElement({ src: "w.js" });
    document.body.appendChild(el);
    expect(FakeWorker.created).toHaveLength(1);
    el.removeAttribute("src");
    expect(FakeWorker.created).toHaveLength(1);
  });

  it("接続中の src に undefined を書くとマークアップの src で再 spawn し、null では spawn しない", () => {
    const host = document.createElement("div");
    host.innerHTML = '<wcs-worker src="a.js"></wcs-worker>';
    const el = host.firstElementChild as WcsWorker;
    document.body.appendChild(host);
    el.src = "b.js";
    el.src = undefined;
    expect(FakeWorker.created.map((w) => w.src)).toEqual(["a.js", "b.js", "a.js"]);
    el.src = null;
    expect(el.hasAttribute("src")).toBe(false);
    expect(FakeWorker.created).toHaveLength(3);
  });

  it("disconnect で Worker を terminate する（既定）", () => {
    const el = makeElement({ src: "w.js" });
    document.body.appendChild(el);
    const w = FakeWorker.last!;
    el.remove();
    expect(w.terminated).toBe(true);
    expect(el.running).toBe(false);
  });

  it("keep-alive なら disconnect で terminate しない", () => {
    const el = makeElement({ src: "w.js", "keep-alive": "" });
    document.body.appendChild(el);
    const w = FakeWorker.last!;
    el.remove();
    expect(w.terminated).toBe(false);
    expect(el.running).toBe(true);
  });

  it("keep-alive + restart-on-error は保留 restart を disconnect で止めず、detached 要素で再 spawn する（README 記載の意図的リーク）", () => {
    vi.useFakeTimers();
    const el = makeElement({
      src: "w.js",
      "keep-alive": "",
      "restart-on-error": "",
      "restart-interval": "1000",
    });
    document.body.appendChild(el);
    // エラーで restart タイマーが予約される
    FakeWorker.last!.emitError({ message: "boom" });
    expect(FakeWorker.created).toHaveLength(1);
    // disconnect: keep-alive のため dispose() は呼ばれず、保留タイマーはキャンセルされない
    el.remove();
    // タイマー発火 → detached 要素のまま新しい worker が生成される（意図通りのリーク）
    vi.advanceTimersByTime(1000);
    expect(FakeWorker.created).toHaveLength(2);
    expect(el.running).toBe(true);
    // 後始末: 明示 terminate() が唯一の正しい停止方法
    el.terminate();
  });
});

describe("WcsWorker - コマンドと委譲 getter", () => {
  it("start() は restart オプションを Core に渡す", () => {
    vi.useFakeTimers();
    const el = makeElement({ src: "w.js", "restart-on-error": "", "restart-interval": "500" });
    document.body.appendChild(el);
    FakeWorker.last!.emitError({ message: "x" });
    vi.advanceTimersByTime(500);
    expect(FakeWorker.created).toHaveLength(2);
  });

  it("start() は src 無しでは Worker を生成せず Core に TypeError を立てさせる", () => {
    const el = makeElement();
    el.start();
    expect(FakeWorker.created).toHaveLength(0);
    // never-throw 契約: Shell でも沈黙せず error にエラーを表面化する
    expect(el.error).toEqual({ name: "TypeError", message: "src is required." });
  });

  it("post() / terminate() を Core に委譲する", () => {
    const el = makeElement({ src: "w.js" });
    document.body.appendChild(el);
    const w = FakeWorker.last!;
    el.post({ a: 1 }, undefined);
    expect(w.posted).toHaveLength(1);
    el.terminate();
    expect(w.terminated).toBe(true);
  });

  it("message / error / running を Core から委譲して読む", () => {
    const el = makeElement({ src: "w.js" });
    document.body.appendChild(el);
    FakeWorker.last!.emitMessage("hi");
    expect(el.message).toBe("hi");
    expect(el.error).toBeNull();
    expect(el.running).toBe(true);
  });

  it("errorInfo が Shell ゲッター経由で Core から読み取れる", () => {
    const el = makeElement({ src: "w.js" });
    document.body.appendChild(el);
    expect(el.errorInfo).toBeNull();
    FakeWorker.last!.emitError({ message: "boom" }); // worker-error / execute
    expect(el.errorInfo).toEqual({
      code: "worker-error", phase: "execute", recoverable: false, message: "boom",
    });
  });
});

describe("WcsWorker - メタ宣言", () => {
  it("wcBindable に properties / inputs / commands を宣言している", () => {
    expect(WcsWorker.wcBindable.properties.map(p => p.name)).toContain("message");
    expect(WcsWorker.wcBindable.properties.map(p => p.name)).toContain("errorInfo");
    expect(WcsWorker.wcBindable.inputs?.map(i => i.name)).toContain("src");
    expect(WcsWorker.wcBindable.commands?.map(c => c.name)).toEqual(["start", "post", "terminate"]);
  });

  it("post は running を要る（wc-bindable 0.11 の requires。Core から継ぐ）。名前は宣言したメンバー", () => {
    const decl = WcsWorker.wcBindable;
    expect(decl.commands!.filter(c => c.requires).map(c => [c.name, c.requires])).toEqual([["post", ["running"]]]);
    const members = [...decl.properties.map(p => p.name), ...(decl.inputs ?? []).map(i => i.name)];
    for (const c of decl.commands!) for (const r of c.requires ?? []) expect(members, `${c.name} → ${r}`).toContain(r);
  });

  it("observedAttributes は src を監視する", () => {
    expect(WcsWorker.observedAttributes).toEqual(["src"]);
  });
});

describe("WcsWorker - SSR (connectedCallbackPromise)", () => {
  it("hasConnectedCallbackPromise=true で connectedCallbackPromise が解決する", async () => {
    const el = makeElement({ src: "w.js" });
    expect((el.constructor as typeof WcsWorker).hasConnectedCallbackPromise).toBe(true);
    // connect 前は既定の解決済み Promise
    await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
    document.body.appendChild(el);
    // connect 後は _core.observe() で裏付けられた解決済み Promise
    await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
  });
});
