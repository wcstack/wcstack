import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { describeReconnectWait } from "../../../test-support/io-patterns/reconnect-wait";
import { WebSocketCore } from "../src/core/WebSocketCore";

// WebSocketモック
class MockWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  readyState = MockWebSocket.CONNECTING;
  url: string;
  protocol = "";

  constructor(url: string, _protocols?: string | string[]) {
    super();
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send = vi.fn();
  close = vi.fn().mockImplementation(function (this: MockWebSocket) {
    this.readyState = MockWebSocket.CLOSING;
  });

  // テストヘルパー: openイベントを発火
  simulateOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  // テストヘルパー: messageイベントを発火
  simulateMessage(data: any): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  // テストヘルパー: errorイベントを発火
  simulateError(): void {
    this.dispatchEvent(new Event("error"));
  }

  // テストヘルパー: closeイベントを発火
  simulateClose(code = 1000, reason = ""): void {
    this.readyState = MockWebSocket.CLOSED;
    this.dispatchEvent(new CloseEvent("close", { code, reason }));
  }

  static instances: MockWebSocket[] = [];
  static resetInstances(): void {
    MockWebSocket.instances = [];
  }
}

describe("WebSocketCore", () => {
  let originalWebSocket: typeof WebSocket;

  beforeEach(() => {
    originalWebSocket = globalThis.WebSocket;
    (globalThis as any).WebSocket = MockWebSocket;
    MockWebSocket.resetInstances();
    // 再接続の待ちは既定で ±50% 揺らぐ（#856）。Math.random が 0.5 なら 1 倍: ここの試験は、待ちをちょうど reconnectInterval で数える
    vi.spyOn(Math, "random").mockReturnValue(0.5);
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  it("EventTargetを継承している", () => {
    const core = new WebSocketCore();
    expect(core).toBeInstanceOf(EventTarget);
  });

  it("wcBindableプロパティが正しく定義されている", () => {
    expect(WebSocketCore.wcBindable.protocol).toBe("wc-bindable");
    expect(WebSocketCore.wcBindable.version).toBe(1);
    expect(WebSocketCore.wcBindable.properties).toHaveLength(7);
    expect(WebSocketCore.wcBindable.properties[0].name).toBe("message");
    expect(WebSocketCore.wcBindable.properties[1].name).toBe("connected");
    expect(WebSocketCore.wcBindable.properties[2].name).toBe("loading");
    expect(WebSocketCore.wcBindable.properties[3].name).toBe("error");
    expect(WebSocketCore.wcBindable.properties[4].name).toBe("errorInfo");
    expect(WebSocketCore.wcBindable.properties[5].name).toBe("readyState");
    expect(WebSocketCore.wcBindable.properties[6].name).toBe("closeInfo");
    expect(WebSocketCore.wcBindable.inputs).toBeUndefined();
    expect(WebSocketCore.wcBindable.commands?.map(command => command.name)).toEqual(["connect", "send", "close"]);
  });

  it("send は connected を要る（wc-bindable 0.11 の requires）。名前は宣言したメンバー", () => {
    const commands = WebSocketCore.wcBindable.commands!;
    expect(commands.filter(c => c.requires).map(c => [c.name, c.requires])).toEqual([["send", ["connected"]]]);
    const members = WebSocketCore.wcBindable.properties.map(p => p.name);
    for (const c of commands) for (const r of c.requires ?? []) expect(members, `${c.name} → ${r}`).toContain(r);
  });

  it("初期状態が正しい", () => {
    const core = new WebSocketCore();
    expect(core.message).toBeNull();
    expect(core.connected).toBe(false);
    expect(core.loading).toBe(false);
    expect(core.error).toBeNull();
    expect(core.readyState).toBe(WebSocket.CLOSED);
  });

  it("HTMLElementではなくEventTargetベースである", () => {
    const core = new WebSocketCore();
    expect(core).toBeInstanceOf(EventTarget);
    expect(core).not.toBeInstanceOf(HTMLElement);
  });

  describe("connect", () => {
    it("url未指定時は例外をスローせず error プロパティに流す", () => {
      const core = new WebSocketCore();
      const errors: any[] = [];
      core.addEventListener("wcs-ws:error", (e) => {
        errors.push((e as CustomEvent).detail);
      });

      expect(() => core.connect("")).not.toThrow();
      expect(core.error).toEqual({ message: "url is required." });
      expect(errors).toEqual([{ message: "url is required." }]);
      // 接続は開始されない
      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it("WebSocket接続を開始する", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");

      expect(MockWebSocket.instances).toHaveLength(1);
      expect(MockWebSocket.instances[0].url).toBe("ws://localhost:8080");
    });

    it("connectでbinaryTypeをソケットに適用する（既定はblob）", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      expect(MockWebSocket.instances[0].binaryType).toBe("blob");
    });

    it("connectでbinaryType=arraybufferをソケットに適用する", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", { binaryType: "arraybuffer" });
      expect(MockWebSocket.instances[0].binaryType).toBe("arraybuffer");
    });

    it("接続開始時にloadingがtrueになる", () => {
      const core = new WebSocketCore();
      const events: boolean[] = [];
      core.addEventListener("wcs-ws:loading-changed", (e) => {
        events.push((e as CustomEvent).detail);
      });

      core.connect("ws://localhost:8080");
      expect(core.loading).toBe(true);
      expect(events).toEqual([true]);
    });

    it("接続開始時にreadyStateがCONNECTINGになる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      expect(core.readyState).toBe(WebSocket.CONNECTING);
    });

    it("protocolsを指定して接続できる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", { protocols: "graphql-ws" });

      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it("既存の接続を閉じてから新しい接続を開始する", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const firstWs = MockWebSocket.instances[0];
      firstWs.simulateOpen();

      core.connect("ws://localhost:9090");
      expect(MockWebSocket.instances).toHaveLength(2);
      expect(firstWs.close).toHaveBeenCalled();
    });
  });

  describe("open", () => {
    it("open時にconnectedがtrueになる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");

      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();

      expect(core.connected).toBe(true);
      expect(core.loading).toBe(false);
      expect(core.readyState).toBe(WebSocket.OPEN);
    });

    it("open時にイベントが発火する", () => {
      const core = new WebSocketCore();
      const connectedEvents: boolean[] = [];
      const loadingEvents: boolean[] = [];
      const errorEvents: any[] = [];

      core.addEventListener("wcs-ws:connected-changed", (e) => {
        connectedEvents.push((e as CustomEvent).detail);
      });
      core.addEventListener("wcs-ws:loading-changed", (e) => {
        loadingEvents.push((e as CustomEvent).detail);
      });
      core.addEventListener("wcs-ws:error", (e) => {
        errorEvents.push((e as CustomEvent).detail);
      });

      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      expect(connectedEvents).toEqual([true]);
      expect(loadingEvents).toEqual([true, false]);
      // 開始時の error(null) クリアは同値ガードで抑止される（error は既に null）
      expect(errorEvents).toEqual([]);
    });
  });

  describe("message", () => {
    it("テキストメッセージを受信する", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      const messages: any[] = [];
      core.addEventListener("wcs-ws:message", (e) => {
        messages.push((e as CustomEvent).detail);
      });

      MockWebSocket.instances[0].simulateMessage("hello");
      expect(core.message).toBe("hello");
      expect(messages).toEqual(["hello"]);
    });

    it("JSONメッセージを自動パースする", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      MockWebSocket.instances[0].simulateMessage('{"type":"ping","count":1}');
      expect(core.message).toEqual({ type: "ping", count: 1 });
    });

    it("不正なJSONはテキストとして扱う", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      MockWebSocket.instances[0].simulateMessage("{invalid json}");
      expect(core.message).toBe("{invalid json}");
    });

    it("非文字列データはそのまま保持する", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      const blob = new Blob(["test"]);
      MockWebSocket.instances[0].simulateMessage(blob);
      expect(core.message).toBe(blob);
    });
  });

  describe("send", () => {
    it("接続済みの場合にメッセージを送信する", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      core.send("hello");
      expect(MockWebSocket.instances[0].send).toHaveBeenCalledWith("hello");
    });

    it("準備のできていない要素への send を、1 回の切断につき 1 回だけ、要素を添えて警告する（[wcs/command-not-ready]）", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const said = () => warn.mock.calls.filter((c) => String(c[0]).includes("[wcs/command-not-ready]"));
        const target = new EventTarget();
        const core = new WebSocketCore(target);
        core.send("hello");
        core.send("hello");
        expect(said()).toHaveLength(1);
        expect(String(said()[0][0])).toContain("send() was refused: the WebSocket is not connected, so the message is lost.");
        expect(String(said()[0][0])).toContain("(Said once until the WebSocket connects again.)");
        expect(said()[0][1]).toBe(target);
        // (error にも流れる — 従来どおり)
        expect(core.error).not.toBeNull();
        // 別の要素ではまた言う
        const other = new WebSocketCore();
        other.send("hello");
        expect(said()).toHaveLength(2);
      } finally {
        warn.mockRestore();
      }
    });

    it("接続が開いた後の次の切断では、同じ要素でもまた警告する（[wcs/command-not-ready]）", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const said = () => warn.mock.calls.filter((c) => String(c[0]).includes("[wcs/command-not-ready]"));
        const core = new WebSocketCore();
        core.send("morning");
        expect(said()).toHaveLength(1);
        // 接続中（まだ開いていない）は同じ切断のうち
        core.connect("ws://localhost:8080");
        core.send("morning");
        expect(said()).toHaveLength(1);
        // 開く → 準備ができた
        MockWebSocket.instances[0].simulateOpen();
        core.send("noon");
        expect(MockWebSocket.instances[0].send).toHaveBeenCalledWith("noon");
        expect(said()).toHaveLength(1);
        // 閉じる → 次の切断。その最初の send をまた言い、2 回目は言わない
        MockWebSocket.instances[0].simulateClose(1000);
        core.send("afternoon");
        core.send("afternoon");
        expect(said()).toHaveLength(2);
        // dispose（ルートを離れた）も次の切断のうち: 開き直すまで言わない
        core.dispose();
        core.send("evening");
        expect(said()).toHaveLength(2);
      } finally {
        warn.mockRestore();
      }
    });
    it("未接続時は例外をスローせず error プロパティに流す", () => {
      const core = new WebSocketCore();
      const errors: any[] = [];
      core.addEventListener("wcs-ws:error", (e) => {
        errors.push((e as CustomEvent).detail);
      });

      expect(() => core.send("hello")).not.toThrow();
      expect(core.error).toEqual({ message: "WebSocket is not connected." });
      expect(errors).toEqual([{ message: "WebSocket is not connected." }]);
    });

    it("OPEN以外のreadyState（CONNECTING）でも送信せず error に流す", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      // simulateOpen を呼ばないため readyState は CONNECTING のまま
      core.send("hello");
      expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled();
      expect(core.error).toEqual({ message: "WebSocket is not connected." });
    });
  });

  describe("close", () => {
    it("接続を閉じる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      core.close();
      expect(MockWebSocket.instances[0].close).toHaveBeenCalled();
    });

    it("codeとreasonを指定して閉じる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      core.close(1000, "normal closure");
      expect(MockWebSocket.instances[0].close).toHaveBeenCalledWith(1000, "normal closure");
    });

    it("close後にconnectedがfalseになる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();

      core.close();
      MockWebSocket.instances[0].simulateClose();

      expect(core.connected).toBe(false);
      expect(core.readyState).toBe(WebSocket.CLOSED);
    });

    it("接続がない場合でもlistener除去で例外にならない", () => {
      const core = new WebSocketCore();

      expect(() => (core as any)._removeListeners()).not.toThrow();
    });
  });

  describe("error", () => {
    it("エラーイベントを処理する", () => {
      const core = new WebSocketCore();
      const errors: any[] = [];
      core.addEventListener("wcs-ws:error", (e) => {
        errors.push((e as CustomEvent).detail);
      });

      core.connect("ws://localhost:8080");
      // _doConnect の error=null クリアは同値ガードで抑止され（error は既に null）、
      // simulateError の error イベントのみ届く
      MockWebSocket.instances[0].simulateError();

      expect(core.error).toBeTruthy();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toBeInstanceOf(Event);
    });
  });

  describe("target injection", () => {
    it("カスタムターゲットにイベントを発火する", () => {
      const customTarget = new EventTarget();
      const core = new WebSocketCore(customTarget);
      const messages: any[] = [];

      customTarget.addEventListener("wcs-ws:message", (e) => {
        messages.push((e as CustomEvent).detail);
      });

      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateMessage("hello");

      expect(messages).toEqual(["hello"]);
    });
  });

  describeReconnectWait((options) => {
    const core = new WebSocketCore();
    MockWebSocket.resetInstances();
    core.connect("ws://localhost:8080", { autoReconnect: true, ...options });
    return {
      attempts: () => MockWebSocket.instances.length,
      open: () => MockWebSocket.instances.at(-1)!.simulateOpen(),
      lose: () => MockWebSocket.instances.at(-1)!.simulateClose(1006),
      close: () => core.close(),
    };
  });

  describe("再接続する close code（reconnectOn、5.1 — #856）", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const reconnects = (code: number, reconnectOn?: string): boolean => {
      MockWebSocket.resetInstances();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", { autoReconnect: true, reconnectInterval: 10, reconnectJitter: 0, reconnectOn });
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(code);
      vi.advanceTimersByTime(10);
      const again = MockWebSocket.instances.length === 2;
      core.close();
      return again;
    };

    it("既定は 1000 以外のすべて", () => {
      expect([1000, 1001, 1006, 4401].map((code) => reconnects(code))).toEqual([false, true, true, true]);
    });

    it("書いたコードと範囲だけでつなぎ直す。1000 も書ける。区切りはカンマでも空白でも", () => {
      for (const list of ["1006, 1012,4000-4099", "1006 1012 4000-4099"]) {
        expect([1000, 1001, 1006, 1012, 3999, 4000, 4099, 4100].map((code) => reconnects(code, list)))
          .toEqual([false, false, true, true, false, true, true, false]);
      }
      expect(reconnects(1000, "1000")).toBe(true);
    });

    it("コードが 1 つも読めなければ既定と同じ", () => {
      for (const list of ["", "abnormal", "10060", "1006-"]) {
        expect([1000, 1001].map((code) => reconnects(code, list))).toEqual([false, true]);
      }
    });

    it("stale-after で手放した接続（4000）は、書いてなくてもつなぎ直す: 終わらせたのは要素", () => {
      MockWebSocket.resetInstances();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", { autoReconnect: true, reconnectInterval: 10, reconnectJitter: 0, reconnectOn: "1006", staleAfter: 1000 });
      MockWebSocket.instances[0].simulateOpen();
      vi.advanceTimersByTime(1010);
      expect(MockWebSocket.instances).toHaveLength(2);
      core.dispose();
    });
  });

  describe("再接続の待ちの揺らぎ（reconnectJitter、5.0 — #856）", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    /** 開いた接続が異常クローズしてから、次のソケットができるまでの ms（`random` は Math.random の値） */
    function waited(random: number, options: Parameters<WebSocketCore["connect"]>[1]): number {
      vi.spyOn(Math, "random").mockReturnValue(random);
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", { autoReconnect: true, reconnectInterval: 1000, ...options });
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(1006, "abnormal");
      let ms = 0;
      while (MockWebSocket.instances.length < 2 && ms < 5000) { vi.advanceTimersByTime(1); ms++; }
      core.close();
      return ms;
    }

    it("既定は reconnectInterval の ±50%: 同時に切れた接続が同じ瞬間につなぎ直さない", () => {
      expect(waited(0, {})).toBe(500);
      MockWebSocket.resetInstances();
      expect(waited(0.75, {})).toBe(1250);
    });

    it("reconnectJitter: 0 はちょうど reconnectInterval（4.x と同じ）", () => {
      expect(waited(0, { reconnectJitter: 0 })).toBe(1000);
    });

    it("1 より大きい値は 1、負の値と NaN は既定の 0.5", () => {
      expect(waited(0.75, { reconnectJitter: 2 })).toBe(1500);
      MockWebSocket.resetInstances();
      expect(waited(0, { reconnectJitter: -1 })).toBe(500);
      MockWebSocket.resetInstances();
      expect(waited(0, { reconnectJitter: Number.NaN })).toBe(500);
    });

    it("stale-after で手放した後の開き直しも揺らぐ", () => {
      vi.spyOn(Math, "random").mockReturnValue(0);
      const core = new WebSocketCore();
      core.connect("ws://example/chat", { staleAfter: 1000, autoReconnect: true, reconnectInterval: 200 });
      MockWebSocket.instances[0].simulateOpen();
      vi.advanceTimersByTime(1000);
      expect(MockWebSocket.instances).toHaveLength(1);
      vi.advanceTimersByTime(99);
      expect(MockWebSocket.instances).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(MockWebSocket.instances).toHaveLength(2);
      core.close();
    });
  });

  describe("auto-reconnect", () => {
    it("異常クローズ時に自動再接続する", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 1000,
      });
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(1006, "abnormal");

      expect(MockWebSocket.instances).toHaveLength(1);

      vi.advanceTimersByTime(1000);
      expect(MockWebSocket.instances).toHaveLength(2);
      vi.useRealTimers();
    });

    it("意図的なcloseでは再接続しない", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 1000,
      });
      MockWebSocket.instances[0].simulateOpen();

      core.close();
      MockWebSocket.instances[0].simulateClose(1000, "normal");

      vi.advanceTimersByTime(5000);
      expect(MockWebSocket.instances).toHaveLength(1);
      vi.useRealTimers();
    });

    it("maxReconnectsを超えると再接続を停止する", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 100,
        maxReconnects: 2,
      });
      MockWebSocket.instances[0].simulateOpen();

      // 1回目のクローズ → 再接続
      MockWebSocket.instances[0].simulateClose(1006);
      vi.advanceTimersByTime(100);
      expect(MockWebSocket.instances).toHaveLength(2);

      // 2回目のクローズ → 再接続
      MockWebSocket.instances[1].simulateClose(1006);
      vi.advanceTimersByTime(100);
      expect(MockWebSocket.instances).toHaveLength(3);

      // 3回目のクローズ → 再接続しない（maxReconnects=2に到達）
      MockWebSocket.instances[2].simulateClose(1006);
      vi.advanceTimersByTime(100);
      expect(MockWebSocket.instances).toHaveLength(3);
      vi.useRealTimers();
    });

    it("再接続成功時にカウンターがリセットされる", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 100,
        maxReconnects: 2,
      });
      MockWebSocket.instances[0].simulateOpen();

      // クローズ → 再接続
      MockWebSocket.instances[0].simulateClose(1006);
      vi.advanceTimersByTime(100);
      expect(MockWebSocket.instances).toHaveLength(2);

      // 再接続成功 → カウンターリセット
      MockWebSocket.instances[1].simulateOpen();

      // 再度クローズ → 再接続可能（カウンターリセット済み）
      MockWebSocket.instances[1].simulateClose(1006);
      vi.advanceTimersByTime(100);
      expect(MockWebSocket.instances).toHaveLength(3);
      vi.useRealTimers();
    });

    it("新しいconnect呼び出しで再接続タイマーがクリアされる", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 1000,
      });
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(1006);

      // 再接続タイマーが設定されている状態で新しいconnect
      core.connect("ws://localhost:9090");

      // 元のタイマーが発火しても追加の接続は作られない
      vi.advanceTimersByTime(1000);
      expect(MockWebSocket.instances).toHaveLength(2);
      vi.useRealTimers();
    });
  });

  describe("CLOSED状態での再接続", () => {
    it("CLOSED状態のWebSocketに対してcloseを呼ばない", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const firstWs = MockWebSocket.instances[0];

      // CLOSEDにする
      firstWs.simulateClose();

      // 再接続（CLOSED状態のWSに対してclose()は呼ばれない）
      core.connect("ws://localhost:9090");
      expect(firstWs.close).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(2);
    });

    it("CLOSING状態のWebSocketに対してcloseを呼ばない", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const firstWs = MockWebSocket.instances[0];
      firstWs.simulateOpen();

      // CLOSINGにする（close()を呼ぶとreadyStateがCLOSINGになる）
      firstWs.close();
      expect(firstWs.readyState).toBe(MockWebSocket.CLOSING);
      firstWs.close.mockClear();

      // 再接続（CLOSING状態のWSに対してclose()は呼ばれない）
      core.connect("ws://localhost:9090");
      expect(firstWs.close).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(2);
    });
  });

  describe("再接続時の状態リセット", () => {
    it("コンストラ��タ例外時にconnectedがfalseにリセットされる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();
      expect(core.connected).toBe(true);

      // 2回目の接続でコンストラクタが例外を投げる
      (globalThis as any).WebSocket = class {
        constructor() { throw new Error("connection failed"); }
      };
      (globalThis as any).WebSocket.CONNECTING = 0;
      (globalThis as any).WebSocket.OPEN = 1;
      (globalThis as any).WebSocket.CLOSING = 2;
      (globalThis as any).WebSocket.CLOSED = 3;

      core.connect("ws://fail");
      // connected は false にリセットされている
      expect(core.connected).toBe(false);
      expect(core.readyState).toBe(WebSocket.CLOSED);
      expect(core.error).toBeTruthy();
    });

    it("再接続時にerror nullがイベント通知される", () => {
      const core = new WebSocketCore();
      const errorEvents: any[] = [];
      core.addEventListener("wcs-ws:error", (e) => {
        errorEvents.push((e as CustomEvent).detail);
      });

      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateError();
      // 初回接続時の null クリアは同値ガードで抑止され、error イベントのみ届く
      expect(errorEvents).toHaveLength(1);

      // 再接続時は error が非 null → null への変化なので null クリアが発火する
      errorEvents.length = 0;
      core.connect("ws://localhost:8080");
      expect(errorEvents[0]).toBeNull();
    });
  });

  describe("正常クローズでの再接続抑制", () => {
    it("サーバーからの正常クロ���ズ(1000)では再接続しない", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 100,
      });
      MockWebSocket.instances[0].simulateOpen();

      // サーバー側が正常に切断 (code: 1000)
      MockWebSocket.instances[0].simulateClose(1000, "normal");

      vi.advanceTimersByTime(1000);
      // 再接続されない
      expect(MockWebSocket.instances).toHaveLength(1);
      vi.useRealTimers();
    });

    it("異常クローズ(1006)では再接続する", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 100,
      });
      MockWebSocket.instances[0].simulateOpen();

      // 異常切断 (code: 1006)
      MockWebSocket.instances[0].simulateClose(1006, "abnormal");

      vi.advanceTimersByTime(100);
      expect(MockWebSocket.instances).toHaveLength(2);
      vi.useRealTimers();
    });

    it("異常クローズ(1011)では再接続する", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 100,
      });
      MockWebSocket.instances[0].simulateOpen();

      MockWebSocket.instances[0].simulateClose(1011, "internal error");

      vi.advanceTimersByTime(100);
      expect(MockWebSocket.instances).toHaveLength(2);
      vi.useRealTimers();
    });
  });

  describe("ライフサイクル (ready/observe/dispose)", () => {
    it("ready は即座に解決する Promise を返す", async () => {
      const core = new WebSocketCore();
      await expect(core.ready).resolves.toBeUndefined();
    });

    it("observe は ready と同じ Promise を返す（no-op）", () => {
      const core = new WebSocketCore();
      expect(core.observe()).toBe(core.ready);
    });

    it("dispose は接続を閉じる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateOpen();
      core.dispose();
      expect(MockWebSocket.instances[0].close).toHaveBeenCalled();
    });

    it("suspend 後に発火した open イベントは状態を書き換えない（_gen ガード）", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];

      // suspend() は _gen を bump し、開く途中のソケットもその場で close() する。close() は
      // リスナを除去しないため、以降に古いソケットへ発火したイベントはハンドラに届くが stale gen
      // で握り潰される（dispose() は開く途中のソケットからはリスナを外して手放す — 下の describe）。
      core.suspend();
      ws.simulateOpen();
      expect(core.connected).toBe(false);
    });

    it("dispose 後に発火した message イベントは message を書き換えない（_gen ガード）", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      core.dispose();
      ws.simulateMessage("late");
      expect(core.message).toBeNull();
    });

    it("dispose 後に発火した error イベントは error を書き換えない（_gen ガード）", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      core.dispose();
      const errorBefore = core.error;
      ws.simulateError();
      expect(core.error).toBe(errorBefore);
    });

    it("dispose は接続の終わりをその場で知らせ、後から来た close イベントでは再接続しない（_gen ガード）", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 1000,
      });
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      expect(core.connected).toBe(true);

      // dispose() は _gen を bump し close() する。mock の close() は close イベントを
      // 発火しない（ブラウザでは後から来る）。その close は stale として捨てるので、接続の
      // 終わりは dispose がその場で知らせる（ルートが残したノードの束縛が古い値を持たない）。
      const connected: unknown[] = [];
      core.addEventListener("wcs-ws:connected-changed", (e) => connected.push((e as CustomEvent).detail));
      core.dispose();
      expect(core.connected).toBe(false);
      expect(core.readyState).toBe(WebSocket.CLOSED);
      expect(connected).toEqual([false]);

      ws.simulateClose(1006);
      vi.advanceTimersByTime(1000);
      // stale gen のため _onClose は早期 return し、何も知らせず再接続もしない
      expect(connected).toEqual([false]);
      expect(MockWebSocket.instances).toHaveLength(1);
      vi.useRealTimers();
    });

    it("dispose で再接続タイマーがクリアされ再接続しない", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", {
        autoReconnect: true,
        reconnectInterval: 1000,
      });
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(1006);

      // 再接続タイマーが設定されている状態で dispose
      core.dispose();

      vi.advanceTimersByTime(1000);
      // dispose() が close() 経由でタイマーをクリアするため再接続は発火しない
      expect(MockWebSocket.instances).toHaveLength(1);
      vi.useRealTimers();
    });

    it("つなぎ直し・close()・dispose() は、待っている再接続を外す（世代を進めるものは、待ちを残さない）", () => {
      vi.useFakeTimers();
      for (const end of ["connect", "close", "dispose", "suspend"] as const) {
        const core = new WebSocketCore();
        core.connect("ws://localhost:8080", { autoReconnect: true, reconnectBackoff: 2 });
        MockWebSocket.instances.at(-1)!.simulateClose(1006);
        expect(vi.getTimerCount()).toBe(1);
        if (end === "connect") core.connect("ws://localhost:8081");
        else core[end]();
        expect(vi.getTimerCount()).toBe(0);
      }
      vi.useRealTimers();
    });
  });

  describe("WebSocket constructor エラー", () => {
    it("WebSocketコンストラクタのエラーを処理する", () => {
      (globalThis as any).WebSocket = class {
        constructor() { throw new Error("Invalid URL"); }
      };
      (globalThis as any).WebSocket.CONNECTING = 0;
      (globalThis as any).WebSocket.OPEN = 1;
      (globalThis as any).WebSocket.CLOSING = 2;
      (globalThis as any).WebSocket.CLOSED = 3;

      const core = new WebSocketCore();
      const errors: any[] = [];
      core.addEventListener("wcs-ws:error", (e) => {
        errors.push((e as CustomEvent).detail);
      });

      core.connect("invalid://url");
      expect(core.loading).toBe(false);
      // 開始時の error=null クリアは同値ガードで抑止され、コンストラクタ例外のみ届く
      expect(errors).toHaveLength(1);
      expect(errors[0]).toBeInstanceOf(Error);
    });
  });

  describe("errorInfo taxonomy (Phase 6)", () => {
    // 例外を投げる WebSocket コンストラクタ mock（構築失敗の再現）。
    function installThrowingWebSocket(message: string): void {
      (globalThis as any).WebSocket = class {
        constructor() { throw new Error(message); }
      };
      (globalThis as any).WebSocket.CONNECTING = 0;
      (globalThis as any).WebSocket.OPEN = 1;
      (globalThis as any).WebSocket.CLOSING = 2;
      (globalThis as any).WebSocket.CLOSED = 3;
    }

    it("初期状態の errorInfo は null", () => {
      expect(new WebSocketCore().errorInfo).toBeNull();
    });

    it("errorInfo は wcBindable property(error の直後)として宣言される", () => {
      const names = WebSocketCore.wcBindable.properties.map((p) => p.name);
      expect(names).toContain("errorInfo");
      expect(names.indexOf("errorInfo")).toBe(names.indexOf("error") + 1);
    });

    it("url 未指定 → invalid-argument / start / recoverable=false", () => {
      const core = new WebSocketCore();
      core.connect("");
      expect(core.errorInfo).toEqual({
        code: "invalid-argument", phase: "start", recoverable: false, message: "url is required.",
      });
      // 公開 error shape は不変。
      expect(core.error).toEqual({ message: "url is required." });
    });

    it("open 前 send → invalid-state / execute / recoverable=false", () => {
      const core = new WebSocketCore();
      core.send("hello");
      expect(core.errorInfo).toEqual({
        code: "invalid-state", phase: "execute", recoverable: false, message: "WebSocket is not connected.",
      });
      expect(core.error).toEqual({ message: "WebSocket is not connected." });
    });

    it("コンストラクタ例外 → connection-error / execute / recoverable=true(message は例外由来)", () => {
      installThrowingWebSocket("Invalid URL");
      const core = new WebSocketCore();
      core.connect("ws://fail");
      expect(core.errorInfo).toEqual({
        code: "connection-error", phase: "execute", recoverable: true, message: "Invalid URL",
      });
      // 公開 error は caught 例外(Error)そのまま。
      expect(core.error).toBeInstanceOf(Error);
    });

    it("error Event → connection-error / execute / recoverable=true(message は安定 fallback)", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateError();
      expect(core.errorInfo).toEqual({
        code: "connection-error", phase: "execute", recoverable: true, message: "WebSocket connection error",
      });
      // 公開 error は生の Event のまま。
      expect(core.error).toBeInstanceOf(Event);
    });

    it("error が null にクリアされると errorInfo も null になる（再接続の clear 経路）", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      MockWebSocket.instances[0].simulateError();
      expect(core.errorInfo).not.toBeNull();
      // 再接続開始で _doConnect が error=null をクリア → errorInfo も同期して null になる。
      core.connect("ws://localhost:8080");
      expect(core.error).toBeNull();
      expect(core.errorInfo).toBeNull();
    });

    it("errorInfo は error と同期し、error より前に error-info-changed が流れる", () => {
      const core = new WebSocketCore();
      const order: string[] = [];
      core.addEventListener("wcs-ws:error-info-changed", () => order.push("errorInfo"));
      core.addEventListener("wcs-ws:error", () => order.push("error"));
      core.connect(""); // url 未指定の同期失敗
      expect(order).toEqual(["errorInfo", "error"]);
      expect(core.errorInfo).not.toBeNull();
    });
  });

  // 閉じられずに死んだ接続に WebSocket は気づかない（docs/seam-apps.md、shift-desk）
  describe("closeInfo: 最後の接続がどう終わったか（#855）", () => {
    /** closeInfo と connected の知らせを、届いた順に。 */
    const watch = (core: WebSocketCore): unknown[] => {
      const told: unknown[] = [];
      core.addEventListener("wcs-ws:close-info-changed", (e) => told.push((e as CustomEvent).detail));
      core.addEventListener("wcs-ws:connected-changed", (e) => told.push((e as CustomEvent).detail));
      return told;
    };
    const opened = (options = {}): { core: WebSocketCore; ws: MockWebSocket; told: unknown[] } => {
      const core = new WebSocketCore();
      core.connect("ws://example/chat", options);
      const ws = MockWebSocket.instances.at(-1)!;
      ws.simulateOpen();
      return { core, ws, told: watch(core) };
    };

    it("サーバーの close code と reason を、connected が false になる前に知らせ、次の接続が開いても保つ", () => {
      const { core, ws, told } = opened();
      expect(core.closeInfo).toBeNull();
      ws.simulateClose(4401, "session expired");
      const info = { code: 4401, reason: "session expired", wasClean: false };
      expect(told).toEqual([info, false]);
      core.connect("ws://example/chat");
      MockWebSocket.instances.at(-1)!.simulateOpen();
      expect(core.closeInfo).toEqual(info);
      expect(told).toEqual([info, false, true]);
    });

    it("close() は 1000: コードを渡さなかったときのブラウザの 1005 は出さない", () => {
      const { core, ws } = opened();
      core.close();
      expect(core.closeInfo).toBeNull(); // 終わりは close イベントが知らせる
      ws.dispatchEvent(new CloseEvent("close", { code: 1005, wasClean: true }));
      expect(core.closeInfo).toEqual({ code: 1000, reason: "", wasClean: true });
    });

    it("close(code, reason) は、close イベントが運ぶコードと理由のまま。閉じる途中で切れたら 1006", () => {
      for (const [code, reason] of [[4001, "bye"], [1006, ""]] as const) {
        const { core, ws } = opened();
        core.close(4001, "bye");
        ws.simulateClose(code, reason);
        expect(core.closeInfo).toEqual({ code, reason, wasClean: false });
      }
    });

    it("宣言した名前のイベントで届く", () => {
      const declared = WebSocketCore.wcBindable.properties.find((p) => p.name === "closeInfo");
      expect(declared).toEqual({ name: "closeInfo", event: "wcs-ws:close-info-changed", semantics: "state" });
    });

    it("サーバーがコード無しで閉じたときは、1005 のまま知らせる", () => {
      const { core, ws } = opened();
      ws.simulateClose(1005);
      expect(core.closeInfo?.code).toBe(1005);
    });

    it("つながる前の close() は、手放したソケットの終わりをその場で知らせる（渡したコードと理由で）", () => {
      const core = new WebSocketCore();
      core.connect("ws://example/chat");
      core.close(4001, "bye");
      expect(core.closeInfo).toEqual({ code: 4001, reason: "bye", wasClean: true });
    });

    it("dispose と suspend は 1000 を 1 回だけ知らせる（後から届く close も、2 回目の dispose も知らせない）", () => {
      for (const end of ["dispose", "suspend"] as const) {
        const { core, ws, told } = opened();
        core[end]();
        core.dispose();
        ws.simulateClose(1006);
        expect(told.filter((each) => typeof each === "object")).toEqual([{ code: 1000, reason: "", wasClean: true }]);
      }
    });

    it("つなぎ直しは前の接続の終わりを知らせる。close(code) の返事を待つ間なら、そのコードで", () => {
      const { core } = opened();
      core.connect("ws://example/other");
      expect(core.closeInfo).toEqual({ code: 1000, reason: "", wasClean: true });
      MockWebSocket.instances.at(-1)!.simulateOpen();
      core.close(4001, "signed out");
      core.close();
      core.connect("ws://example/chat");
      expect(core.closeInfo).toEqual({ code: 4001, reason: "signed out", wasClean: true });
    });

    it("閉じるものが無いとき（接続していない・再接続を待つ間・ソケットの前）は、何も知らせない", () => {
      const idle = new WebSocketCore();
      const told = watch(idle);
      idle.close();
      idle.dispose();
      expect(told.filter((each) => typeof each === "object")).toEqual([]);

      const { core, ws } = opened({ autoReconnect: true });
      ws.simulateClose(1006);
      core.close();
      expect(core.closeInfo?.code).toBe(1006);

      const starting = new WebSocketCore();
      starting.addEventListener("wcs-ws:loading-changed", () => starting.close(), { once: true });
      starting.connect("ws://example/chat");
      expect(starting.closeInfo).toBeNull();
    });

    it("stale-after が手放したときは 4000 と \"stale\"", () => {
      vi.useFakeTimers();
      try {
        const { core } = opened({ staleAfter: 1000 });
        vi.advanceTimersByTime(1000);
        expect(core.closeInfo).toEqual({ code: 4000, reason: "stale", wasClean: false });
      } finally {
        vi.useRealTimers();
      }
    });

    it("知らせの中でつなぎ直したら、古い接続の残りは知らせない", () => {
      const { core, ws } = opened({ autoReconnect: true });
      core.addEventListener("wcs-ws:close-info-changed", () => core.connect("ws://example/again"), { once: true });
      ws.simulateClose(1006);
      expect(core.loading).toBe(true);
      expect(core.readyState).toBe(0);
      expect(MockWebSocket.instances).toHaveLength(2);
    });

    it("知らせの中でつなぎ直したら、connected・loading・readyState の古い終わりは 1 つも知らせない", () => {
      // サーバーが閉じたときと、connect() が前の接続を閉じたとき
      for (const end of [(_: WebSocketCore, ws: MockWebSocket) => ws.simulateClose(1006), (core: WebSocketCore) => core.connect("ws://example/other")]) {
        const { core, ws } = opened();
        const later: unknown[] = [];
        core.addEventListener("wcs-ws:close-info-changed", () => {
          core.connect("ws://example/again");
          for (const name of ["connected-changed", "loading-changed", "readystate-changed"]) {
            core.addEventListener(`wcs-ws:${name}`, (e) => later.push([name, (e as CustomEvent).detail]));
          }
        }, { once: true });
        end(core, ws);
        expect(later).toEqual([]);
        expect(MockWebSocket.instances.at(-1)!.url).toBe("ws://example/again");
      }
    });
  });

  describe("staleAfter: 何も届かない開いた接続を失われたとみなす", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it("最後のメッセージから staleAfter ms 何も届かなければ、ソケットを手放して終わりと理由を知らせ、auto-reconnect でつなぎ直す", () => {
      const core = new WebSocketCore();
      core.connect("ws://example/chat", { staleAfter: 1000, autoReconnect: true, reconnectInterval: 200 });
      const first = MockWebSocket.instances[0];
      first.simulateOpen();
      vi.advanceTimersByTime(700);
      first.simulateMessage("ping");
      vi.advanceTimersByTime(999);
      expect(core.connected).toBe(true);
      vi.advanceTimersByTime(1);
      expect(first.close).toHaveBeenCalledWith(4000, "stale");
      expect(core.connected).toBe(false);
      expect(core.readyState).toBe(3);
      expect(core.error.message).toBe("No message for 1000 ms: the connection is treated as lost.");
      expect(core.errorInfo?.recoverable).toBe(true);
      // 手放したソケットの遅れたイベントは何も変えない
      first.simulateMessage("late");
      first.simulateClose(1006);
      expect(core.message).toBe("ping");
      vi.advanceTimersByTime(200);
      expect(MockWebSocket.instances).toHaveLength(2);
      MockWebSocket.instances[1].simulateOpen();
      expect(core.connected).toBe(true);
      expect(core.error).toBeNull();
    });

    it("auto-reconnect が無ければ、閉じたまま理由を残す", () => {
      const core = new WebSocketCore();
      core.connect("ws://example/chat", { staleAfter: 1000 });
      MockWebSocket.instances[0].simulateOpen();
      vi.advanceTimersByTime(5000);
      expect(core.connected).toBe(false);
      expect(core.error).not.toBeNull();
      expect(MockWebSocket.instances).toHaveLength(1);
    });

    it("メッセージが続く間は失わない（タイマーは 1 本）、staleAfter が無ければ見張らない", () => {
      const core = new WebSocketCore();
      core.connect("ws://example/chat", { staleAfter: 1000 });
      MockWebSocket.instances[0].simulateOpen();
      for (let i = 0; i < 20; i++) {
        vi.advanceTimersByTime(500);
        MockWebSocket.instances[0].simulateMessage(String(i));
      }
      expect(core.connected).toBe(true);
      expect(vi.getTimerCount()).toBe(1);
      const quiet = new WebSocketCore();
      quiet.connect("ws://example/quiet", { staleAfter: -1 });
      MockWebSocket.instances[1].simulateOpen();
      vi.advanceTimersByTime(60_000);
      expect(quiet.connected).toBe(true);
    });

    it("close() と dispose() は見張りを止め、閉じた後の満了は何もしない", () => {
      const core = new WebSocketCore();
      core.connect("ws://example/chat", { staleAfter: 1000 });
      MockWebSocket.instances[0].simulateOpen();
      core.close();
      expect(vi.getTimerCount()).toBe(0);
      core.connect("ws://example/chat", { staleAfter: 1000 });
      MockWebSocket.instances[1].simulateOpen();
      core.dispose();
      expect(vi.getTimerCount()).toBe(0);
      // サーバーが閉じた（見張りの満了より先）
      core.connect("ws://example/chat", { staleAfter: 1000 });
      const ws = MockWebSocket.instances[2];
      ws.simulateOpen();
      ws.simulateClose(1006);
      vi.advanceTimersByTime(5000);
      expect(core.error).toBeNull();
    });

    it("close() を投げるソケットでも手放せる", () => {
      const core = new WebSocketCore();
      core.connect("ws://example/chat", { staleAfter: 1000 });
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      ws.close.mockImplementation(() => { throw new Error("gone"); });
      vi.advanceTimersByTime(1000);
      expect(core.connected).toBe(false);
    });
  });

  // 開く途中のソケットへの close() で Chromium は "WebSocket is closed before the connection is
  // established." と警告する。開いた直後にルートを離れるたびに出ていた（docs/seam-apps.md、homeroom）
  describe("開く途中のソケットは、開いてから閉じる", () => {
    function track(core: WebSocketCore): string[] {
      const log: string[] = [];
      for (const type of ["connected-changed", "loading-changed", "readystate-changed", "error", "message"]) {
        core.addEventListener(`wcs-ws:${type}`, (e) => log.push(`${type}:${String((e as CustomEvent).detail)}`));
      }
      return log;
    }

    it("close(): その場では閉じずに手放し、終わりをその場で知らせ、開いたら code / reason で閉じる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];
      const log = track(core);

      core.close(4001, "bye");
      expect(ws.close).not.toHaveBeenCalled();
      expect(log).toEqual(["connected-changed:false", "loading-changed:false", "readystate-changed:3"]);
      expect(core.connected).toBe(false);
      expect(core.loading).toBe(false);
      expect(core.readyState).toBe(WebSocket.CLOSED);

      // 手放したソケットのイベントは Core に届かない
      ws.simulateOpen();
      expect(ws.close).toHaveBeenCalledTimes(1);
      expect(ws.close).toHaveBeenCalledWith(4001, "bye");
      ws.simulateMessage("late");
      ws.simulateError();
      ws.simulateClose(1000);
      expect(log).toHaveLength(3);
      expect(core.message).toBeNull();
      expect(core.error).toBeNull();
      expect(core.connected).toBe(false);
    });

    it("close() の後の send は未接続として error に流す", () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      core.close();
      core.send("hello");
      expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled();
      expect(core.error).toEqual({ message: "WebSocket is not connected." });
    });

    it("開いたときに code / reason が拒まれても、ソケットは閉じる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];
      core.close(1, "invalid code");
      ws.close.mockImplementationOnce(() => { throw new DOMException("invalid code", "InvalidAccessError"); });
      expect(() => ws.simulateOpen()).not.toThrow();
      expect(ws.close).toHaveBeenCalledTimes(2);
      expect(ws.close).toHaveBeenLastCalledWith();
    });

    it("開けずに失敗したソケットは閉じずに捨てる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];
      core.close();
      ws.simulateError();
      ws.simulateClose(1006);
      // 捨てた後は open が来ても（来ないが）閉じに行かない — リスナーは残らない
      ws.simulateOpen();
      expect(ws.close).not.toHaveBeenCalled();
      expect(core.error).toBeNull();
    });

    it("close イベントだけで終わったソケットも捨てる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];
      core.dispose();
      ws.simulateClose(1006);
      ws.simulateOpen();
      expect(ws.close).not.toHaveBeenCalled();
    });

    it("dispose(): 終わりを 1 回だけ知らせ、開いたら閉じ、auto-reconnect でもつなぎ直さない", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", { autoReconnect: true, reconnectInterval: 100 });
      const ws = MockWebSocket.instances[0];
      const log = track(core);

      core.dispose();
      expect(ws.close).not.toHaveBeenCalled();
      expect(log).toEqual(["connected-changed:false", "loading-changed:false", "readystate-changed:3"]);

      ws.simulateOpen();
      expect(ws.close).toHaveBeenCalledWith(undefined, undefined);
      ws.simulateClose(1006);
      vi.advanceTimersByTime(1000);
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(log).toHaveLength(3);
      vi.useRealTimers();
    });

    it("connect() が開く途中のソケットを置き換えるときも、古いソケットは開いてから閉じる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const first = MockWebSocket.instances[0];

      core.connect("ws://localhost:9090");
      expect(first.close).not.toHaveBeenCalled();
      const second = MockWebSocket.instances[1];
      expect(core.readyState).toBe(WebSocket.CONNECTING);

      // 古いソケットが開いても新しい接続の状態は変わらない
      first.simulateOpen();
      expect(first.close).toHaveBeenCalledTimes(1);
      expect(first.close).toHaveBeenCalledWith(undefined, undefined);
      expect(core.connected).toBe(false);
      expect(core.loading).toBe(true);
      expect(core.readyState).toBe(WebSocket.CONNECTING);

      second.simulateOpen();
      expect(core.connected).toBe(true);
      expect(second.close).not.toHaveBeenCalled();
    });

    it("auto-reconnect がつなぎ直している途中のソケットも、dispose では開いてから閉じる", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080", { autoReconnect: true, reconnectInterval: 100 });
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(1006);
      vi.advanceTimersByTime(100);
      const retry = MockWebSocket.instances[1];
      expect(retry.readyState).toBe(MockWebSocket.CONNECTING);

      core.dispose();
      expect(retry.close).not.toHaveBeenCalled();
      retry.simulateOpen();
      expect(retry.close).toHaveBeenCalledTimes(1);
      expect(core.connected).toBe(false);
      vi.useRealTimers();
    });

    it("開いたソケットの close() は従来どおりその場で閉じ、終わりは close イベントで知らせる", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      const log = track(core);

      core.close();
      expect(ws.close).toHaveBeenCalledTimes(1);
      expect(log).toEqual([]);
      ws.simulateClose(1000);
      expect(log).toEqual(["connected-changed:false", "loading-changed:false", "readystate-changed:3"]);
    });

    it("suspend() は開く途中のソケットもその場で閉じる（back/forward cache に入れるため）", () => {
      const core = new WebSocketCore();
      core.connect("ws://localhost:8080");
      const ws = MockWebSocket.instances[0];
      expect(core.suspend()).toBe(true);
      expect(ws.close).toHaveBeenCalledTimes(1);
      expect(core.connected).toBe(false);
      expect(core.readyState).toBe(WebSocket.CLOSED);
    });
  });

  describe("suspend(): back/forward cache に入る前に閉じる", () => {
    it("閉じて終わりをその場で知らせ、開いていた・開く途中・再接続を待っていたかを返す", () => {
      vi.useFakeTimers();
      const core = new WebSocketCore();
      expect(core.suspend()).toBe(false);
      core.connect("ws://example/chat");
      expect(core.suspend()).toBe(true);
      core.connect("ws://example/chat");
      MockWebSocket.instances[1].simulateOpen();
      expect(core.suspend()).toBe(true);
      expect(core.connected).toBe(false);
      expect(core.readyState).toBe(3);
      core.connect("ws://example/chat", { autoReconnect: true, reconnectInterval: 500 });
      MockWebSocket.instances[2].simulateOpen();
      MockWebSocket.instances[2].simulateClose(1006);
      expect(core.suspend()).toBe(true);
      vi.advanceTimersByTime(1000);
      expect(MockWebSocket.instances).toHaveLength(3);
      vi.useRealTimers();
    });
  });
});

