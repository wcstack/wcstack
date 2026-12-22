import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FetchCore } from "../src/core/FetchCore";

/**
 * FetchCore の有界全列挙（docs/formal-methods-study.md §10、issue #952・#953）。
 *
 * 実物の Core を、到達できる状態が尽きるまで動かし、一手ごとに法則を確かめる。偽物は fetch とタイマーだけ。
 * 操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す: イベントは同期で届くので、受けた側は
 * その場で次のコマンドを呼べる（event token から command token への配線がそれ）。#952 の欠陥は、どれもこれを
 * 足したときにだけ出た。
 *
 * 要求は 2 件まで（CI）。3 件は `CORE_REQUESTS=3 npx vitest run __tests__/fetchCore.exhaustive.test.ts`。
 */

const REQUESTS = Number(process.env.CORE_REQUESTS ?? 2);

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
type Outcome = "ok" | "missing" | "drop" | "expire" | "abort";
interface Request {
  readonly id: number;
  /** 置き換え・破棄の後か、終わりまで行ったか（ゴースト: Core の戻り値を読まない）。 */
  outcome: Outcome | null;
  reject(error: unknown): void;
  answer(status: number): void;
  finishBody: (() => void) | null;
  expire: (() => void) | null;
  asked: boolean;
}
interface Env {
  readonly core: FetchCore;
  readonly told: () => string[];
  readonly requests: Request[];
  /** 最後に呼ばれたコマンドが dispose か。その時の値を持つ。 */
  disposed: string | null;
  threw: string | null;
}
let env: Env;
const COMMANDS = ["fetch", "abort", "dispose"];
const EVENTS = ["loading-changed", "error-info-changed", "error", "response"];
const values = ({ core }: Env): string => JSON.stringify([core.value, core.status, core.error, core.errorInfo?.message ?? null, core.loading]);

function command(e: Env, name: string): boolean {
  const latest = e.requests.at(-1);
  try {
    if (name === "fetch") {
      if (e.requests.length === REQUESTS) return false;
      const id = e.requests.length + 1;
      e.requests.push({ id, outcome: null, reject: () => {}, answer: () => {}, finishBody: null, expire: null, asked: false });
      e.disposed = null;
      void e.core.fetch(`/${id}`, { timeout: 1000 + id }).catch((error) => { e.threw = String(error); });
    } else if (name === "abort") {
      if (latest && latest.outcome === null && e.disposed === null) latest.outcome = "abort";
      e.core.abort();
    } else {
      e.core.dispose();
      e.disposed = values(e);
    }
  } catch (error) {
    e.threw = `${name}: ${String(error)}`;
  }
  return true;
}

/** 要求 id に、プラットフォームで起きること。 */
const platform: Record<string, (r: Request) => void> = {
  head: (r) => r.answer(200), // 本文はまだ届かない
  body: (r) => { r.outcome ??= "ok"; r.finishBody!(); },
  missing: (r) => { r.outcome ??= "missing"; r.answer(404); },
  drop: (r) => { r.outcome ??= "drop"; r.reject(new TypeError(`network ${r.id}`)); },
  expire: (r) => { r.outcome ??= "expire"; r.expire!(); },
};

