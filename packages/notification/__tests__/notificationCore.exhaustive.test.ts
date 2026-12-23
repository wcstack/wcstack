import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Permissions } from "../../../test-support/io-patterns/permissions";
import { NotificationCore } from "../src/core/NotificationCore";

/**
 * NotificationCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 表示の経路は 2 つ: new Notification() と、Service Worker の showNotification()（表示し終わるまで一覧に出ない）。
 * 通知の tag は 1 つ。同じ tag の新しい通知は、表示中のものを置き換え、置き換えられた方には close が来る。
 * 許可の監視と合わせると状態が多すぎるので、分ける: 表示（Permissions API の無い、許可済みのページ）と、
 * 許可の監視（通知は 1 件ずつ）。
 */

class Shown {
  static permission = "granted";
  static requestPermission = (): Promise<string> => new Promise((resolve) => { world.requests.push(resolve); });
  state: "waiting" | "displayed" | "replaced" | "closing" | "over" = "waiting";
  onshow: (() => void) | null = null;
  onclick: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  /** 頼んだとき（Service Worker に届くのは後）の世代。 */
  readonly gen = world.asked.shift();
  /** Service Worker の頼みの答え。 */
  settle: { resolve(): void; reject(error: Error): void } | null = null;
  constructor(readonly title: string) { world.notifications.push(this); }
  close(): void {
    // ブラウザは、同じ tag の通知を同じものとして扱う: 先に頼んだものも、もう出ない
    for (const n of world.notifications) if (n.state === "waiting" || n.state === "displayed") n.state = n.settle ? "over" : n === this ? "closing" : "replaced";
  }
}
interface World {
  readonly core: NotificationCore;
  readonly permissions: Permissions;
  readonly notifications: Shown[];
  readonly requests: ((answer: string) => void)[];
  readonly channels: Set<object>;
  disposals: number;
  readonly asked: number[];
  /** ゴースト: 通知を出したままでよいか、最後に届いた結果（undefined は、破棄の後で決まっていない）、見ているか。 */
  open: boolean;
  code: string | null | undefined;
  observing: boolean;
}
let world: World;
type Lane = "constructor" | "sw" | "permission";
let lane: Lane;
beforeEach(() => {
  vi.stubGlobal("Notification", Shown);
  vi.stubGlobal("BroadcastChannel", class extends EventTarget {
    constructor() { super(); world.channels.add(this); }
    close() { world.channels.delete(this); }
  });
  const registration = {
    showNotification: (title: string) => new Promise<void>((resolve, reject) => { new Shown(title).settle = { resolve, reject }; }),
    getNotifications: async () => world.notifications.filter(({ state }) => state === "displayed"),
  };
  vi.stubGlobal("navigator", {
    get permissions() { return lane === "permission" ? world.permissions : undefined; },
    serviceWorker: Object.assign(new EventTarget(), { ready: Promise.resolve(registration) }),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const config = (Core: typeof NotificationCore): OneResource<World> => {
  const at = (w: World, state: Shown["state"]): Shown | undefined => w.notifications.find((n) => n.state === state);
  const display = (n: Shown): void => {
    for (const old of world.notifications) if (old.state === "displayed") old.state = old.settle ? "over" : "replaced";
    n.state = "displayed";
    if (n.settle) n.settle.resolve(); else n.onshow?.();
  };
  const alive = (w: World): Shown[] => w.notifications.filter(({ state }) => state !== "over");
  return {
    prefix: "wcs-notify:",
    outputs: {
      "permission-change": [["permission", (d) => d], ["granted", (d) => d === "granted"]],
      "show": [["shown", (d) => d]],
      "click": [["clicked", (d) => d]],
      "close": [["closed", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      "error": [["error", (d) => d]],
    },
    make: () => {
      world = { permissions: new Permissions(), notifications: [], requests: [], channels: new Set(), disposals: 0, asked: [], open: false, code: null, observing: false } as unknown as World;
      return Object.assign(world, { core: new Core() });
    },
    commands: {
      observe: (w) => { w.observing = true; void w.core.observe(lane === "sw" ? "sw" : "constructor"); },
      notify: (w) => {
        const granted = w.core.granted;
        w.code = granted ? null : "not-allowed";
        if (granted) { w.open = true; w.asked.push(w.disposals); }
        w.core.notify("hi", { tag: "a" });
      },
      close: (w) => { w.open = false; w.core.close("a"); },
      closeAll: (w) => { w.open = false; w.core.closeAll(); },
      request: (w) => void w.core.request(),
      dispose: (w) => { w.observing = false; w.open = true; w.code = undefined; w.disposals++; w.core.dispose(); },
    },
    refuses: (w, command) => (command === "notify" && (!w.observing || alive(w).length >= (lane === "permission" ? 1 : 2)))
      || (command === "observe" && w.permissions.asked.length >= 2) || (command === "request" && (lane !== "permission" || w.requests.length >= 1))
      || (command.startsWith("close") && lane === "permission"),
    happens: (w) => {
      const waiting = at(w, "waiting"), displayed = at(w, "displayed"), gone = at(w, "replaced") ?? at(w, "closing");
      const failed = (n: Shown): void => {
        n.state = "over";
        if (n.gen === w.disposals) w.code = "show-failed";
        if (n.settle) n.settle.reject(new Error("no")); else n.onerror?.();
      };
      return {
        ...(waiting && { display: () => display(waiting), fail: () => failed(waiting) }),
        ...(displayed && !displayed.settle && { dismiss: () => { displayed.state = "over"; displayed.onclose?.(); } }),
        ...(gone && { closed: () => { gone.state = "over"; gone.onclose?.(); } }),
        ...(w.permissions.asked.length > 0 && { answer: () => w.permissions.answer() }),
        ...(w.requests.length > 0 && { reply: () => w.requests.shift()!(w.permissions.state) }),
        ...(lane === "permission" && { flip: () => w.permissions.flip() }),
      };
    },
    key: (w) => {
      const c = w.core as any;
      return [w.core.permission, w.core.errorInfo?.code, c._permissionSubscribed, c._constructed.size, c._swTags.size, alive(w).map(({ state, gen }) => [state, gen === w.disposals]),
        w.requests.length, w.permissions.asked.length, w.permissions.listeners, w.permissions.state, w.channels.size, w.open, w.code === undefined ? "?" : w.code, w.observing];
    },
    now: (w) => ({
      LastArrivalWins: w.code === undefined || (w.core.errorInfo?.code ?? null) === w.code,
      ListensOnce: w.permissions.listeners <= (w.observing ? 1 : 0) && w.channels.size === (w.observing ? 1 : 0),
    }),
    async quiet(w) {
      for (;;) {
        const waiting = at(w, "waiting");
        if (waiting) display(waiting); else if (w.permissions.asked.length > 0) w.permissions.answer(); else break;
        for (let i = 0; i < 20; i++) await null;
      }
    },
    then: (w) => ({
      CloseCloses: w.open || !at(w, "displayed"),
      PermissionIsFact: !w.observing || (w.core.permission === w.permissions.state && w.permissions.listeners === (lane === "permission" ? 1 : 0)),
    }),
  };
};
const run = (Core: typeof NotificationCore, of: Lane, reentrant: boolean, depth?: number) => {
  lane = of;
  return exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });
};

describe("NotificationCore の全列挙", () => {
  for (const [of, name] of [["constructor", "表示（new Notification）"], ["sw", "表示（Service Worker）"], ["permission", "許可の監視"]] as const) for (const reentrant of [false, true]) {
    it(`${name}・再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(NotificationCore, of, reentrant);
      if (process.env.CORE_STATES) console.info(`NotificationCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: Service Worker の通知を、表示し終わるのを待たずに閉じる", async () => {
    class Broken extends (NotificationCore as any) {
      _callSw(_tag: string, call: () => Promise<void>): void { void call(); }
    }
    const { broken } = await run(Broken as unknown as typeof NotificationCore, "sw", false, 4);
    expect(broken.get("CloseCloses")).toBe("observe → notify → close");
  }, 60_000);

  it("壊した版: 前の失敗を消してから、通知を出す", async () => {
    class Broken extends (NotificationCore as any) {
      _show(...args: unknown[]): void {
        (this as any)._setError(null);
        super._show(...args);
      }
    }
    const { broken } = await run(Broken as unknown as typeof NotificationCore, "constructor", true, 4);
    expect(broken.get("CloseCloses")).toBe("observe{permission-change: notify} → fail → notify{error-info-changed: close}");
  }, 60_000);
});
