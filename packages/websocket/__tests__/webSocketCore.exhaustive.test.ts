import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { WebSocketCore } from "../src/core/WebSocketCore";

/**
 * WebSocketCore の有界全列挙（docs/formal-methods-study.md §3・§5-2、issue #952）。
 *
 * 偽物にするのはソケットと時計だけで、実物の Core を、見たことのない状態が尽きるまで幅優先で動かす。
 * コマンドは同期のイベントの中からも呼べるので、1 手につき「どのイベントの中で、何を呼ぶか」を 1 つまで
 * 組み合わせる。法則は文書から取る（docs/async-execution-model.md §3・§6、
 * docs/io-node-trace-conformance.md §6）。幅優先なので、法則ごとに最初に見つかる反例が最短である。
 *
 * 上限: 再接続は 1 回、`connect()` は残っているソケットが SOCKETS 本未満のときだけ、再入は 1 手に 1 回。
 * 手元で広げるには `WS_SOCKETS=5 npx vitest run __tests__/webSocketCore.exhaustive.test.ts`
 * （`EXPLORE_STATS=1` で状態の数を出す）。
 */

vi.setConfig({ testTimeout: 60_000 });

const SOCKETS = Number(process.env.WS_SOCKETS ?? 3);
const STALE_AFTER = 10;
/** `connectRefused` は、ブラウザが受け付けない URL への connect()（コンストラクタが投げる）。 */
const COMMANDS = ["connect", "connectRefused", "send", "close", "dispose", "suspend"] as const;
const EVENTS = ["loading-changed", "connected-changed", "readystate-changed", "error-info-changed", "error"] as const;

type Command = (typeof COMMANDS)[number];
interface Step {
  readonly name: string;
  readonly index?: number;
  /** このイベントの中で `call` を呼ぶ。 */
  readonly on?: string;
  readonly call?: Command;
}

/** 同期に、登録の順に届けるだけの軽い EventTarget（happy-dom のものは、数百万回の発火には重い）。 */
class Bus {
  private readonly _listeners = new Map<string, Set<(e: any) => void>>();
  addEventListener(type: string, listener: (e: any) => void): void {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (e: any) => void): void {
    this._listeners.get(type)?.delete(listener);
  }
  dispatchEvent(event: { readonly type: string }): boolean {
    const listeners = this._listeners.get(event.type);
    // 発火の途中で外されたリスナーは呼ばない（DOM と同じ）
    if (listeners !== undefined) for (const listener of [...listeners]) if (listeners.has(listener)) listener(event);
    return true;
  }
}

class FakeSocket extends Bus {
  readyState = 0;
  binaryType = "blob";
  constructor(url: string) {
    super();
    if (url === "refused") throw new SyntaxError("refused");
    world.sockets.push(this);
  }
  send(): void {}
  close(): void {
    if (this.readyState < 2) this.readyState = 2;
  }
  end(code: number, failed = false): void {
    this.readyState = 3;
    if (failed) this.dispatchEvent({ type: "error" });
    this.dispatchEvent({ type: "close", code } as { type: string });
  }
  open(): void {
    this.readyState = 1;
    this.dispatchEvent({ type: "open" });
  }
}

/** 1 本の列を再生する間の、偽の環境とゴースト（最後のコマンド・束縛が見ている値・破れた法則）。 */
class World {
  readonly sockets: FakeSocket[] = [];
  readonly broken = new Set<string>();
  timers: { readonly run: () => void }[] = [];
  now = 0;
  last: Command | null = null;
  idle = false;
  readonly target = new Bus();
  core!: any;
  bound!: Record<string, unknown>;

