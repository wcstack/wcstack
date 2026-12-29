import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Permissions } from "../../../test-support/io-patterns/permissions";
import { ClipboardCore } from "../src/core/ClipboardCore";

/**
 * ClipboardCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * レーンは 3 つ: 読み書き（重なってよい。届いた順に上書きする）、copy / cut / paste の監視、2 つの許可の監視。
 * 再入なしは 3 つを合わせ、再入ありは「読み書きと監視」と「許可と読み書き 1 件」に分ける。
 */

interface World {
  readonly core: ClipboardCore;
  readonly permissions: Permissions;
  readonly document: FakeDocument;
  /** まだ答えていない読み書き。disposed は、頼んだ後に破棄されたもの。 */
  readonly asked: { readonly read: boolean; disposed: boolean; resolve(text?: string): void; reject(error: Error): void }[];
  texts: number;
  /** ゴースト: 最後に読めたものと、最後の結果（undefined は、破棄の後で決まっていない）、監視・許可の監視を望んでいるか、破棄されたままか。 */
  text: string | null | undefined;
  code: string | null | undefined;
  copied: string | null;
  monitoring: boolean;
  observing: boolean;
  disposed: boolean;
  unwanted: boolean;
}
class FakeDocument extends EventTarget {
  readonly listening = new Set<string>();
  selected = "";
  getSelection() { return { toString: () => this.selected }; }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) { this.listening.add(args[0]); super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) { this.listening.delete(args[0]); super.removeEventListener(...args); }
}
let world: World;
type Lanes = "all" | "operations" | "permission";
let lanes: Lanes;
beforeEach(() => {
  const ask = (read: boolean) => new Promise<any>((resolve, reject) => {
    if (world.disposed) world.unwanted = true;
    world.asked.push({ read, disposed: false, resolve, reject });
  });
  vi.stubGlobal("navigator", {
    get permissions() { return lanes === "operations" ? undefined : world.permissions; },
    clipboard: { readText: () => ask(true), writeText: () => ask(false) },
  });
  vi.stubGlobal("document", {
    getSelection: () => world.document.getSelection(),
    addEventListener: (...args: Parameters<EventTarget["addEventListener"]>) => world.document.addEventListener(...args),
    removeEventListener: (...args: Parameters<EventTarget["removeEventListener"]>) => world.document.removeEventListener(...args),
  });
});
afterEach(() => vi.unstubAllGlobals());

