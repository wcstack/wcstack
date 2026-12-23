/**
 * Core の有界全列挙（docs/formal-methods-study.md §10）で使う探索。
 *
 * 各パッケージの `__tests__/*Core.exhaustive.test.ts` が直接 import する（配布物には入らない）。ここから
 * vitest は import しない: 結果を返すだけで、確かめるのは使う側（docs/io-node-pattern-testing-plan.md §9）。
 * このフォルダを変えると、CI は import しているパッケージの試験を選ぶ（scripts/verify.mjs）。
 */

/** 一手: 操作 name。on があれば、その間の最初の on イベントの中で call を呼ぶ。 */
export interface Step { readonly name: string; readonly on?: string; readonly call?: string }
export interface Harness<E> {
  make(): E;
  steps(env: E): Step[];
  /** 一手進める。on のイベントが来なければ false（call の無い手と同じなので、探索は捨てる）。 */
  step(env: E, step: Step): Promise<boolean>;
  key(env: E): string;
  /** 破れた法則。待っているものを終わらせてから見てよい（env はこの後使わない）。 */
  broken(env: E): Promise<string[]>;
}
export interface Explored { states: number; closed: boolean; broken: Map<string, string> }
const show = ({ name, on, call }: Step): string => (on === undefined ? name : `${name}{${on}: ${call}}`);

/** 見ていない状態が尽きるか、depth 手になるまで、毎回最初から再生して幅優先で広げる。最初の反例が最短になる。 */
export async function explore<E>(h: Harness<E>, depth: number): Promise<Explored> {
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
export function follow(core: EventTarget, prefix: string, read: Record<string, [property: string, get: (detail: any) => unknown][]>): () => string[] {
  const told = new Map<string, unknown>();
  for (const [event, properties] of Object.entries(read)) {
    for (const [property] of properties) told.set(property, (core as any)[property]);
    core.addEventListener(prefix + event, (e) => {
      for (const [property, get] of properties) told.set(property, get((e as CustomEvent).detail));
    });
  }
  return () => [...told].filter(([property, value]) => !Object.is((core as any)[property], value)).map(([property]) => property);
}

/** マイクロタスクが尽きるまで待つ。 */
export const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await null; };