  start(Core: typeof WebSocketCore): this {
    const core: any = (this.core = new Core(this.target as unknown as EventTarget));
    this.bound = { connected: core.connected, loading: core.loading, readyState: core.readyState, error: core.error, errorInfo: core.errorInfo };
    for (const { name, event } of Core.wcBindable.properties) {
      if (name in this.bound) this.target.addEventListener(event, (e) => { this.bound[name] = e.detail; });
    }
    return this;
  }
  /** まだ何かを起こせるソケット。Core が手放して閉じている途中のものは、もう何も起こさない。 */
  live(): FakeSocket[] {
    return this.sockets.filter((s) => s.readyState < 2 || (s.readyState === 2 && s === this.core._ws));
  }
  opened(): number {
    return this.sockets.filter((s) => s.readyState === 1).length;
  }
  guard(what: string, run: () => void): void {
    try {
      run();
    } catch (e) {
      this.broken.add(`NeverThrows: ${what} が ${(e as Error).name} を投げた`);
    }
    if (this.opened() > 1) this.broken.add("OneResource: 開いたソケットが 2 本");
  }
  command(name: Command): void {
    if (name !== "send") this.last = name; // つなぐ・終えるの、最後の指示
    this.guard(`${name}()`, () => {
      if (name === "connect" || name === "connectRefused") {
        const url = name === "connect" ? "ws://x" : "refused";
        this.core.connect(url, { autoReconnect: true, maxReconnects: 1, staleAfter: STALE_AFTER });
      } else {
        this.core[name]("data");
      }
    });
  }
  fire(timer: { readonly run: () => void }): void {
    this.timers = this.timers.filter((t) => t !== timer);
    this.now += STALE_AFTER;
    this.guard("タイマー", timer.run);
  }
}

let world: World;

function steps(w: World): Step[] {
  const base: Step[] = [];
  w.live().forEach((s, index) => {
    if (s.readyState === 0) base.push({ name: "open", index }, { name: "fail", index });
    else base.push({ name: s.readyState === 1 ? "lost" : "closed", index });
  });
  w.timers.forEach((_, index) => base.push({ name: "timer", index }));
  for (const name of COMMANDS) if (name !== "connect" || w.live().length < SOCKETS) base.push({ name });
  return base.flatMap((step) => [step, ...EVENTS.flatMap((on) => COMMANDS.map((call) => ({ ...step, on, call })))]);
}

function play(w: World, { name, index = 0, on, call }: Step): void {
  world = w;
  w.idle = on !== undefined;
  const reenter = (): void => {
    if (!w.idle || (call === "connect" && w.live().length >= SOCKETS)) return;
    w.idle = false;
    w.command(call!);
  };
  if (on !== undefined) w.target.addEventListener(`wcs-ws:${on}`, reenter);
  const socket = w.live()[index];
  if (name === "open") w.guard("open", () => socket.open());
  else if (name === "fail") w.guard("close", () => socket.end(1006, true));
  else if (name === "lost") w.guard("close", () => socket.end(1006));
  else if (name === "closed") w.guard("close", () => socket.end(1000));
  else if (name === "timer") w.fire(w.timers[index]);
  else w.command(name as Command);
  if (on !== undefined) w.target.removeEventListener(`wcs-ws:${on}`, reenter);
}

const key = (w: World): string => {
  const c = w.core;
  return JSON.stringify([
    c._connected, c._loading, c._readyState, c._error === null, c._reconnectCount, c._intentionalClose, c._autoReconnect,
    c._socketGen === c._gen, w.live().map((s) => [s.readyState, s === c._ws]),
    w.timers.map((t) => (t.run === c._checkStale ? "stale" : t === c._reconnectTimer)), w.last,
  ]);
};

/** 法則を見る。静まってからの法則は、握手は成功し、閉じる手順は終わり、再接続の時計は切れるとして進める。 */
function settle(w: World): void {
  const c = w.core;
  for (let pending = true; pending; ) {
    const socket = w.live().find((s) => s.readyState !== 1);
    const reconnect = w.timers.find((t) => t === c._reconnectTimer);
    if (socket !== undefined) w.guard("settle", () => (socket.readyState === 0 ? socket.open() : socket.end(1000)));
    else if (reconnect !== undefined) w.fire(reconnect);
    else pending = false;
  }
  const open = w.opened();
  if (w.last !== "connect" && open > 0) w.broken.add(`StopReleases: ${w.last}() の後に接続が残る`);
  if (w.last === "connect" && open === 0 && c._reconnectCount < 1) w.broken.add("DesiredIsTried: connect() が最後なのに、つながらない");
  if (c.connected !== open > 0) w.broken.add(`QuietAgrees: connected は ${c.connected}、開いたソケットは ${open} 本`);
  if (c.readyState !== (open > 0 ? 1 : 3)) w.broken.add(`QuietAgrees: readyState が ${c.readyState}、開いたソケットは ${open} 本`);
  if (c.loading) w.broken.add("QuietAgrees: 静まっても loading が true");
}