describe("WebSocketCore — イベントの中からの次のコマンド（issue #952）", () => {
  let originalWebSocket: typeof WebSocket;
  beforeEach(() => {
    originalWebSocket = globalThis.WebSocket;
    (globalThis as any).WebSocket = MockWebSocket;
    MockWebSocket.resetInstances();
    vi.useFakeTimers();
  });
  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const sockets = () => MockWebSocket.instances;
  // happy-dom は once のリスナーを、呼んだ後に外す（標準は呼ぶ前）。中でもう一度発火すると、また呼ばれる
  const once = (core: WebSocketCore, event: string, run: () => void) => {
    let done = false;
    core.addEventListener(`wcs-ws:${event}`, () => {
      if (done) return;
      done = true;
      run();
    });
  };

  it("切断のイベントの中で connect() しても、auto-reconnect の接続は増えない", () => {
    const core = new WebSocketCore();
    const options = { autoReconnect: true, reconnectInterval: 10 };
    core.connect("ws://x", options);
    sockets()[0]!.simulateOpen();
    once(core, "connected-changed", () => core.connect("ws://x", options));
    sockets()[0]!.simulateClose(1006);
    expect(core.loading).toBe(true);
    sockets()[1]!.simulateOpen();
    vi.advanceTimersByTime(1000);
    expect(sockets()).toHaveLength(2);
    expect(core.connected).toBe(true);
  });

  it("接続を始めるイベントの中で dispose() すると、ソケットを開かない", () => {
    const core = new WebSocketCore();
    once(core, "loading-changed", () => core.dispose());
    core.connect("ws://x");
    expect(sockets()).toHaveLength(0);
    expect(core.loading).toBe(false);
  });

  it("接続を始めるイベントの中で close() すると、ソケットを開かず loading も戻る", () => {
    const core = new WebSocketCore();
    once(core, "loading-changed", () => core.close());
    core.connect("ws://x");
    expect(sockets()).toHaveLength(0);
    expect(core.loading).toBe(false);
    expect(core.readyState).toBe(MockWebSocket.CLOSED);
  });

  it("readyState のイベントの中で close() しても connect() は投げず、開いたソケットは閉じる", () => {
    const core = new WebSocketCore();
    once(core, "readystate-changed", () => core.close());
    expect(() => core.connect("ws://x")).not.toThrow();
    sockets()[0]!.simulateOpen();
    expect(sockets()[0]!.close).toHaveBeenCalled();
    expect(core.connected).toBe(false);
  });

  it("断られた send() の errorInfo で connect() すると、束縛した側に error が残らない", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const core = new WebSocketCore();
    const bound: unknown[] = [];
    core.addEventListener("wcs-ws:error", (e) => bound.push((e as CustomEvent).detail));
    once(core, "error-info-changed", () => core.connect("ws://x"));
    core.send("x");
    expect(core.error).toBeNull();
    expect(bound.at(-1)).toBeNull();
  });
});
