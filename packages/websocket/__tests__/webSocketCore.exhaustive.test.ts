import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocketCore } from "../src/core/WebSocketCore";

/**
 * WebSocketCore の有界全列挙（docs/formal-methods-study.md §10、issue #952・#953）。
 *
 * 実物の Core を動かし、一手ごとに法則を確かめる。偽物は WebSocket とタイマーと時計だけ。操作には「どのイベントの
 * 中で、どのコマンドを呼ぶか」を 1 つまで足す: イベントは同期で届くので、受けた側はその場で次のコマンドを呼べる
 * （event token から command token への配線がそれ）。#952 の欠陥は、どれもこれを足したときにだけ出た。
 *
 * auto-reconnect（1 回まで）と stale-after を付けて接続する。閉じ終わっていないソケットは同時に 3 本まで。
 * 増やすには `CORE_SOCKETS=4 npx vitest run __tests__/webSocketCore.exhaustive.test.ts`。
 */

const SOCKETS = Number(process.env.CORE_SOCKETS ?? 3);
const RECONNECT = 10;
const STALE = 1000;

// --- 探索（fetch・websocket・wakelock の core.exhaustive.test.ts に同じものを置く）---

/** 一手: 操作 name。on があれば、その間の最初の on イベントの中で call を呼ぶ。 */
interface Step { readonly name: string; readonly on?: string; readonly call?: string }
interface Harness<E> {
  make(): E;
  steps(env: E): Step[];
  /** 一手進める。on のイベントが来なければ false（call の無い手と同じなので、探索は捨てる）。 */
  step(env: E, step: Step): Promise<boolean>;
  key(env: E): string;
  /** 破れた法則。待っているものを終わらせてから見てよい（env はこの後使わない）。 */
  broken(env: E): Promise<string[]>;
}
const show = ({ name, on, call }: Step): string => (on === undefined ? name : `${name}{${on}: ${call}}`);

/** 見ていない状態が尽きるか、depth 手になるまで、毎回最初から再生して幅優先で広げる。最初の反例が最短になる。 */
async function explore<E>(h: Harness<E>, depth: number): Promise<{ states: number; closed: boolean; broken: Map<string, string> }> {
  const seen = new Set<string>([h.key(h.make())]);
  const broken = new Map<string, string>();
  const replay = async (path: readonly Step[]): Promise<{ env: E; hit: boolean }> => {
    const env = h.make();
    let hit = true;
    for (const step of path) hit = await h.step(env, step);
    return { env, hit };
  };
  let frontier: Step[][] = [[]];
  for (let n = 0; n < depth && frontier.length > 0; n++) {
    const next: Step[][] = [];
    for (const path of frontier) {
      for (const step of h.steps((await replay(path)).env)) {
        const longer = [...path, step];
        const { env, hit } = await replay(longer);
        if (!hit) continue;
        const key = h.key(env);
        const laws = await h.broken(env);
        for (const law of laws) if (!broken.has(law)) broken.set(law, longer.map(show).join(" → "));
        if (laws.length === 0 && !seen.has(key)) {
          seen.add(key);
          next.push(longer);
        }
      }
    }
    frontier = next;
  }
  return { states: seen.size, closed: frontier.length === 0, broken };
}

/** 束縛した側が見る値: 発火の detail だけを追い、要素の値と比べる。 */
function follow(core: EventTarget, prefix: string, read: Record<string, [property: string, get: (detail: any) => unknown][]>): () => string[] {
  const told = new Map<string, unknown>();
  for (const [event, properties] of Object.entries(read)) {
    for (const [property] of properties) told.set(property, (core as any)[property]);
    core.addEventListener(prefix + event, (e) => {
      for (const [property, get] of properties) told.set(property, get((e as CustomEvent).detail));
    });
  }
  return () => [...told].filter(([property, value]) => !Object.is((core as any)[property], value)).map(([property]) => property);
}
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await null; };