const show = ({ name, index, on, call }: Step): string =>
  `${name}${index === undefined ? "" : `#${index}`}${on === undefined ? "" : `（${on} の中で ${call}）`}`;

/** 到達できる状態を出し尽くし、破れた法則ごとの最短の反例を返す。 */
function explore(Core: typeof WebSocketCore): string[] {
  const replay = (path: readonly Step[]): World => {
    const w = (world = new World()).start(Core);
    for (const step of path) play(w, step);
    return w;
  };
  const seen = new Set([key(replay([]))]);
  const shortest = new Map<string, string>();
  for (let frontier: Step[][] = [[]]; frontier.length > 0; ) {
    const next: Step[][] = [];
    for (const path of frontier) {
      for (const step of steps(replay(path))) {
        const w = replay([...path, step]);
        if (w.idle) continue; // 再入が起きなかった手は、再入なしの手と同じ
        for (const [name, value] of Object.entries(w.bound)) {
          if (w.core[name] !== value) w.broken.add(`EventsAgree: 束縛が見ている ${name} が、要素の値と違う`);
        }
        const state = key(w);
        const known = seen.has(state);
        if (!known) settle(w); // 静まった後は状態だけで決まるので、初めての状態でだけ見る
        for (const law of w.broken) if (!shortest.has(law)) shortest.set(law, `${law} — ${[...path, step].map(show).join(" → ")}`);
        if (known || w.broken.size > 0) continue; // 破れた先は掘らない
        seen.add(state);
        next.push([...path, step]);
      }
    }
    frontier = next;
  }
  if (process.env.EXPLORE_STATS) process.stderr.write(`${Core.name}: ${seen.size} states\n`);
  return [...shortest.values()];
}

beforeAll(() => {
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("CustomEvent", class {
    readonly detail: unknown;
    constructor(readonly type: string, init: { detail: unknown }) {
      this.detail = init.detail;
    }
  });
  vi.stubGlobal("setTimeout", (run: () => void) => {
    const timer = { run };
    world.timers.push(timer);
    return timer;
  });
  vi.stubGlobal("clearTimeout", (timer: { readonly run: () => void }) => {
    world.timers = world.timers.filter((t) => t !== timer);
  });
  vi.spyOn(Date, "now").mockImplementation(() => world.now);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("WebSocketCore — 有界全列挙", () => {
  it("イベントの中からコマンドを呼んでも、どの順序でも法則を破らない", () => {
    expect(explore(WebSocketCore)).toEqual([]);
  });
});

// 検出力: わざと壊した Core を、この検査が捕まえることを確かめる（docs/formal-methods-study.md §3-5）。
// 壊すのは試験の側のサブクラスだけで、src に切り替えは置かない。3 つとも issue #952 の直す前の形である。

function broken(methods: Record<string, (this: any, ...args: any[]) => unknown>): typeof WebSocketCore {
  class Broken extends WebSocketCore {}
  Object.assign(Broken.prototype, methods);
  return Broken;
}

describe("WebSocketCore — 有界全列挙の検出力（わざと壊した Core）", () => {
  const cases: [string, typeof WebSocketCore, string][] = [
    [
      "終わりを知らせる途中で、置き換えられたかを見ない",
      broken({
        _publishClosed() {
          this._setConnected(false);
          this._setLoading(false);
          this._setReadyState(3);
          return true;
        },
      }),
      "OneResource",
    ],
    ["接続を始める途中で、取り消されたかを見ない", broken({ _startCalledOff: () => false }), "StopReleases"],
    [
      "errorInfo を知らせた後に、error が置き換えられたかを見ない",
      broken({
        _setError(error: unknown) {
          if (this._error === error) return;
          this._error = error;
          this._commitErrorInfo(error);
          this._target.dispatchEvent(new CustomEvent("wcs-ws:error", { detail: error }));
        },
      }),
      "EventsAgree",
    ],
  ];
  for (const [name, Core, law] of cases) {
    it(`${name}: ${law} が破れる`, () => {
      expect(explore(Core).some((witness) => witness.startsWith(law))).toBe(true);
    });
  }
});
