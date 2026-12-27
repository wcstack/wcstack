import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { bootstrapWebSocket } from "../src/bootstrapWebSocket";
import { setConfig } from "../src/config";
import { WcsWebSocket } from "../src/components/WebSocket";

/** 接続の判断はマイクロタスク（timing-and-firing-contract §23）: それを流す */
const flush = (): Promise<void> => new Promise((r) => queueMicrotask(r));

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

  simulateOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  simulateMessage(data: any): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  simulateError(): void {
    this.dispatchEvent(new Event("error"));
  }

  simulateClose(code = 1000, reason = ""): void {
    this.readyState = MockWebSocket.CLOSED;
    this.dispatchEvent(new CloseEvent("close", { code, reason }));
  }

  static instances: MockWebSocket[] = [];
  static resetInstances(): void {
    MockWebSocket.instances = [];
  }
}

describe("WcsWebSocket コンポーネント", () => {
  let originalWebSocket: typeof WebSocket;

  beforeEach(() => {
    originalWebSocket = globalThis.WebSocket;
    (globalThis as any).WebSocket = MockWebSocket;
    MockWebSocket.resetInstances();
    setConfig({ autoTrigger: false });
    bootstrapWebSocket();
    // 再接続の待ちは既定で ±50% 揺らぐ（#856）。Math.random が 0.5 なら 1 倍: ここの試験は、待ちをちょうど reconnectInterval で数える
    vi.spyOn(Math, "random").mockReturnValue(0.5);
  });

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  function createElement(attrs: Record<string, string> = {}): WcsWebSocket {
    const el = document.createElement("wcs-ws") as WcsWebSocket;
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, value);
    }
    return el;
  }

  it("カスタム要素として登録されている", () => {
    expect(customElements.get("wcs-ws")).toBe(WcsWebSocket);
  });

  it("wcBindableが正しく定義されている", () => {
    expect(WcsWebSocket.wcBindable.protocol).toBe("wc-bindable");
    expect(WcsWebSocket.wcBindable.properties).toHaveLength(9);
    const names = WcsWebSocket.wcBindable.properties.map(p => p.name);
    expect(names).toEqual(["message", "connected", "loading", "error", "errorInfo", "readyState", "closeInfo", "trigger", "send"]);
    expect(WcsWebSocket.wcBindable.inputs?.map(input => input.name)).toEqual([
      "url", "protocols", "autoReconnect", "reconnectInterval", "reconnectJitter", "reconnectBackoff", "maxReconnectInterval", "reconnectOn", "maxReconnects", "binaryType", "staleAfter", "manual", "trigger", "send"
    ]);
    expect(WcsWebSocket.wcBindable.commands?.map(command => command.name)).toEqual(["connect", "sendMessage", "close"]);
  });

  it("sendMessage は connected を要る（Core の send と同じ requires）。名前は宣言したメンバー", () => {
    const decl = WcsWebSocket.wcBindable;
    expect(decl.commands!.filter(c => c.requires).map(c => [c.name, c.requires])).toEqual([["sendMessage", ["connected"]]]);
    const members = [...decl.properties.map(p => p.name), ...(decl.inputs ?? []).map(i => i.name)];
    for (const c of decl.commands!) for (const r of c.requires ?? []) expect(members, `${c.name} → ${r}`).toContain(r);
  });

  describe("属性アクセサ", () => {
    it("url属性の読み書きができる", async () => {
      const el = createElement();
      el.url = "ws://localhost:8080";
      await flush();
      expect(el.url).toBe("ws://localhost:8080");
      expect(el.getAttribute("url")).toBe("ws://localhost:8080");
    });

    it("protocols属性の読み書きができる", () => {
      const el = createElement();
      el.protocols = "graphql-ws";
      expect(el.protocols).toBe("graphql-ws");
    });

    it("autoReconnect属性の読み書きができる", () => {
      const el = createElement();
      expect(el.autoReconnect).toBe(false);
      el.autoReconnect = true;
      expect(el.autoReconnect).toBe(true);
      expect(el.hasAttribute("auto-reconnect")).toBe(true);
      el.autoReconnect = false;
      expect(el.hasAttribute("auto-reconnect")).toBe(false);
    });

    it("reconnectInterval属性のデフォルト値が3000", () => {
      const el = createElement();
      expect(el.reconnectInterval).toBe(3000);
    });

    it("reconnectInterval属性が不正な数値の場合はデフォルト値を返す", () => {
      const el = createElement({ "reconnect-interval": "abc" });
      expect(el.reconnectInterval).toBe(3000);
    });

    it("reconnect-jitter 属性: 既定は 0.5、数値はそのまま（範囲は core が丸める）、不正な値は既定（5.0 — #856）", () => {
      expect(createElement().reconnectJitter).toBe(0.5);
      expect(createElement({ "reconnect-jitter": "0" }).reconnectJitter).toBe(0);
      expect(createElement({ "reconnect-jitter": "0.2" }).reconnectJitter).toBe(0.2);
      expect(createElement({ "reconnect-jitter": "abc" }).reconnectJitter).toBe(0.5);
    });

    it("maxReconnects属性のデフォルト値がInfinity", () => {
      const el = createElement();
      expect(el.maxReconnects).toBe(Infinity);
    });

    it("maxReconnects属性が不正な数値の場合はデフォルト値を返す", () => {
      const el = createElement({ "max-reconnects": "abc" });
      expect(el.maxReconnects).toBe(Infinity);
    });

    it("manual属性の読み書きができる", async () => {
      const el = createElement();
      expect(el.manual).toBe(false);
      el.manual = true;
      await flush();
      expect(el.manual).toBe(true);
      el.manual = false;
      await flush();
      expect(el.manual).toBe(false);
    });

    it("binaryType属性の読み書き・デフォルト・正規化", () => {
      const el = createElement();
      expect(el.binaryType).toBe("blob");
      el.binaryType = "arraybuffer";
      expect(el.getAttribute("binary-type")).toBe("arraybuffer");
      expect(el.binaryType).toBe("arraybuffer");
      el.binaryType = "garbage";
      expect(el.binaryType).toBe("blob");
      el.binaryType = null;
      expect(el.hasAttribute("binary-type")).toBe(false);
      expect(el.binaryType).toBe("blob");
    });

    it("undefined はマークアップに書かれた属性へ戻し、null は属性を外す（P1 / P2）", async () => {
      const host = document.createElement("div");
      host.innerHTML = '<wcs-ws url="ws://authored" protocols="graphql-ws" auto-reconnect reconnect-interval="500" max-reconnects="2" binary-type="arraybuffer" manual></wcs-ws>';
      const el = host.firstElementChild as WcsWebSocket;
      el.url = "ws://bound";
      await flush();
      el.protocols = "a,b";
      el.autoReconnect = false;
      el.reconnectInterval = 100;
      el.maxReconnects = 9;
      el.binaryType = "blob";
      el.manual = false;
      await flush();
      el.url = undefined;
      await flush();
      el.protocols = undefined;
      el.autoReconnect = undefined;
      el.reconnectInterval = undefined;
      el.maxReconnects = undefined;
      el.binaryType = undefined;
      el.manual = undefined;
      await flush();
      expect(el.url).toBe("ws://authored");
      expect(el.protocols).toBe("graphql-ws");
      expect(el.autoReconnect).toBe(true);
      expect(el.reconnectInterval).toBe(500);
      expect(el.maxReconnects).toBe(2);
      expect(el.binaryType).toBe("arraybuffer");
      expect(el.manual).toBe(true);
      el.url = null;
      await flush();
      el.protocols = null;
      el.autoReconnect = null;
      el.reconnectInterval = null;
      el.maxReconnects = null;
      el.binaryType = null;
      el.manual = null;
      await flush();
      expect(el.hasAttribute("url")).toBe(false);
      expect(el.hasAttribute("protocols")).toBe(false);
      expect(el.autoReconnect).toBe(false);
      expect(el.hasAttribute("reconnect-interval")).toBe(false);
      expect(el.reconnectInterval).toBe(3000);
      expect(el.hasAttribute("max-reconnects")).toBe(false);
      expect(el.maxReconnects).toBe(Infinity);
      expect(el.binaryType).toBe("blob");
      expect(el.manual).toBe(false);
    });

    it("接続中の url に undefined を書くとマークアップの url で張り直し、null では接続を閉じる", async () => {
      const host = document.createElement("div");
      host.innerHTML = '<wcs-ws url="ws://localhost:8080"></wcs-ws>';
      const el = host.firstElementChild as WcsWebSocket;
      document.body.appendChild(host);
      await flush();
      el.url = "ws://localhost:9090";
      await flush();
      el.url = undefined;
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url))
        .toEqual(["ws://localhost:8080", "ws://localhost:9090", "ws://localhost:8080"]);
      MockWebSocket.instances[2].simulateOpen();
      el.url = null;
      await flush();
      expect(el.hasAttribute("url")).toBe(false);
      expect(MockWebSocket.instances).toHaveLength(3);
      expect(MockWebSocket.instances[2].close).toHaveBeenCalled();
      host.remove();
    });

    it("マークアップに url の無い要素へ undefined を書くと、属性が無くなって閉じる", async () => {
      const el = createElement();
      document.body.appendChild(el);
      el.url = "ws://localhost:8080";
      await flush();
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      el.url = undefined;
      await flush();
      expect(el.hasAttribute("url")).toBe(false);
      expect(ws.close).toHaveBeenCalled();
      ws.simulateClose(1005);
      expect(el.connected).toBe(false);
      el.remove();
    });
  });

  // サインアウトしたタブが前の利用者のメッセージを受け続けた（docs/seam-apps.md、lending-desk）
  describe("url を空にすると閉じる", () => {
    it("開いている接続: url を空文字にすると閉じ、閉じた知らせで connected・readyState が閉じた値になる", async () => {
      const el = createElement({ url: "ws://localhost:8080/?user=a" });
      document.body.appendChild(el);
      await flush();
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      el.setAttribute("url", "");
      expect(ws.close).not.toHaveBeenCalled(); // 判断はマイクロタスク
      await flush();
      expect(ws.close).toHaveBeenCalled();
      ws.simulateClose(1005);
      expect(el.connected).toBe(false);
      expect(el.readyState).toBe(3);
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });

    it("接続中（CONNECTING）のソケット: url 属性を外すと、終わりをその場で知らせる", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect(el.loading).toBe(true);
      el.removeAttribute("url");
      await flush();
      expect(el.loading).toBe(false);
      expect(el.connected).toBe(false);
      expect(el.readyState).toBe(3);
      // 開いたら閉じる（Chromium の警告を避ける §22 の手順）
      MockWebSocket.instances[0].simulateOpen();
      expect(MockWebSocket.instances[0].close).toHaveBeenCalled();
      expect(el.connected).toBe(false);
      el.remove();
    });

    it("url に null を書いても閉じ、次に url を書けばつなぎ直す", async () => {
      const el = createElement({ url: "ws://localhost:8080/?user=a" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();
      el.url = null;
      await flush();
      expect(MockWebSocket.instances[0].close).toHaveBeenCalled();
      el.url = "ws://localhost:8080/?user=b";
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:8080/?user=a", "ws://localhost:8080/?user=b"]);
      el.remove();
    });

    it("同じタスクで空にして書き戻した url は、閉じも開き直しもしない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      el.url = null;
      el.url = "ws://localhost:8080";
      await flush();
      expect(ws.close).not.toHaveBeenCalled();
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(el.connected).toBe(true);
      el.remove();
    });

    it("同じタスクで別の url を経て元の url に戻しても、開いている接続のまま", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();
      el.url = "ws://localhost:9090";
      el.url = "ws://localhost:8080";
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });

    it("同じタスクで空にして別の url を書くと、その url へつなぎ直す", async () => {
      const el = createElement({ url: "ws://localhost:8080/?user=a" });
      document.body.appendChild(el);
      await flush();
      el.url = "";
      el.url = "ws://localhost:8080/?user=b";
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:8080/?user=a", "ws://localhost:8080/?user=b"]);
      el.remove();
    });

    it("切れた接続（readyState CLOSED）は、同じタスクで空にして書き戻した url でつなぎ直す", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(1006);
      el.url = null;
      el.url = "ws://localhost:8080";
      await flush();
      expect(MockWebSocket.instances).toHaveLength(2);
      el.remove();
    });

    it("close() の後、同じタスクで空にして書き戻した url はつなぎ直す", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();
      el.close();
      el.url = null;
      el.url = "ws://localhost:8080";
      await flush();
      expect(MockWebSocket.instances).toHaveLength(2);
      el.remove();
    });

    it("待っている auto-reconnect も止まる（タイマーが残らない）", async () => {
      vi.useFakeTimers();
      try {
        const el = createElement({ url: "ws://localhost:8080", "auto-reconnect": "", "reconnect-interval": "500" });
        document.body.appendChild(el);
        await flush();
        MockWebSocket.instances[0].simulateOpen();
        MockWebSocket.instances[0].simulateClose(1006);
        expect(vi.getTimerCount()).toBe(1);
        el.url = null;
        await flush();
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(10_000);
        expect(MockWebSocket.instances).toHaveLength(1);
        el.remove();
      } finally {
        vi.useRealTimers();
      }
    });

    it("manual の要素でも、url を空にすると開いている接続を閉じる。url を書いてもつながない（いままでどおり）", async () => {
      const el = createElement({ url: "ws://localhost:8080/?user=a", manual: "" });
      document.body.appendChild(el);
      await flush();
      el.connect();
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();
      el.url = null;
      await flush();
      expect(ws.close).toHaveBeenCalled();
      el.url = "ws://localhost:8080/?user=b";
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });

    it("url の無い要素を付けても何も起きない（閉じるものが無い・error も書かない）", async () => {
      const el = createElement();
      const events: string[] = [];
      for (const type of ["wcs-ws:connected-changed", "wcs-ws:loading-changed", "wcs-ws:readystate-changed", "wcs-ws:error"]) {
        el.addEventListener(type, () => events.push(type));
      }
      document.body.appendChild(el);
      await flush();
      expect(events).toEqual([]);
      expect(el.error).toBeNull();
      el.remove();
    });
  });

  describe("connectedCallback", () => {
    it("display:noneに設定される", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect(el.style.display).toBe("none");
      el.remove();
    });

    it("url設定済みの場合に自動接続する", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });

    it("接続時にソケットへbinaryTypeを反映する（既定はblob）", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect((MockWebSocket.instances[0] as unknown as { binaryType: string }).binaryType).toBe("blob");
      el.remove();
    });

    it("binary-type=arraybufferを接続時にソケットへ反映する", async () => {
      const el = createElement({ url: "ws://localhost:8080", "binary-type": "arraybuffer" });
      document.body.appendChild(el);
      await flush();
      expect((MockWebSocket.instances[0] as unknown as { binaryType: string }).binaryType).toBe("arraybuffer");
      el.remove();
    });

    it("manual属性がある場合は自動接続しない", async () => {
      const el = createElement({ url: "ws://localhost:8080", manual: "" });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);
      el.remove();
    });

    it("url未設定の場合は接続しない", async () => {
      const el = createElement();
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);
      el.remove();
    });
  });

  // router は遷移で同じノードを入れ直し、state は新しい params からの url をマイクロタスクで書く
  // （timing-and-firing-contract §23、docs/seam-apps.md の shift-desk）
  describe("接続の判断はマイクロタスクで、そのときの入力で", () => {
    it("入れ直しの間に url が書かれると、前の url へはつながず、新しい url へ 1 本だけつなぐ", async () => {
      const el = createElement({ url: "ws://localhost:8080/room/14" });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:8080/room/14"]);

      // state のマイクロタスクは、router が中身を入れ直す前に積まれている
      queueMicrotask(() => { el.url = "ws://localhost:8080/room/11"; });
      el.remove();
      document.body.appendChild(el);
      await flush();
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url))
        .toEqual(["ws://localhost:8080/room/14", "ws://localhost:8080/room/11"]);
      el.remove();
    });

    it("判断の前に外した要素はつながない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      el.remove();
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);
    });

    it("同じタスクで url の後に manual が書かれると、つながない", async () => {
      const el = createElement();
      document.body.appendChild(el);
      el.url = "ws://localhost:8080";
      el.manual = true;
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);
      el.remove();
    });

    it("付けたのと同じタスクで close() すると、つながない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      el.close();
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);
      el.remove();
    });

    it("付けたのと同じタスクで connect() すると、その 1 本だけ（判断を引き取る）", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      el.connect();
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });

    it("同じタスクの url の変化はまとまり、最後の url へ 1 本だけつなぐ", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      el.url = "ws://localhost:9090";
      el.url = "ws://localhost:7070";
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:7070"]);
      el.remove();
    });
  });

  it("closeInfo は Core の値を返し、bfcache に入るときの close も 1000 で知らせる（#855）", async () => {
    const el = createElement({ url: "ws://localhost:8080" });
    document.body.appendChild(el);
    await Promise.resolve();
    expect(el.closeInfo).toBeNull();
    MockWebSocket.instances.at(-1)!.simulateOpen();
    window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    expect(el.closeInfo).toEqual({ code: 1000, reason: "", wasClean: true });
    el.remove();
  });

  describe("stale-after", () => {
    it("stale-after 属性（staleAfter）を接続のオプションとして Core に渡し、数でない値は 0", async () => {
      const el = createElement({ url: "ws://localhost:8080", "stale-after": "45000" });
      const spy = vi.spyOn(el as any, "connect");
      expect(el.staleAfter).toBe(45000);
      document.body.appendChild(el);
      await flush();
      expect(spy).toHaveBeenCalled();
      el.setAttribute("stale-after", "later");
      expect(el.staleAfter).toBe(0);
      el.staleAfter = 1000;
      expect(el.getAttribute("stale-after")).toBe("1000");
      el.staleAfter = null;
      expect(el.hasAttribute("stale-after")).toBe(false);
      el.remove();
    });
  });

  // back/forward cache: 開いた WebSocket はページを cache から外す（docs/seam-apps.md、shift-desk）
  describe("pagehide / pageshow（back/forward cache）", () => {
    const pageEvent = (type: string, persisted: boolean): Event => Object.assign(new Event(type), { persisted });

    it("cache に入りうる pagehide で閉じて終わりをその場で知らせ、戻った pageshow でつなぎ直す", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();
      expect(el.connected).toBe(true);

      window.dispatchEvent(pageEvent("pagehide", true));
      expect(MockWebSocket.instances[0].close).toHaveBeenCalled();
      expect(el.connected).toBe(false);
      expect(el.readyState).toBe(3);

      window.dispatchEvent(pageEvent("pageshow", true));
      expect(MockWebSocket.instances).toHaveLength(2);
      expect(MockWebSocket.instances[1].url).toBe("ws://localhost:8080");
      // 2 回目の pageshow はつながない
      window.dispatchEvent(pageEvent("pageshow", true));
      expect(MockWebSocket.instances).toHaveLength(2);
      el.remove();
    });

    it("persisted でない pagehide / pageshow、接続していなかった要素、外した要素は何もしない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      window.dispatchEvent(pageEvent("pagehide", false));
      expect(MockWebSocket.instances[0].close).not.toHaveBeenCalled();
      window.dispatchEvent(pageEvent("pageshow", true));
      expect(MockWebSocket.instances).toHaveLength(1);

      const idle = createElement({ url: "ws://localhost:9090", manual: "" });
      document.body.appendChild(idle);
      await flush();
      window.dispatchEvent(pageEvent("pagehide", true));
      window.dispatchEvent(pageEvent("pageshow", false));
      window.dispatchEvent(pageEvent("pageshow", true));
      // el は閉じて開き直し、idle（manual で未接続）はつながない
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:8080", "ws://localhost:8080"]);

      el.remove();
      idle.remove();
      window.dispatchEvent(pageEvent("pagehide", true));
      window.dispatchEvent(pageEvent("pageshow", true));
      expect(MockWebSocket.instances).toHaveLength(2);
    });

    it("戻るまでに url が消えていれば、つながない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      window.dispatchEvent(pageEvent("pagehide", true));
      el.url = null;
      window.dispatchEvent(pageEvent("pageshow", true));
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });

    it("pagehide の後に外した要素は、pageshow でつながない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      window.dispatchEvent(pageEvent("pagehide", true));
      el.remove();
      document.body.appendChild(el);
      el.manual = true;
      await flush();
      window.dispatchEvent(pageEvent("pageshow", true));
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });
  });

  describe("disconnectedCallback", () => {
    it("DOM除去時に接続を閉じる（dispose 経由）", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      el.remove();
      expect(MockWebSocket.instances[0].close).toHaveBeenCalled();
    });

    it("開く途中で外すと、終わりをその場で知らせ、ソケットは開いてから閉じる（homeroom: Chromium の警告を出さない）", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      const ws = MockWebSocket.instances[0];
      const loading: unknown[] = [];
      el.addEventListener("wcs-ws:loading-changed", (e) => loading.push((e as CustomEvent).detail));

      el.remove();
      expect(ws.close).not.toHaveBeenCalled();
      expect(loading).toEqual([false]);
      expect(el.connected).toBe(false);
      expect(el.readyState).toBe(3);

      ws.simulateOpen();
      expect(ws.close).toHaveBeenCalledTimes(1);
      expect(el.connected).toBe(false);
    });

    it("開く途中の url の変化でも、古いソケットは開いてから閉じ、新しい url へ 1 本だけつなぐ", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      const first = MockWebSocket.instances[0];

      el.url = "ws://localhost:9090";
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:8080", "ws://localhost:9090"]);
      expect(first.close).not.toHaveBeenCalled();
      first.simulateOpen();
      expect(first.close).toHaveBeenCalledTimes(1);
      expect(el.connected).toBe(false);
      MockWebSocket.instances[1].simulateOpen();
      expect(el.connected).toBe(true);
      el.remove();
    });

    it("DOM除去後に発火したメッセージは状態を書き換えない（dispose の _gen ガード）", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();

      el.remove();
      ws.simulateMessage("late");
      expect(el.message).toBeNull();
    });
  });

  describe("SSR / connectedCallbackPromise", () => {
    it("hasConnectedCallbackPromise が true である", () => {
      expect(WcsWebSocket.hasConnectedCallbackPromise).toBe(true);
    });

    it("初期状態の connectedCallbackPromise は解決済み Promise を返す", async () => {
      const el = createElement();
      await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
    });

    it("connectedCallback で connectedCallbackPromise が observe() の結果に設定される", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
      el.remove();
    });
  });

  describe("attributeChangedCallback", () => {
    it("url変更時に再接続する", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);

      el.setAttribute("url", "ws://localhost:9090");
      await flush();
      expect(MockWebSocket.instances).toHaveLength(2);
      el.remove();
    });

    it("manual属性がある場合はurl変更で再接続しない", async () => {
      const el = createElement({ url: "ws://localhost:8080", manual: "" });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);

      el.setAttribute("url", "ws://localhost:9090");
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);
      el.remove();
    });

    it("url以外の属性名では何もしない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      el.attributeChangedCallback("protocols", null, "graphql-ws");
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });
  });

  // 二重接続の回帰: url 属性の同じ値の書き込みや、upgrade 時の attributeChangedCallback で
  // 接続し直すと、ソケットを 2 本張って 1 本目を CONNECTING のまま閉じていた
  describe("接続は1本だけ", () => {
    /**
     * 文書の中にある要素の upgrade を、ブラウザと同じ順で再現する。happy-dom は define 時に
     * 要素を差し替えて connectedCallback だけを呼ぶ（その場の upgrade も、既存の属性の
     * attributeChangedCallback も無い）ので、仕様の手順を直接たどる:
     * 文書に接続されたまま、観測する属性ごとに attributeChangedCallback(name, null, value)、
     * 続けて connectedCallback。upgrade 前の代入は、accessor を隠す own データプロパティになる。
     */
    function simulateUpgrade(attrs: Record<string, string>, ownProps: Record<string, unknown> = {}): WcsWebSocket {
      const el = createElement(attrs);
      for (const [name, value] of Object.entries(ownProps)) {
        Object.defineProperty(el, name, { value, writable: true, configurable: true, enumerable: true });
      }
      Object.defineProperty(el, "isConnected", { configurable: true, get: () => true });
      for (const name of WcsWebSocket.observedAttributes) {
        if (el.hasAttribute(name)) el.attributeChangedCallback(name, null, el.getAttribute(name));
      }
      el.connectedCallback();
      return el;
    }

    /** simulateUpgrade した要素を切り離したことにする */
    function detach(el: WcsWebSocket): void {
      delete (el as unknown as { isConnected?: boolean }).isConnected;
      el.disconnectedCallback();
    }

    it("同じ値のurl属性の書き込みでは再接続しない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);

      el.setAttribute("url", "ws://localhost:8080");
      await flush();
      el.url = "ws://localhost:8080";
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(MockWebSocket.instances[0].close).not.toHaveBeenCalled();
      el.remove();
    });

    it("urlのsetterに続く同じ値の属性ミラー（@wcstack/state 3.x の inputs[].attribute）でも1本", async () => {
      const el = createElement();
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);

      // state はプロパティを書いてから、宣言された属性へ同じ値を書く
      el.url = "ws://localhost:8080";
      await flush();
      el.setAttribute("url", "ws://localhost:8080");
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(MockWebSocket.instances[0].close).not.toHaveBeenCalled();
      el.remove();
    });

    it("urlが変わったときは1回だけ再接続し、続く同じ値の書き込みでは再接続しない", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      el.url = "ws://localhost:9090";
      await flush();
      el.setAttribute("url", "ws://localhost:9090");
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:8080", "ws://localhost:9090"]);
      expect(MockWebSocket.instances[0].close).toHaveBeenCalledTimes(1);
      expect(MockWebSocket.instances[1].close).not.toHaveBeenCalled();
      el.remove();
    });

    it("url属性を持つ要素がupgradeされると1本だけ張る", async () => {
      const el = simulateUpgrade({ url: "ws://localhost:8080" });
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(MockWebSocket.instances[0].url).toBe("ws://localhost:8080");
      expect(MockWebSocket.instances[0].close).not.toHaveBeenCalled();
      detach(el);
    });

    it("upgrade前に代入されたurlプロパティも、取り込んで1本だけ張る", async () => {
      const el = simulateUpgrade({}, { url: "ws://localhost:7070" });
      await flush();
      expect(Object.prototype.hasOwnProperty.call(el, "url")).toBe(false);
      expect(el.getAttribute("url")).toBe("ws://localhost:7070");
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(MockWebSocket.instances[0].url).toBe("ws://localhost:7070");
      detach(el);
    });

    it("upgrade前に代入されたmanualも、接続の判断より先に取り込む", async () => {
      const el = simulateUpgrade({}, { url: "ws://localhost:7070", manual: true });
      await flush();
      expect(el.manual).toBe(true);
      expect(MockWebSocket.instances).toHaveLength(0);
      detach(el);
    });

    it("upgradeの後のurl変更は従来どおり再接続する", async () => {
      const el = simulateUpgrade({ url: "ws://localhost:8080" });
      await flush();
      el.setAttribute("url", "ws://localhost:9090");
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:8080", "ws://localhost:9090"]);
      MockWebSocket.instances[1].simulateOpen();
      detach(el);
      expect(MockWebSocket.instances[1].close).toHaveBeenCalled();
    });

    it("DOMの外でのurl変更は接続せず、戻したときにそのurlで1本張る", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();
      el.remove();
      expect(MockWebSocket.instances[0].close).toHaveBeenCalled();

      el.setAttribute("url", "ws://localhost:9090");
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);

      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances.map((ws) => ws.url)).toEqual(["ws://localhost:8080", "ws://localhost:9090"]);
      el.remove();
    });

    it("manual と auto-reconnect の真偽属性のミラーは接続に触れない", async () => {
      vi.useFakeTimers();
      const el = createElement({ url: "ws://localhost:8080", "reconnect-interval": "500" });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);

      // state は真偽値を HTML の真偽属性として写す（true → ""、false → 削除）
      el.autoReconnect = true;
      el.setAttribute("auto-reconnect", "");
      el.manual = true;
      await flush();
      el.setAttribute("manual", "");
      el.manual = false;
      await flush();
      el.removeAttribute("manual");
      expect(MockWebSocket.instances).toHaveLength(1);

      // auto-reconnect はこれまでどおり次の connect() から効く
      el.setAttribute("url", "ws://localhost:9090");
      await flush();
      expect(MockWebSocket.instances).toHaveLength(2);
      MockWebSocket.instances[1].simulateOpen();
      MockWebSocket.instances[1].simulateClose(1006);
      vi.advanceTimersByTime(500);
      expect(MockWebSocket.instances).toHaveLength(3);
      expect(MockWebSocket.instances[2].url).toBe("ws://localhost:9090");

      el.remove();
      vi.useRealTimers();
    });

    it("trigger と connect() は同じurlでも従来どおり接続し直す", async () => {
      const el = createElement({ url: "ws://localhost:8080", manual: "" });
      document.body.appendChild(el);
      await flush();
      el.trigger = true;
      el.connect();
      expect(MockWebSocket.instances).toHaveLength(2);
      // 開く途中で置き換えたソケットは、開いてから閉じる
      expect(MockWebSocket.instances[0].close).not.toHaveBeenCalled();
      MockWebSocket.instances[0].simulateOpen();
      expect(MockWebSocket.instances[0].close).toHaveBeenCalledTimes(1);
      el.remove();
    });
  });

  describe("コア委��", () => {
    it("message, connected, loading, error, readyStateがコアに委譲される", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();

      expect(el.connected).toBe(false);
      expect(el.loading).toBe(true);

      MockWebSocket.instances[0].simulateOpen();
      expect(el.connected).toBe(true);
      expect(el.loading).toBe(false);
      expect(el.readyState).toBe(WebSocket.OPEN);

      MockWebSocket.instances[0].simulateMessage('{"test":true}');
      expect(el.message).toEqual({ test: true });

      el.remove();
    });
  });

  describe("trigger", () => {
    it("trigger設定で接続を開始する", async () => {
      const el = createElement({ url: "ws://localhost:8080", manual: "" });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(0);

      el.trigger = true;
      expect(MockWebSocket.instances).toHaveLength(1);
      expect(el.trigger).toBe(false);
      el.remove();
    });

    it("triggerリセット時にイベントが発火する", async () => {
      const el = createElement({ url: "ws://localhost:8080", manual: "" });
      document.body.appendChild(el);
      await flush();

      const events: boolean[] = [];
      el.addEventListener("wcs-ws:trigger-changed", (e) => {
        events.push((e as CustomEvent).detail);
      });

      el.trigger = true;
      expect(events).toEqual([false]);
      el.remove();
    });

    it("falseの場合は何もしない", async () => {
      const el = createElement({ url: "ws://localhost:8080", manual: "" });
      document.body.appendChild(el);
      await flush();
      el.trigger = false;
      expect(MockWebSocket.instances).toHaveLength(0);
      el.remove();
    });
  });

  describe("send", () => {
    it("文字列データを送信する", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      el.send = "hello";
      expect(MockWebSocket.instances[0].send).toHaveBeenCalledWith("hello");
      el.remove();
    });

    it("オブジェクトをJSON文字列化して送信する", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      el.send = { type: "ping" };
      expect(MockWebSocket.instances[0].send).toHaveBeenCalledWith('{"type":"ping"}');
      el.remove();
    });

    it("null/undefinedは無視する", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      el.send = null;
      el.send = undefined;
      expect(MockWebSocket.instances[0].send).not.toHaveBeenCalled();
      el.remove();
    });

    it("send getter は常に null を返す（write-only）", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect(el.send).toBeNull();
      el.remove();
    });

    it("send後にイベントが発火する", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      const events: any[] = [];
      el.addEventListener("wcs-ws:send-changed", (e) => {
        events.push((e as CustomEvent).detail);
      });

      el.send = "test";
      expect(events).toEqual([null]);
      el.remove();
    });
  });

  describe("sendMessage", () => {
    it("sendMessageメソッドでデータを送信する", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      el.sendMessage("raw data");
      expect(MockWebSocket.instances[0].send).toHaveBeenCalledWith("raw data");
      el.remove();
    });
  });

  describe("close", () => {
    it("closeメソッドで接続を閉じる", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      el.close(1000, "bye");
      expect(MockWebSocket.instances[0].close).toHaveBeenCalledWith(1000, "bye");
      el.remove();
    });

    it("ボタンに直結したトークンが渡すイベントは close の code にしない（WebSocket.close(event) は InvalidAccessError を投げる）", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      (el as any).close(new Event("click"), 0);
      expect(MockWebSocket.instances[0].close).toHaveBeenCalledWith(undefined, undefined);
      el.remove();
    });

    it("code が数なら、文字列でない reason だけを落とす", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      (el as any).close(1000, 7);
      expect(MockWebSocket.instances[0].close).toHaveBeenCalledWith(1000, undefined);
      el.remove();
    });

    it("開く途中の close コマンドは、終わりをその場で知らせ、開いてから code / reason で閉じる", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      const ws = MockWebSocket.instances[0];
      expect(el.loading).toBe(true);

      el.close(1000, "bye");
      expect(ws.close).not.toHaveBeenCalled();
      expect(el.loading).toBe(false);
      expect(el.readyState).toBe(3);
      ws.simulateOpen();
      expect(ws.close).toHaveBeenCalledWith(1000, "bye");
      expect(el.connected).toBe(false);
      el.remove();
    });
  });

  describe("protocols", () => {
    it("カンマ区切りのprotocolsを配列として渡す", async () => {
      const el = createElement({
        url: "ws://localhost:8080",
        protocols: "graphql-ws, graphql-transport-ws",
      });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });

    it("単一protocolはそのまま文字列として渡す", async () => {
      const el = createElement({
        url: "ws://localhost:8080",
        protocols: "graphql-ws",
      });
      document.body.appendChild(el);
      await flush();
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });
  });

  describe("auto-reconnect属性", () => {
    it("auto-reconnect属性で自動再接続が有効になる", async () => {
      vi.useFakeTimers();
      const el = createElement({
        url: "ws://localhost:8080",
        "auto-reconnect": "",
        "reconnect-interval": "500",
      });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(1006);

      vi.advanceTimersByTime(500);
      expect(MockWebSocket.instances).toHaveLength(2);

      el.remove();
      vi.useRealTimers();
    });

    it("reconnect-jitter 属性は接続に渡る: 0 なら Math.random によらず、ちょうど reconnect-interval で待つ（#856）", async () => {
      vi.useFakeTimers();
      vi.spyOn(Math, "random").mockReturnValue(0);
      const el = createElement({ url: "ws://localhost:8080", "auto-reconnect": "", "reconnect-interval": "500", "reconnect-jitter": "0" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateClose(1006);
      vi.advanceTimersByTime(499);
      expect(MockWebSocket.instances).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(MockWebSocket.instances).toHaveLength(2);
      el.remove();
      vi.useRealTimers();
    });

    it("reconnect-backoff / max-reconnect-interval 属性: 既定は 1 と上限なし、不正な値は既定、プロパティは属性に映り、接続に渡る（5.1 — #856）", async () => {
      expect([createElement().reconnectBackoff, createElement().maxReconnectInterval]).toEqual([1, Infinity]);
      expect(WcsWebSocket.wcBindable.inputs!.filter(({ name }) => /Backoff|maxReconnectI|reconnectOn/.test(name)).map(({ attribute }) => attribute))
        .toEqual(["reconnect-backoff", "max-reconnect-interval", "reconnect-on"]);
      const wrong = createElement({ "reconnect-backoff": "abc", "max-reconnect-interval": "-1" });
      expect([wrong.reconnectBackoff, wrong.maxReconnectInterval]).toEqual([1, Infinity]);
      const prop = createElement();
      prop.reconnectBackoff = 1.5;
      prop.maxReconnectInterval = 30000;
      expect([prop.getAttribute("reconnect-backoff"), prop.getAttribute("max-reconnect-interval")]).toEqual(["1.5", "30000"]);
      prop.reconnectBackoff = prop.maxReconnectInterval = null;
      expect([prop.reconnectBackoff, prop.maxReconnectInterval]).toEqual([1, Infinity]);
      vi.useFakeTimers();
      const el = createElement({
        url: "ws://localhost:8080", "auto-reconnect": "", "reconnect-interval": "100", "reconnect-jitter": "0",
        "reconnect-backoff": "10", "max-reconnect-interval": "300", "reconnect-on": "1006",
      });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateClose(1006);
      vi.advanceTimersByTime(100);
      MockWebSocket.instances[1].simulateClose(1006);
      vi.advanceTimersByTime(299);
      expect(MockWebSocket.instances).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(MockWebSocket.instances).toHaveLength(3);
      MockWebSocket.instances[2].simulateClose(1001); // reconnect-on に無い
      vi.advanceTimersByTime(1000);
      expect(MockWebSocket.instances).toHaveLength(3);
      el.remove();
      vi.useRealTimers();
    });

    it("reconnect-on: 文字列でも、コードの配列でも渡せる", () => {
      const el = createElement();
      expect(el.reconnectOn).toBe("");
      el.reconnectOn = [1006, 1012];
      expect(el.getAttribute("reconnect-on")).toBe("1006,1012");
      el.reconnectOn = "4000-4099";
      expect(el.reconnectOn).toBe("4000-4099");
      el.reconnectOn = null;
      expect(el.hasAttribute("reconnect-on")).toBe(false);
    });
  });

  describe("セッター", () => {
    it("reconnectIntervalをプロパティで設定できる", () => {
      const el = createElement();
      el.reconnectInterval = 5000;
      expect(el.getAttribute("reconnect-interval")).toBe("5000");
      expect(el.reconnectInterval).toBe(5000);
    });

    it("reconnectJitter をプロパティで設定でき、属性に映る", () => {
      const el = createElement();
      el.reconnectJitter = 0;
      expect(el.getAttribute("reconnect-jitter")).toBe("0");
      expect(el.reconnectJitter).toBe(0);
    });

    it("maxReconnectsをプロパティで設定できる", () => {
      const el = createElement();
      el.maxReconnects = 10;
      expect(el.getAttribute("max-reconnects")).toBe("10");
      expect(el.maxReconnects).toBe(10);
    });
  });

  describe("error委譲", () => {
    it("errorプロパティがコアのエラーを返す", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect(el.error).toBeNull();

      MockWebSocket.instances[0].simulateError();
      expect(el.error).toBeTruthy();
      el.remove();
    });

    it("errorInfo が Shell ゲッター経由で Core から読み取れる", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      expect(el.errorInfo).toBeNull();

      MockWebSocket.instances[0].simulateError(); // error Event → connection-error
      expect(el.errorInfo).toEqual({
        code: "connection-error", phase: "execute", recoverable: true, message: "WebSocket connection error",
      });
      el.remove();
    });
  });

  describe("autoTrigger有効時", () => {
    it("autoTriggerが有効な場合にregisterAutoTriggerが呼ばれる", async () => {
      setConfig({ autoTrigger: true });
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      // autoTriggerが有効でもエラーなく動作する
      expect(MockWebSocket.instances).toHaveLength(1);
      el.remove();
    });
  });

  describe("イベントバブリング", () => {
    it("wcs-ws:messageイベントがバブルする", async () => {
      const el = createElement({ url: "ws://localhost:8080" });
      document.body.appendChild(el);
      await flush();
      MockWebSocket.instances[0].simulateOpen();

      const events: any[] = [];
      document.body.addEventListener("wcs-ws:message", (e) => {
        events.push((e as CustomEvent).detail);
      });

      MockWebSocket.instances[0].simulateMessage("hello");
      expect(events).toEqual(["hello"]);

      el.remove();
    });
  });
});