// --- 偽のプラットフォーム ---
class Socket extends EventTarget {
  readyState = 0;
  constructor() { super(); env.sockets.push(this); }
  close(): void { if (this.readyState < 2) this.readyState = 2; }
  send(): void {}
  /** 握手の途中・切断の途中・使っている途中のソケットに起きること。 */
  opens(): void { this.readyState = 1; this.dispatchEvent(new Event("open")); }
  ends(code: number): void { this.readyState = 3; this.dispatchEvent(Object.assign(new Event("close"), { code })); }
  fails(): void { this.dispatchEvent(new Event("error")); this.ends(1006); }
}
interface Env {
  readonly core: WebSocketCore;
  readonly told: () => string[];
  sockets: Socket[];
  timers: { readonly run: () => void; readonly ms: number }[];
  now: number;
  /** 接続の望み（ゴースト）: 最後に起きたのが、つなぐことか、切ることか、失うことか。 */
  last: "none" | "connect" | "stop" | "lost";
  threw: string | null;
}
let env: Env;
const COMMANDS = ["connect", "close", "dispose", "send"];
const EVENTS = ["loading-changed", "connected-changed", "readystate-changed", "error-info-changed", "error"];
const live = (e: Env, state: number): Socket[] => e.sockets.filter((s) => s.readyState === state);
const rest = (e: Env): Socket[] => e.sockets.filter((s) => s.readyState !== 3);

function command(e: Env, name: string): boolean {
  if (name === "connect" && rest(e).length >= SOCKETS) return false;
  if (name !== "send") e.last = name === "connect" ? "connect" : "stop";
  try {
    if (name === "connect") e.core.connect("ws://x", { autoReconnect: true, reconnectInterval: RECONNECT, maxReconnects: 1, staleAfter: STALE });
    else if (name === "send") e.core.send("x");
    else if (name === "close") e.core.close();
    else e.core.dispose();
  } catch (error) {
    e.threw = `${name}: ${String(error)}`;
  }
  return true;
}
const fire = (e: Env, ms: number): void => {
  const timer = e.timers.find((each) => each.ms === ms)!;
  e.timers.splice(e.timers.indexOf(timer), 1);
  timer.run();
};
const own = (e: Env, s: Socket): boolean => (e.core as any)._ws === s;
/** 残っている n 本目のソケットに起きること。順序はネットワークが決めるので、どのソケットにも先に起きうる。 */
const platform: Record<string, (e: Env, s: Socket) => void> = {
  open: (_, s) => s.opens(),
  refuse: (e, s) => { if (own(e, s)) e.last = "lost"; s.fails(); },
  lost: (e, s) => { if (own(e, s)) e.last = "lost"; s.ends(1006); },
  closed: (_, s) => s.ends(1000),
  reconnect: (e) => fire(e, RECONNECT),
  silence: (e) => { e.now += STALE; e.last = "lost"; fire(e, STALE); },
};