const harness = (Core: typeof FetchCore, reentrant: boolean): Harness<Env> => ({
  make() {
    const core = new Core();
    env = { core, requests: [], disposed: null, threw: null, told: follow(core, "wcs-fetch:", {
      "loading-changed": [["loading", (d) => d]],
      "error": [["error", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      "response": [["value", (d) => d.value], ["status", (d) => d.status]],
    }) };
    return env;
  },
  steps(e) {
    const names = COMMANDS.filter((name) => name !== "fetch" || e.requests.length < REQUESTS);
    for (const r of e.requests) {
      if (r.asked) names.push(`missing(${r.id})`, `drop(${r.id})`, `head(${r.id})`);
      if (r.finishBody) names.push(`body(${r.id})`);
      if (r.expire) names.push(`expire(${r.id})`);
    }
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
    if (on !== undefined) e.core.addEventListener(`wcs-fetch:${on}`, reenter);
    const target = /^(\w+)\((\d)\)$/.exec(name);
    if (target) platform[target[1]!]!(e.requests[Number(target[2]) - 1]!);
    else command(e, name);
    await settle();
    if (on !== undefined) e.core.removeEventListener(`wcs-fetch:${on}`, reenter);
    return hit;
  },
  key: (e) => JSON.stringify([values(e), e.disposed !== null, e.requests.map((r) => [r.outcome, r.asked, r.finishBody !== null, r.expire !== null])]),
  async broken(e) {
    const laws: string[] = [];
    const see = (law: string, ok: boolean): void => { if (!ok) laws.push(law); };
    see("BindingsAgree", e.told().length === 0);
    const running = e.disposed === null && e.requests.length > 0 && e.requests.at(-1)!.outcome === null;
    if (running) see("LoadingWhileRunning", e.core.loading && e.core.error === null);
    // 静まるまで進める: 待っている要求に、古い順に答える
    env = e;
    for (const r of e.requests) {
      if (r.asked) { r.outcome ??= "ok"; r.answer(200); await settle(); }
      if (r.finishBody) { r.outcome ??= "ok"; r.finishBody(); await settle(); }
    }
    see("NeverThrows", e.threw === null);
    see("BindingsAgree", e.told().length === 0);
    if (e.disposed !== null) {
      see("StaleIsSilent", values(e) === e.disposed);
      return [...new Set(laws)];
    }
    const latest = e.requests.at(-1);
    if (latest === undefined) return laws;
    const { core } = e;
    const failed: Partial<Record<Outcome, [status: number, message: string]>> = {
      missing: [404, "HTTP 404 "], drop: [0, `network ${latest.id}`], expire: [0, `Request timed out after ${1000 + latest.id}ms.`],
    };
    const failure = failed[latest.outcome!];
    see("QuietAgrees", core.loading === false);
    see("PairAgrees", (core.error === null) === (core.errorInfo === null));
    if (failure) see("LatestWins", core.value === null && core.status === failure[0] && core.errorInfo?.message === failure[1]);
    else see("LatestWins", core.error === null && (latest.outcome === "abort" || core.value === `body ${latest.id}`));
    return [...new Set(laws)];
  },
});

beforeEach(() => {
  vi.stubGlobal("fetch", (url: string, { signal }: RequestInit) => new Promise((resolve, reject) => {
    const r = env.requests[Number(url.slice(1)) - 1]!;
    const over = (): void => { r.asked = false; r.finishBody = null; };
    const abort = (): void => { over(); reject(Object.assign(new Error("aborted"), { name: "AbortError" })); };
    if (signal!.aborted) return abort();
    r.asked = true;
    r.reject = (error) => { over(); reject(error); };
    r.answer = (status) => {
      r.asked = false;
      const text = (): Promise<string> => status !== 200 ? Promise.resolve(`body ${r.id}`) : new Promise((done, fail) => {
        r.finishBody = () => { over(); done(`body ${r.id}`); };
        signal!.addEventListener("abort", () => { over(); fail(Object.assign(new Error("aborted"), { name: "AbortError" })); });
      });
      resolve({ ok: status === 200, status, statusText: "", headers: new Headers(), text });
    };
    signal!.addEventListener("abort", abort);
  }));
  // タイムアウトは要求ごとに長さが違うので、長さがどの要求のものかを言う
  vi.stubGlobal("setTimeout", (run: () => void, ms: number) => {
    const r = env.requests[ms - 1001]!;
    r.expire = () => { r.expire = null; run(); };
    return ms;
  });
  vi.stubGlobal("clearTimeout", (ms: number) => { env.requests[ms - 1001]!.expire = null; });
});
afterEach(() => vi.unstubAllGlobals());

describe("FetchCore の有界全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await explore(harness(FetchCore, reentrant), Infinity);
      if (process.env.CORE_REQUESTS !== undefined) console.info(`FetchCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: error を、置き換わった後でも知らせる（#952 の形）", async () => {
    class Broken extends (FetchCore as any) {
      _setError(error: any, info: any): void {
        const self = this as any;
        self._commitErrorInfo(info);
        if (self._error === error) return;
        self._error = error;
        self._target.dispatchEvent(new CustomEvent("wcs-fetch:error", { detail: error, bubbles: true }));
      }
    }
    const { broken } = await explore(harness(Broken as unknown as typeof FetchCore, true), 3);
    expect(broken.get("LatestWins")).toBe("fetch → missing(1){error-info-changed: fetch}");
    expect(broken.has("PairAgrees")).toBe(true);
  });

  it("壊した版: 置き換えられた要求も書く", async () => {
    class Broken extends (FetchCore as any) {
      _commitStep(_ticket: unknown, step: () => void): void { step(); }
    }
    const { broken } = await explore(harness(Broken as unknown as typeof FetchCore, true), 3);
    expect(broken.get("LoadingWhileRunning")).toBe("fetch → missing(1){error-info-changed: fetch}");
  });
});
