import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { WakeLockCore } from "../src/core/WakeLockCore";

/**
 * WakeLockCore の有界全列挙（docs/formal-methods-study.md §3・§5-2、issue #952）。
 *
 * 偽物にするのは Screen Wake Lock と Page Visibility だけで、実物の Core を、見たことのない状態が
 * 尽きるまで幅優先で動かす。コマンドは同期のイベントの中からも呼べるので、1 手につき「どのイベントの中で、
 * 何を呼ぶか」を 1 つまで組み合わせる。法則は文書から取る（docs/async-execution-model.md §3.3・§6、
 * docs/io-node-trace-conformance.md §6）。幅優先なので、法則ごとに最初に見つかる反例が最短である。
 * `EXPLORE_STATS=1` で状態の数を出す。
 */

const COMMANDS = ["request", "release", "dispose"] as const;
const EVENTS = ["held-changed", "error-info-changed", "error"] as const;

type Command = (typeof COMMANDS)[number];
interface Step {
  readonly name: string;
  /** このイベントの中で `call` を呼ぶ。 */
  readonly on?: string;
  readonly call?: Command;
}

class FakeSentinel extends EventTarget {
  released = false;
  async release(): Promise<void> {
    if (this.released) return;
    this.released = true;
    this.dispatchEvent(new Event("release"));
  }
}

/** 1 本の列を再生する間の、偽の環境とゴースト（最後のコマンド・束縛が見ている値・破れた法則）。 */
class World {
  visible = true;
  readonly asked: { grant: () => void; deny: () => void; gen: number }[] = [];
  readonly sentinels: FakeSentinel[] = [];
  readonly onVisibility = new Set<() => void>();
  readonly broken = new Set<string>();
  last: Command | null = null;
  idle = false;
  core!: any;
  bound!: Record<string, unknown>;

  start(Core: typeof WakeLockCore): this {
    const core: any = (this.core = new Core());
    this.bound = { held: core.held, error: core.error, errorInfo: core.errorInfo };
    for (const { name, event } of Core.wcBindable.properties) {
      if (name in this.bound) core.addEventListener(event, (e: Event) => { this.bound[name] = (e as CustomEvent).detail; });
    }
    return this;
  }
  locks(): FakeSentinel[] {
    return this.sentinels.filter((s) => !s.released);
  }
  command(name: Command): void {
    this.last = name;
    try {
      Promise.resolve(this.core[name]()).catch(() => this.broken.add(`NeverThrows: ${name}() が reject した`));
    } catch {
      this.broken.add(`NeverThrows: ${name}() が投げた`);
    }
  }
  platform(name: string): void {
    if (name === "grant") this.asked.shift()!.grant();
    else if (name === "deny") this.asked.shift()!.deny();
    else if (name === "osRelease") this.locks().forEach((s) => void s.release());
    else {
      this.visible = name === "show";
      [...this.onVisibility].forEach((listener) => listener());
      if (!this.visible) this.locks().forEach((s) => void s.release());
    }
  }
  async drain(): Promise<void> {
    for (let i = 0; i < 12; i++) await null;
    if (this.asked.length > 1) this.broken.add("OneResource: 要求が 2 本");
    if (this.locks().length > 1) this.broken.add("OneResource: ロックを 2 つ持つ");
  }
}

let world: World;

function steps(w: World): Step[] {
  const names: string[] = [...COMMANDS, w.visible ? "hide" : "show"];
  if (w.asked.length > 0) names.push("deny", ...(w.visible ? ["grant"] : []));
  if (w.visible && w.locks().length > 0) names.push("osRelease");
  return names.flatMap((name) => [{ name }, ...EVENTS.flatMap((on) => COMMANDS.map((call) => ({ name, on, call })))]);
}

async function play(w: World, { name, on, call }: Step): Promise<void> {
  world = w;
  w.idle = on !== undefined;
  const reenter = (): void => {
    if (!w.idle) return;
    w.idle = false;
    w.command(call!);
  };
  if (on !== undefined) w.core.addEventListener(`wcs-wakelock:${on}`, reenter);
  if ((COMMANDS as readonly string[]).includes(name)) w.command(name as Command);
  else w.platform(name);
  await w.drain();
  if (on !== undefined) w.core.removeEventListener(`wcs-wakelock:${on}`, reenter);
}

