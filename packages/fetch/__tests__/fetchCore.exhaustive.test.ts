import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { FetchCore } from "../src/core/FetchCore";

/**
 * FetchCore の有界全列挙（docs/formal-methods-study.md §3・§5-2、issue #952）。
 *
 * lane は operationLane.exhaustive.test.ts が見ている。ここで見るのは、Core がその上で発火をどう束ねるか
 * である。偽物にするのは `fetch` と時計だけで、実物の Core を、見たことのない状態が尽きるまで幅優先で
 * 動かす。コマンドは同期のイベントの中からも呼べるので、1 手につき「どのイベントの中で、何を呼ぶか」を
 * 1 つまで組み合わせる。法則は文書から取る（docs/async-execution-model.md §3.1・§6、
 * docs/io-node-trace-conformance.md §6）。幅優先なので、法則ごとに最初に見つかる反例が最短である。
 *
 * 上限: 要求は REQUESTS 件まで、再入は 1 手に 1 回。手元で広げるには
 * `FETCH_REQUESTS=3 npx vitest run __tests__/fetchCore.exhaustive.test.ts`（`EXPLORE_STATS=1` で状態の数を出す）。
 */

vi.setConfig({ testTimeout: 60_000 });

const REQUESTS = Number(process.env.FETCH_REQUESTS ?? 2);
/** `refused` は、受け付けられない呼び出し `fetch("")`。lane を通らず、`error` と `errorInfo` だけを書く。 */
const COMMANDS = ["fetch", "refused", "abort", "dispose"] as const;
const EVENTS = ["loading-changed", "response", "error-info-changed", "error"] as const;

type Command = (typeof COMMANDS)[number];
interface Step {
  readonly name: string;
  readonly id?: number;
  /** このイベントの中で `call` を呼ぶ。 */
  readonly on?: string;
  readonly call?: Command;
}
interface Request {
  readonly id: number;
  readonly resolve: (response: unknown) => void;
  readonly reject: (error: Error) => void;
  pending: boolean;
}

/** 値・失敗がどの要求のものか。要求の番号は、値の id・statusText・message・timeout の ms の、最後の数字に持たせる。 */
const ownerOf = (x: any): string | null =>
  x === null ? null : String(x.id ?? x.statusText ?? x.message).match(/(\d)\D*$/)?.[1] ?? "refused";

/** 1 本の列を再生する間の、偽の環境とゴースト（今の要求とその結末・束縛が見ている値・破れた法則）。 */
class World {
  readonly requests: Request[] = [];
  readonly broken = new Set<string>();
  timers: { readonly id: number; readonly run: () => void }[] = [];
  sent = 0;
  current: number | null = null;
  outcome: "success" | "failure" | null = null;
  idle = false;
  core!: any;
  bound!: Record<string, unknown>;

  constructor(readonly aborts: boolean) {}
  start(Core: typeof FetchCore): this {
    const core: any = (this.core = new Core());
    this.bound = { value: core.value, status: core.status, loading: core.loading, error: core.error, errorInfo: core.errorInfo };
    for (const { name, event, getter } of Core.wcBindable.properties) {
      if (!(name in this.bound)) continue;
      core.addEventListener(event, (e: Event) => {
        const value = (this.bound[name] = getter === undefined ? (e as CustomEvent).detail : getter(e));
        const owner = name === "status" || name === "loading" ? null : ownerOf(value);
        // errorInfo を知らせた後の破棄は何も置き換えないので、対の error までは書く
        const completes = name === "error" && this.current === null && owner === ownerOf(this.bound.errorInfo);
        if (owner !== null && owner !== "refused" && owner !== String(this.current) && !completes) {
          this.broken.add(`StaleIsSilent: 置き換え・破棄された要求が ${name} を書いた`);
        }
      });
    }
    return this;
  }
  command(name: Command): void {
    let url = "";
    let timeout = 0;
    if (name === "fetch") {
      this.current = ++this.sent;
      this.outcome = null;
      url = `/${this.current}`;
      timeout = 100 + this.current;
    } else if (name === "dispose") {
      this.current = null;
    }
    try {
      const result = name === "fetch" || name === "refused" ? this.core.fetch(url, { timeout }) : this.core[name]();
      Promise.resolve(result).catch(() => this.broken.add(`NeverThrows: ${name} が reject した`));
    } catch {
      this.broken.add(`NeverThrows: ${name} が投げた`);
    }
  }
  /** 要求 `id` に応答する・ネットワークで失敗させる・タイムアウトさせる。 */
  platform(name: string, id: number): void {
    if (id === this.current && this.outcome === null) this.outcome = name === "ok" ? "success" : "failure";
    if (name === "timeout") {
      const timer = this.timers.find((t) => t.id === id)!;
      this.timers = this.timers.filter((t) => t !== timer);
      timer.run();
      return;
    }
    const request = this.requests.find((r) => r.id === id)!;
    request.pending = false;
    if (name === "lost") request.reject(new Error(`lost ${id}`));
    else {
      request.resolve({
        ok: name === "ok",
        status: name === "ok" ? 200 : 500,
        statusText: `status ${id}`,
        headers: { get: () => "application/json" },
        json: async () => ({ id }),
        text: async () => "",
      });
    }
  }
}

