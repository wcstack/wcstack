import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { explore, follow, settle, type Harness } from "../../../test-support/io-patterns/explore";
import { WakeLockCore } from "../src/core/WakeLockCore";

/**
 * WakeLockCore の有界全列挙（docs/formal-methods-study.md §10、issue #952・#953）。
 *
 * 実物の Core を、到達できる状態が尽きるまで動かし、一手ごとに法則を確かめる。偽物は Screen Wake Lock と
 * Page Visibility だけ。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す: イベントは同期で
 * 届くので、受けた側はその場で次のコマンドを呼べる（event token から command token への配線がそれ）。
 */

// --- 偽のプラットフォーム ---
class Sentinel extends EventTarget {
  released = false;
  async release(): Promise<void> {
    if (this.released) return;
    this.released = true;
    this.dispatchEvent(new Event("release"));
  }
}
interface Env {
  readonly core: WakeLockCore;
  readonly told: () => string[];
  visible: boolean;
  asked: { resolve(sentinel: Sentinel): void; reject(error: Error): void; readonly gen: number }[];
  sentinels: Sentinel[];
  readonly onVisibility: Set<() => void>;
  /** ロックの望み（ゴースト）: 最後に起きたのが、要求か、手放すことか、断られたことか。 */
  last: "none" | "request" | "stop" | "denied";
  threw: string | null;
}
let env: Env;
const COMMANDS = ["request", "release", "dispose"];
const EVENTS = ["held-changed", "error-info-changed", "error"];
const held = (e: Env): Sentinel[] => e.sentinels.filter((s) => !s.released);

function command(e: Env, name: string): boolean {
  e.last = name === "request" ? "request" : "stop";
  try {
    const done = (e.core as any)[name]() as Promise<void> | undefined;
    done?.catch((error) => { e.threw = `${name}: ${String(error)}`; });
  } catch (error) {
    e.threw = `${name}: ${String(error)}`;
  }
  return true;
}
const visibility = (e: Env, visible: boolean): void => { e.visible = visible; for (const run of [...e.onVisibility]) run(); };
const platform: Record<string, (e: Env) => void> = {
  grant: (e) => { const s = new Sentinel(); e.sentinels.push(s); e.asked.shift()!.resolve(s); },
  deny: (e) => { const { gen, reject } = e.asked.shift()!; if (gen === (e.core as any)._gen) e.last = "denied"; reject(new Error("denied")); },
  hide: (e) => { visibility(e, false); for (const s of held(e)) void s.release(); },
  show: (e) => { if (e.last === "denied" && e.core.active) e.last = "request"; visibility(e, true); },
  osRelease: (e) => { for (const s of held(e)) void s.release(); },
};

const harness = (Core: typeof WakeLockCore, reentrant: boolean): Harness<Env> => ({
  make() {
    const core = new Core();
    env = { core, visible: true, asked: [], sentinels: [], onVisibility: new Set(), last: "none", threw: null, told: follow(core, "wcs-wakelock:", {
      "held-changed": [["held", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      "error": [["error", (d) => d]],
    }) };
    return env;
  },
  steps(e) {
    const names = [...COMMANDS, e.visible ? "hide" : "show"];
    if (e.asked.length > 0) names.push("deny", ...(e.visible ? ["grant"] : []));
    if (e.visible && held(e).length > 0) names.push("osRelease");
    return names.flatMap((name) => [{ name }, ...(reentrant ? EVENTS.flatMap((on) => COMMANDS.map((call) => ({ name, on, call }))) : [])]);
  },
  async step(e, { name, on, call }) {
    env = e;
    let hit = on === undefined;
    let tried = false;
    const reenter = (): void => {
      if (tried) return; // 呼んだコマンド自身のイベントでは、もう呼ばない
      tried = true;
      hit = command(e, call!);
    };
    if (on !== undefined) e.core.addEventListener(`wcs-wakelock:${on}`, reenter);
    if (platform[name]) platform[name]!(e);
    else command(e, name);
    await settle();
    if (on !== undefined) e.core.removeEventListener(`wcs-wakelock:${on}`, reenter);
    return hit;
  },
  key: (e) => {
    const c = e.core as any;
    return JSON.stringify([c._active, c._held, c._error === null, c._acquiring, c._sentinel?.released ?? null, e.onVisibility.size,
      held(e).length, e.asked.map(({ gen }) => gen === c._gen), e.visible, e.last]);
  },
  async broken(e) {
    env = e;
    const laws: string[] = [];
    const see = (law: string, ok: boolean): void => { if (!ok) laws.push(law); };
    see("BindingsAgree", e.told().length === 0);
    see("PairAgrees", (e.core.error === null) === (e.core.errorInfo === null));
    see("OneRequest", e.asked.length <= 1);
    // 静まるまで進める: 見えていれば許し、隠れていれば断る
    for (let n = 0; n < 10 && e.asked.length > 0; n++) {
      platform[e.visible ? "grant" : "deny"]!(e);
      await settle();
    }
    see("NeverThrows", e.threw === null);
    see("OneLock", held(e).length <= 1);
    see("QuietAgrees", e.core.held === held(e).length > 0);
    if (e.last === "stop") see("StopReleases", held(e).length === 0);
    if (e.last === "request" && e.visible) see("LastRequestHolds", held(e).length === 1);
    see("BindingsAgree", e.told().length === 0);
    return [...new Set(laws)];
  },
});

beforeEach(() => {
  vi.stubGlobal("document", {
    get visibilityState() { return env.visible ? "visible" : "hidden"; },
    addEventListener: (_: string, run: () => void) => env.onVisibility.add(run),
    removeEventListener: (_: string, run: () => void) => env.onVisibility.delete(run),
  });
  vi.stubGlobal("navigator", { wakeLock: {
    request: () => new Promise((resolve, reject) => { env.asked.push({ resolve, reject, gen: (env.core as any)._gen }); }),
  } });
});
afterEach(() => vi.unstubAllGlobals());

describe("WakeLockCore の有界全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await explore(harness(WakeLockCore, reentrant), Infinity);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    });
  }

  it("壊した版: release が、待っている要求を無効にしない", async () => {
    class Broken extends (WakeLockCore as any) {
      release(): void {
        const self = this as any;
        super.release();
        self._gen--;
      }
    }
    const { broken } = await explore(harness(Broken as unknown as typeof WakeLockCore, false), 3);
    expect(broken.get("StopReleases")).toBe("request → release");
  });

  it("壊した版: ロックを持ったかを held だけで見る（#953 の試作が見つけた形）", async () => {
    class Broken extends (WakeLockCore as any) {
      async _acquire(): Promise<void> {
        const self = this as any;
        if (self._held) return;
        const sentinel = self._sentinel;
        self._sentinel = null; // 直す前の門は sentinel を見なかった
        const run = super._acquire();
        self._sentinel ??= sentinel;
        await run;
      }
    }
    const { broken } = await explore(harness(Broken as unknown as typeof WakeLockCore, true), 4);
    expect(broken.has("OneLock")).toBe(true);
  });
});