const key = (w: World): string => {
  const c = w.core;
  return JSON.stringify([
    c._active, c._held, c._error === null, c._acquiring, c._sentinel?.released ?? null, w.onVisibility.size,
    w.locks().map((s) => s === c._sentinel), w.asked.map((a) => a.gen === c._gen), w.visible, w.last,
  ]);
};

/** 静まってからの法則。待っている要求は、画面が見えていれば通り、隠れていれば断られるとして進める。 */
async function settle(w: World): Promise<void> {
  world = w;
  const willHold = w.last === "request" && w.visible && w.asked.length > 0;
  while (w.asked.length > 0) {
    w.platform(w.visible ? "grant" : "deny");
    await w.drain();
  }
  const locks = w.locks().length;
  if (w.last !== "request" && locks > 0) w.broken.add(`StopReleases: ${w.last}() の後にロックが残る`);
  if (willHold && locks === 0) w.broken.add("DesiredIsTried: request() が最後で許可されたのに、ロックが無い");
  if (w.core.held !== locks > 0) w.broken.add(`QuietAgrees: held は ${w.core.held}、実際のロックは ${locks} つ`);
}

const show = ({ name, on, call }: Step): string => (on === undefined ? name : `${name}（${on} の中で ${call}）`);

/** 到達できる状態を出し尽くし、破れた法則ごとの最短の反例を返す。 */
async function explore(Core: typeof WakeLockCore): Promise<string[]> {
  const replay = async (path: readonly Step[]): Promise<World> => {
    const w = (world = new World()).start(Core);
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
  if (process.env.EXPLORE_STATS) process.stderr.write(`${Core.name}: ${seen.size} states\n`);
  return [...shortest.values()];
}

beforeAll(() => {
  vi.stubGlobal("document", {
    get visibilityState() {
      return world.visible ? "visible" : "hidden";
    },
    addEventListener: (_type: string, listener: () => void) => world.onVisibility.add(listener),
    removeEventListener: (_type: string, listener: () => void) => world.onVisibility.delete(listener),
  });
  vi.stubGlobal("navigator", {
    wakeLock: {
      request: () =>
        new Promise((resolve, reject) => {
          const w = world;
          w.asked.push({
            grant: () => {
              const sentinel = new FakeSentinel();
              w.sentinels.push(sentinel);
              resolve(sentinel);
            },
            deny: () => reject(new Error("denied")),
            gen: w.core._gen,
          });
        }),
    },
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("WakeLockCore — 有界全列挙", () => {
  it("イベントの中からコマンドを呼んでも、どの順序でも法則を破らない", async () => {
    expect(await explore(WakeLockCore)).toEqual([]);
  });
});

// 検出力: わざと壊した Core を、この検査が捕まえることを確かめる（docs/formal-methods-study.md §3-5）。
// 壊すのは試験の側のサブクラスだけで、src に切り替えは置かない。

function broken(make: (original: any) => Record<string, (this: any, ...args: any[]) => unknown>): typeof WakeLockCore {
  class Broken extends WakeLockCore {}
  Object.assign(Broken.prototype, make(WakeLockCore.prototype));
  return Broken;
}

describe("WakeLockCore — 有界全列挙の検出力（わざと壊した Core）", () => {
  const cases: [string, typeof WakeLockCore, string][] = [
    [
      "持っている sentinel ではなく held を見て、もう 1 つ取る（issue #952 の直す前の形）",
      broken((original) => ({
        _acquire() {
          if (!this._held) this._sentinel = null;
          return original._acquire.call(this);
        },
      })),
      "OneResource",
    ],
    ["release が sentinel を手放さない", broken(() => ({ release() { this._active = false; } })), "StopReleases"],
    ["held を下ろさない", broken((original) => ({ _setHeld(held: boolean) { if (held) original._setHeld.call(this, held); } })), "QuietAgrees"],
  ];
  for (const [name, Core, law] of cases) {
    it(`${name}: ${law} が破れる`, async () => {
      expect((await explore(Core)).some((witness) => witness.startsWith(law))).toBe(true);
    });
  }
});