let world: World;
const drain = async (): Promise<void> => {
  for (let i = 0; i < 16; i++) await null;
};

function steps(w: World): Step[] {
  const base: Step[] = [];
  for (const { id, pending } of w.requests) if (pending) base.push({ name: "ok", id }, { name: "http", id }, { name: "lost", id });
  for (const { id } of w.timers) base.push({ name: "timeout", id });
  for (const name of COMMANDS) if (name !== "fetch" || w.sent < REQUESTS) base.push({ name });
  return base.flatMap((step) => [step, ...EVENTS.flatMap((on) => COMMANDS.map((call) => ({ ...step, on, call })))]);
}

async function play(w: World, { name, id, on, call }: Step): Promise<void> {
  world = w;
  w.idle = on !== undefined;
  const reenter = (): void => {
    if (!w.idle || (call === "fetch" && w.sent >= REQUESTS)) return;
    w.idle = false;
    w.command(call!);
  };
  if (on !== undefined) w.core.addEventListener(`wcs-fetch:${on}`, reenter);
  if (id === undefined) w.command(name as Command);
  else w.platform(name, id);
  await drain();
  if (on !== undefined) w.core.removeEventListener(`wcs-fetch:${on}`, reenter);
}

const key = (w: World): string => {
  const c = w.core;
  return JSON.stringify([
    ownerOf(c._value), c._status, c._loading, ownerOf(c._error), ownerOf(c._errorInfo), c._lane.inFlightCount,
    w.sent, w.current, w.outcome, w.requests.map((r) => r.pending), w.timers.map((t) => t.id),
  ]);
};

/** 静まってからの法則。待っている要求は、出した順に成功するとして進める。 */
async function settle(w: World): Promise<void> {
  world = w;
  for (let request; (request = w.requests.find((r) => r.pending)) !== undefined; ) {
    w.platform("ok", request.id);
    await drain();
  }
  const { value, error, errorInfo, loading } = w.core;
  if (w.core._lane.inFlightCount > 0) w.broken.add("OneResource: lane に要求が残る");
  if (ownerOf(error) !== ownerOf(errorInfo)) {
    w.broken.add(`PairAgrees: error は ${ownerOf(error)}、errorInfo は ${ownerOf(errorInfo)} の失敗を指す`);
  }
  // FetchCore.dispose() は loading を下ろさない（<wcs-fetch> は dispose() ではなく abort() で終える）
  if (w.current === null) return;
  if (loading) w.broken.add("QuietAgrees: 静まっても loading が true");
  if (w.outcome === "success" && error === null && ownerOf(value) !== String(w.current)) {
    w.broken.add("LatestWins: 最後の要求が成功したのに、値がその要求のものでない");
  }
}

const show = ({ name, id, on, call }: Step): string =>
  `${name}${id === undefined ? "" : `#${id}`}${on === undefined ? "" : `（${on} の中で ${call}）`}`;