const harness = (Core: typeof WebSocketCore, reentrant: boolean): Harness<Env> => ({
  make() {
    const core = new Core();
    env = { core, sockets: [], timers: [], now: 0, last: "none", threw: null, told: follow(core, "wcs-ws:", {
      "loading-changed": [["loading", (d) => d]],
      "connected-changed": [["connected", (d) => d]],
      "readystate-changed": [["readyState", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      "error": [["error", (d) => d]],
    }) };
    return env;
  },
  steps(e) {
    const names = COMMANDS.filter((name) => name !== "connect" || rest(e).length < SOCKETS);
    for (const [n, { readyState }] of rest(e).entries()) {
      names.push(...[["open", "refuse"], ["lost"], ["closed"]][readyState]!.map((name) => `${name}(${n + 1})`));
    }
    if (rest(e).length < SOCKETS && e.timers.some(({ ms }) => ms === RECONNECT)) names.push("reconnect");
    if (e.timers.some(({ ms }) => ms === STALE)) names.push("silence");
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
    if (on !== undefined) e.core.addEventListener(`wcs-ws:${on}`, reenter);
    const [, kind, n] = /^(\w+)(?:\((\d)\))?$/.exec(name)!;
    if (platform[kind!]) platform[kind!]!(e, rest(e)[Number(n) - 1]!);
    else command(e, name);
    if (on !== undefined) e.core.removeEventListener(`wcs-ws:${on}`, reenter);
    return hit;
  },
  key: (e) => {
    const c = e.core as any;
    return JSON.stringify([c._connected, c._loading, c._readyState, c._error === null, c._intentionalClose, c._reconnectCount, c._attempt !== null,
      c._gen === c._socketGen, rest(e).map((s) => [s.readyState, own(e, s)]), e.timers.map(({ ms }) => ms), e.last]);
  },
  async broken(e) {
    env = e;
    const laws: string[] = [];
    const see = (law: string, ok: boolean): void => { if (!ok) laws.push(law); };
    see("BindingsAgree", e.told().length === 0);
    see("PairAgrees", (e.core.error === null) === (e.core.errorInfo === null));
    see("ConnectedIsOpen", !e.core.connected || (e.core.readyState === 1 && !e.core.loading));
    // 静まるまで進める: 握手は通り、切断は終わり、再接続の待ちは明ける
    for (let n = 0; n < 20; n++) {
      if (live(e, 0).length > 0) live(e, 0)[0]!.opens();
      else if (live(e, 2).length > 0) live(e, 2)[0]!.ends(1000);
      else if (e.timers.some(({ ms }) => ms === RECONNECT)) fire(e, RECONNECT);
      else break;
    }
    const open = live(e, 1).length;
    see("NeverThrows", e.threw === null);
    see("OneConnection", open <= 1);
    see("QuietAgrees", e.core.connected === (open === 1) && e.core.readyState === (open === 1 ? 1 : 3) && !e.core.loading);
    if (e.last === "stop") see("StopStays", open === 0 && e.timers.length === 0);
    if (e.last === "connect") see("LastConnectOpens", open === 1);
    see("BindingsAgree", e.told().length === 0);
    return [...new Set(laws)];
  },
});

beforeEach(() => {
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("setTimeout", (run: () => void, ms: number) => { const timer = { run, ms }; env.timers.push(timer); return timer; });
  vi.stubGlobal("clearTimeout", (timer: Env["timers"][number]) => { env.timers = env.timers.filter((each) => each !== timer); });
  vi.spyOn(Date, "now").mockImplementation(() => env.now);
  vi.spyOn(console, "warn").mockImplementation(() => {}); // つながっていない間の send() が言う
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("WebSocketCore の有界全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await explore(harness(WebSocketCore, reentrant), Infinity);
      if (process.env.CORE_SOCKETS !== undefined) console.info(`WebSocketCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: つなぎ直された後も、古い接続の終わりを書き続ける（#952 の A）", async () => {
    class Broken extends (WebSocketCore as any) {
      _publishClosed(): boolean {
        const self = this as any;
        self._setConnected(false);
        self._setLoading(false);
        self._setReadyState(3);
        return true;
      }
    }
    const { broken } = await explore(harness(Broken as unknown as typeof WebSocketCore, true), 3);
    expect(broken.get("OneConnection")).toBe("connect → refuse(1){loading-changed: connect}");
  });

  it("壊した版: error を、つなぎ直された後でも知らせる", async () => {
    class Broken extends (WebSocketCore as any) {
      _setError(error: any, code?: string): void {
        const self = this as any;
        super._setError(error, code);
        if (error !== null && self._error !== error) self._target.dispatchEvent(new CustomEvent("wcs-ws:error", { detail: error, bubbles: true }));
      }
    }
    const { broken } = await explore(harness(Broken as unknown as typeof WebSocketCore, true), 2);
    expect(broken.get("BindingsAgree")).toBe("send{error-info-changed: connect}");
  });
});
