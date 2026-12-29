import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { WcsBroadcast } from "../src/components/Broadcast";
import { BroadcastCore } from "../src/core/BroadcastCore";
import {
  FakeBroadcastChannel,
  installBroadcastChannel,
  restoreBroadcastChannel,
} from "./mocks";

beforeAll(() => {
  if (!customElements.get("wcs-broadcast")) {
    customElements.define("wcs-broadcast", WcsBroadcast);
  }
});

function makeElement(attrs: Record<string, string> = {}): WcsBroadcast {
  const el = document.createElement("wcs-broadcast") as WcsBroadcast;
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

describe("WcsBroadcast の wcBindable の commands", () => {
  it("Core と同じ open/post/close で、post は name を要る（wc-bindable 0.11 の requires）。名前は宣言したメンバー", () => {
    const decl = WcsBroadcast.wcBindable;
    expect(decl.commands!.map((c) => c.name)).toEqual(BroadcastCore.wcBindable.commands!.map((c) => c.name));
    expect(decl.commands!.map((c) => [c.name, c.requires])).toEqual([["open", undefined], ["post", ["name"]], ["close", undefined]]);
    const members = [...decl.properties.map((p) => p.name), ...decl.inputs!.map((i) => i.name)];
    for (const c of decl.commands!) for (const r of c.requires ?? []) expect(members, `${c.name} → ${r}`).toContain(r);
    // the Core's open(name) takes the name as an argument: its post requires nothing it declares
    expect(BroadcastCore.wcBindable.commands!.every((c) => c.requires === undefined)).toBe(true);
  });
});

describe("WcsBroadcast", () => {
  beforeEach(() => {
    installBroadcastChannel();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    restoreBroadcastChannel();
  });

  describe("属性アクセサ", () => {
    it("name の get/set が属性に反映される", () => {
      const el = makeElement();
      expect(el.name).toBe("");
      el.name = "room";
      expect(el.getAttribute("name")).toBe("room");
      expect(el.name).toBe("room");
    });

    it("manual の get/set が属性に反映される", () => {
      const el = makeElement();
      expect(el.manual).toBe(false);
      el.manual = true;
      expect(el.hasAttribute("manual")).toBe(true);
      el.manual = false;
      expect(el.hasAttribute("manual")).toBe(false);
    });

    it("undefined はマークアップに書かれた属性へ戻し、null は属性を外す（P1 / P2）", () => {
      const host = document.createElement("div");
      host.innerHTML = '<wcs-broadcast name="authored" manual></wcs-broadcast>';
      const el = host.firstElementChild as WcsBroadcast;
      el.name = "bound";
      el.manual = false;
      el.name = undefined;
      el.manual = undefined;
      expect(el.name).toBe("authored");
      expect(el.manual).toBe(true);
      el.name = null;
      el.manual = null;
      // 文字列 "null" ではなく属性なし（既定値）
      expect(el.hasAttribute("name")).toBe(false);
      expect(el.name).toBe("");
      expect(el.manual).toBe(false);
    });

    it("接続後の name の undefined / null で \"undefined\" / \"null\" チャンネルを開かない", () => {
      const el = makeElement({ name: "room" });
      document.body.appendChild(el);
      el.name = "other";
      el.name = undefined;
      expect(el.name).toBe("room");
      el.name = null;
      const names = FakeBroadcastChannel.created.map((c) => c.name);
      expect(names).toEqual(["room", "other", "room"]);
    });
  });

  describe("connectedCallback", () => {
    it("display:none を設定する", () => {
      const el = makeElement({ name: "room" });
      document.body.appendChild(el);
      expect(el.style.display).toBe("none");
    });

    it("name があり manual でなければ接続時にチャンネルを開く", () => {
      const el = makeElement({ name: "room" });
      document.body.appendChild(el);
      expect(FakeBroadcastChannel.created).toHaveLength(1);
      expect(FakeBroadcastChannel.created[0].name).toBe("room");
    });

    it("name が無ければ開かない", () => {
      const el = makeElement();
      document.body.appendChild(el);
      expect(FakeBroadcastChannel.created).toHaveLength(0);
    });

    // router は遷移で同じノードを入れ直し、state は新しい params からの name をマイクロタスクで書く
    // （timing-and-firing-contract §23、docs/seam-apps.md の shift-desk）
    describe("入れ直しはマイクロタスクで、そのときの name で開く", () => {
      const flush = (): Promise<void> => new Promise((r) => queueMicrotask(r));

      it("最初の接続はその場で開く（同じタスクの post が届く）", () => {
        const el = makeElement({ name: "room" });
        document.body.appendChild(el);
        expect(FakeBroadcastChannel.created.map((c) => c.name)).toEqual(["room"]);
      });

      it("入れ直しの間に name が書かれると、前のチャンネルを開かず、新しいチャンネルを 1 回だけ開く", async () => {
        const el = makeElement({ name: "ticket-14" });
        document.body.appendChild(el);
        queueMicrotask(() => { el.name = "ticket-11"; });
        el.remove();
        document.body.appendChild(el);
        await flush();
        await flush();
        expect(FakeBroadcastChannel.created.map((c) => c.name)).toEqual(["ticket-14", "ticket-11"]);
      });

      it("入れ直しの間に manual が書かれると開かない", async () => {
        const el = makeElement({ name: "room" });
        document.body.appendChild(el);
        el.remove();
        document.body.appendChild(el);
        el.manual = true;
        await flush();
        expect(FakeBroadcastChannel.created).toHaveLength(1);
      });

      it("入れ直しと同じタスクの close() は開かせず、open() は 1 回だけ開く", async () => {
        const el = makeElement({ name: "room" });
        document.body.appendChild(el);
        el.remove();
        document.body.appendChild(el);
        el.close();
        await flush();
        expect(FakeBroadcastChannel.created).toHaveLength(1);
        el.remove();
        document.body.appendChild(el);
        el.open();
        await flush();
        expect(FakeBroadcastChannel.created).toHaveLength(2);
      });

      it("同じタスクで 2 回入れ直しても 1 回だけ開き、開く前に外せば開かない", async () => {
        const el = makeElement({ name: "room" });
        document.body.appendChild(el);
        el.remove();
        document.body.appendChild(el);
        el.remove();
        document.body.appendChild(el);
        await flush();
        expect(FakeBroadcastChannel.created).toHaveLength(2);
        el.remove();
        document.body.appendChild(el);
        el.remove();
        await flush();
        expect(FakeBroadcastChannel.created).toHaveLength(2);
      });
    });

    it("manual のときは接続時に開かない", () => {
      const el = makeElement({ name: "room", manual: "" });
      document.body.appendChild(el);
      expect(FakeBroadcastChannel.created).toHaveLength(0);
    });
  });

  describe("attributeChangedCallback", () => {
    it("接続後に name を変えると新チャンネルを開く", () => {
      const el = makeElement({ name: "a" });
      document.body.appendChild(el);
      el.setAttribute("name", "b");
      expect(FakeBroadcastChannel.created).toHaveLength(2);
      expect(FakeBroadcastChannel.registry.get("a")!.size).toBe(0);
      expect(FakeBroadcastChannel.registry.get("b")!.size).toBe(1);
    });

    it("manual のときは name 変更で開かない", () => {
      const el = makeElement({ name: "a", manual: "" });
      document.body.appendChild(el);
      el.setAttribute("name", "b");
      expect(FakeBroadcastChannel.created).toHaveLength(0);
    });

    it("未接続のときは name 変更で開かない", () => {
      const el = makeElement();
      el.setAttribute("name", "a"); // not connected yet
      expect(FakeBroadcastChannel.created).toHaveLength(0);
    });

    it("name を空にしても開かない", () => {
      const el = makeElement({ name: "a" });
      document.body.appendChild(el);
      el.removeAttribute("name");
      expect(FakeBroadcastChannel.created).toHaveLength(1); // 接続時の1回のみ
    });
  });

  describe("コマンド", () => {
    it("open() は name 属性のチャンネルを開く", () => {
      const el = makeElement({ name: "room", manual: "" });
      document.body.appendChild(el);
      expect(FakeBroadcastChannel.created).toHaveLength(0);
      el.open();
      expect(FakeBroadcastChannel.created).toHaveLength(1);
    });

    it("open() は name が空なら no-op", () => {
      const el = makeElement({ manual: "" });
      document.body.appendChild(el);
      el.open();
      expect(FakeBroadcastChannel.created).toHaveLength(0);
    });

    it("同一 name の別 <wcs-broadcast> には届くが送信元自身は受け取らない（self-exclusion ＋ 同一タブ共存）", () => {
      const a = makeElement({ name: "room" });
      const b = makeElement({ name: "room" });
      document.body.appendChild(a);
      document.body.appendChild(b);

      a.post("hello");
      expect(b.message).toBe("hello");
      expect(a.message).toBeNull();
    });

    it("close() でチャンネルを閉じる", () => {
      const el = makeElement({ name: "room" });
      document.body.appendChild(el);
      el.close();
      expect(FakeBroadcastChannel.registry.get("room")!.size).toBe(0);
    });
  });

  describe("getter 委譲", () => {
    it("message / error を Core から委譲する", () => {
      const el = makeElement({ name: "room" });
      document.body.appendChild(el);
      expect(el.message).toBeNull();
      expect(el.error).toBeNull();

      el.post("x");
      el.close();
      el.post("y"); // InvalidStateError
      expect(el.error?.name).toBe("InvalidStateError");
    });

    it("errorInfo が Shell ゲッター経由で Core から読み取れる", () => {
      const el = makeElement({ name: "room" });
      document.body.appendChild(el);
      expect(el.errorInfo).toBeNull();
      el.close();
      el.post("y"); // InvalidStateError → broadcast-error / execute
      expect(el.errorInfo).toEqual({
        code: "broadcast-error", phase: "execute", recoverable: false,
        message: "Channel is not open. Call open(name) before post().",
      });
    });
  });

  describe("disconnectedCallback", () => {
    it("切断時にチャンネルを閉じる", () => {
      const el = makeElement({ name: "room" });
      document.body.appendChild(el);
      el.remove();
      expect(FakeBroadcastChannel.registry.get("room")!.size).toBe(0);
    });
  });

  describe("SSR", () => {
    it("hasConnectedCallbackPromise が true", () => {
      expect((WcsBroadcast as typeof WcsBroadcast).hasConnectedCallbackPromise).toBe(true);
    });

    it("connectedCallbackPromise は接続前は解決済み", async () => {
      const el = makeElement({ name: "room" });
      await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
    });

    it("接続後 connectedCallbackPromise が解決する（observe() 由来）", async () => {
      const el = makeElement({ name: "room" });
      document.body.appendChild(el);
      await expect(el.connectedCallbackPromise).resolves.toBeUndefined();
    });
  });
});