/** 到達できる状態を出し尽くし、破れた法則ごとの最短の反例を返す。`aborts` は、中断がすぐ効く環境か。 */
async function explore(Core: typeof FetchCore, aborts: boolean): Promise<string[]> {
  const replay = async (path: readonly Step[]): Promise<World> => {
    const w = (world = new World(aborts)).start(Core);
    for (const step of path) await play(w, step);
    return w;
  };
  const seen = new Set([key(await replay([]))]);
  const shortest = new Map<string, string>();
  for (let frontier: Step[][] = [[]]; frontier.length > 0; ) {
    const next: Step[][] = [];
    for (const path of frontier) {
      for (const step of steps(await replay(path))) {
        const w = await replay([...path, step]);
        if (w.idle) continue; // 再入が起きなかった手は、再入なしの手と同じ
        for (const [name, value] of Object.entries(w.bound)) {
          if (w.core[name] !== value) w.broken.add(`EventsAgree: 束縛が見ている ${name} が、要素の値と違う`);
        }
        const running = w.outcome === null && w.requests.some((r) => r.id === w.current && r.pending);
        if (running && !w.core.loading) w.broken.add("RunningIsLoading: 今の要求が進行中なのに、loading が false");
        const state = key(w);
        const known = seen.has(state);
        if (!known) await settle(w); // 静まった後は状態だけで決まるので、初めての状態でだけ見る
        for (const law of w.broken) if (!shortest.has(law)) shortest.set(law, `${law} — ${[...path, step].map(show).join(" → ")}`);
        if (known || w.broken.size > 0) continue; // 破れた先は掘らない
        seen.add(state);
        next.push([...path, step]);
      }
    }
    frontier = next;
  }
  if (process.env.EXPLORE_STATS) process.stderr.write(`${Core.name} aborts=${aborts}: ${seen.size} states\n`);
  return [...shortest.values()];
}

beforeAll(() => {
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const w = world;
    return new Promise((resolve, reject) => {
      const request: Request = { id: Number(url.slice(1)), resolve, reject, pending: true };
      w.requests.push(request);
      const abort = (): void => {
        if (!w.aborts || !request.pending) return;
        request.pending = false;
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      };
      if (init.signal?.aborted) abort();
      else init.signal?.addEventListener("abort", abort);
    });
  });
  vi.stubGlobal("setTimeout", (run: () => void, ms: number) => {
    const timer = { id: ms - 100, run };
    world.timers.push(timer);
    return timer;
  });
  vi.stubGlobal("clearTimeout", (timer: { readonly run: () => void }) => {
    world.timers = world.timers.filter((t) => t !== timer);
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("FetchCore — 有界全列挙", () => {
  for (const aborts of [true, false]) {
    it(`中断が${aborts ? "すぐ効く" : "効かない"}環境: イベントの中からコマンドを呼んでも、どの順序でも法則を破らない`, async () => {
      expect(await explore(FetchCore, aborts)).toEqual([]);
    });
  }
});

// 検出力: わざと壊した Core を、この検査が捕まえることを確かめる（docs/formal-methods-study.md §3-5）。
// 壊すのは試験の側のサブクラスだけで、src に切り替えは置かない。

function broken(methods: Record<string, (this: any, ...args: any[]) => unknown>): typeof FetchCore {
  class Broken extends FetchCore {}
  Object.assign(Broken.prototype, methods);
  return Broken;
}

describe("FetchCore — 有界全列挙の検出力（わざと壊した Core）", () => {
  const cases: [string, typeof FetchCore, string][] = [
    [
      "errorInfo を知らせた後に確かめず、error を書く（issue #952 の直す前の形）",
      broken({
        _commitErrorPair(info: unknown, error: unknown) {
          this._commitErrorInfo(info);
          this._setError(error);
        },
      }),
      "StaleIsSilent",
    ],
    [
      "errorInfo のイベントの中で破棄されると、error を書かない",
      broken({
        dispose() {
          this.disposed = true;
          FetchCore.prototype.dispose.call(this);
        },
        _commitErrorPair(info: unknown, error: unknown) {
          this.disposed = false;
          this._commitErrorInfo(info);
          if (this._errorInfo === info && !this.disposed) this._setError(error);
        },
      }),
      "PairAgrees",
    ],
    ["書く前に、まだ今の要求かを確かめない", broken({ _commitStep: (_ticket: unknown, step: () => void) => step() }), "RunningIsLoading"],
  ];
  for (const [name, Core, law] of cases) {
    it(`${name}: ${law} が破れる`, async () => {
      expect((await explore(Core, true)).some((witness) => witness.startsWith(law))).toBe(true);
    });
  }
});