const CALLS = Number(process.env.CORE_CALLS ?? 2);
const config = (Core: typeof ClipboardCore): OneResource<World> => {
  const answer = (w: World, i: number, ok: boolean): void => {
    const [{ read, disposed, resolve, reject }] = w.asked.splice(i, 1) as [World["asked"][number]];
    const text = `t${++w.texts}`;
    if (!disposed) {
      w.code = ok ? null : "not-allowed";
      if (ok && read) w.text = text;
    }
    if (ok) resolve(read ? text : undefined); else reject(new DOMException("denied", "NotAllowedError"));
  };
  const operate = (run: (core: ClipboardCore) => Promise<void>) => (w: World): void => { w.code = null; w.disposed = false; void run(w.core); };
  return {
    prefix: "wcs-clipboard:",
    outputs: {
      "read": [["text", (d) => d.text]],
      "loading-changed": [["loading", (d) => d]],
      "monitoring-changed": [["monitoring", (d) => d]],
      "copied": [["copied", (d) => d]],
      "read-permission-changed": [["readPermission", (d) => d]],
      "write-permission-changed": [["writePermission", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      "error": [["error", (d) => d]],
    },
    make() {
      world = { permissions: new Permissions(), document: new FakeDocument(), asked: [], texts: 0, text: null, code: null, copied: null, monitoring: false, observing: true, disposed: false, unwanted: false } as unknown as World;
      return Object.assign(world, { core: new Core() });
    },
    commands: {
      observe: (w) => { w.observing = true; void w.core.observe(); },
      readText: operate((core) => core.readText()),
      writeText: operate((core) => core.writeText("x")),
      startMonitor: (w) => { w.monitoring = true; w.core.startMonitor(); },
      stopMonitor: (w) => { w.monitoring = false; w.core.stopMonitor(); },
      dispose: (w) => {
        w.monitoring = w.observing = false;
        w.disposed = true;
        w.text = w.code = undefined;
        for (const ask of w.asked) ask.disposed = true;
        w.core.dispose();
      },
    },
    refuses: (w, command) => (command.endsWith("Text") && w.asked.length >= (lanes === "permission" ? 1 : CALLS))
      || (command === "observe" && w.permissions.asked.length >= 2)
      || (lanes === "permission" && (command.endsWith("Monitor") || command === "readText")),
    happens: (w) => ({
      ...Object.fromEntries(w.asked.flatMap((_, i) => [[`done(${i + 1})`, () => answer(w, i, true)], [`fail(${i + 1})`, () => answer(w, i, false)]])),
      ...(lanes !== "permission" && { copy: () => { w.document.selected = `c${++w.texts}`; if (w.monitoring) w.copied = w.document.selected; w.document.dispatchEvent(new Event("copy")); } }),
      ...(w.permissions.asked.length > 0 && { answer: () => w.permissions.answer() }),
      ...(lanes !== "operations" && { flip: () => w.permissions.flip() }),
    }),
    key: (w) => [w.core.loading, w.core.monitoring, w.core.errorInfo?.code, w.core.readPermission, w.core.writePermission, (w.core as any)._permissionSubscribed,
      w.asked.map(({ read, disposed }) => [read, disposed]), w.document.listening.size, w.permissions.asked.length, w.permissions.listeners, w.permissions.state,
      w.text === undefined ? "?" : w.text === null, w.code === undefined ? "?" : w.code, w.monitoring, w.observing, w.disposed],
    now: (w) => ({
      LoadingWhileRunning: w.core.loading === w.asked.some(({ disposed }) => !disposed),
      MonitorsWhileAsked: w.core.monitoring === w.monitoring && w.document.listening.size === (w.monitoring ? 3 : 0),
      LastArrivalWins: (w.text === undefined || w.core.text === w.text) && (w.code === undefined || (w.core.errorInfo?.code ?? null) === w.code),
      SaysTheCopy: w.core.copied === w.copied,
      AsksOnlyWanted: !w.unwanted,
      ListensOnce: w.permissions.listeners <= (w.observing ? 2 : 0),
    }),
    async quiet(w) {
      while (w.permissions.asked.length > 0) {
        w.permissions.answer();
        for (let i = 0; i < 12; i++) await null;
      }
    },
    then: (w) => ({
      PermissionIsFact: !w.observing || lanes === "operations"
        || (w.core.readPermission === w.permissions.state && w.core.writePermission === w.permissions.state && w.permissions.listeners === 2),
    }),
  };
};
const run = (Core: typeof ClipboardCore, of: Lanes, reentrant: boolean, depth?: number) => {
  lanes = of;
  return exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });
};

describe("ClipboardCore の全列挙", () => {
  for (const [of, reentrant, name] of [
    ["all", false, "3 つのレーン・再入なし"], ["operations", true, "読み書きと監視・再入あり"], ["permission", true, "許可の監視と読み書き 1 件・再入あり"],
  ] as const) {
    it(`${name}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(ClipboardCore, of, reentrant);
      if (process.env.CORE_STATES) console.info(`ClipboardCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 監視を、知らせた後に始める", async () => {
    class Broken extends (ClipboardCore as any) {
      startMonitor(): void {
        const self = this as any;
        if (self._monitoring) return;
        self._setMonitoring(true);
        self._monitoring = false;
        super.startMonitor();
      }
    }
    const { broken } = await run(Broken as unknown as typeof ClipboardCore, "operations", true, 2);
    expect(broken.get("MonitorsWhileAsked")).toBe("startMonitor{monitoring-changed: stopMonitor}");
  }, 60_000);

  it("壊した版: 失敗を、loading のイベントの中の再試行を見ずに書く", async () => {
    class Broken extends (ClipboardCore as any) {
      _setLoading(loading: boolean): void {
        const self = this as any, seq = self._errorSeq;
        super._setLoading(loading);
        if (!loading) self._errorSeq = seq;
      }
    }
    const { broken } = await run(Broken as unknown as typeof ClipboardCore, "operations", true, 2);
    expect(broken.get("LastArrivalWins")).toBe("readText → fail(1){loading-changed: readText}");
  }, 60_000);
});
