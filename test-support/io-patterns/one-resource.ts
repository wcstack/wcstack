import { explore, follow, settle, type Explored, type Harness } from "./explore";

/**
 * 「一度に 1 つの資源（接続・worker・カメラ・聞き取り）」を持つ Core の全列挙。
 *
 * 実物の Core を動かし、最後に頼まれたこと（world に書くゴースト）と、プラットフォームの実際とを比べる。
 * イベントの中で呼んだコマンドは、その一手の後に呼んだのと同じに効く（docs/async-io-node-guidelines.md §3.3）。
 * だから、ゴーストは「最後に呼ばれたもの」だけでよい。
 */
export interface OneResource<W extends { readonly core: EventTarget }> {
  readonly prefix: string;
  /** イベントと、それが運ぶ出力。 */
  readonly outputs: Record<string, [property: string, get: (detail: any) => unknown][]>;
  make(): W;
  /** コマンド。ゴーストは、Core を呼ぶ前に書く。 */
  readonly commands: Record<string, (world: W) => void>;
  /** 上限のために、今は呼ばないもの。 */
  refuses?(world: W, command: string): boolean;
  /** プラットフォームが今起こせること。 */
  happens(world: W): Record<string, () => void>;
  key(world: W): unknown;
  /** 一手ごとの法則。 */
  now(world: W): Record<string, boolean>;
  /** 静まるまで進める。 */
  quiet(world: W): void | Promise<void>;
  /** 静まった後の法則。 */
  then(world: W): Record<string, boolean>;
}

export function exploreOneResource<W extends { readonly core: EventTarget }>(
  config: OneResource<W>,
  { reentrant, depth = Infinity, onWorld }: { reentrant: boolean; depth?: number; onWorld(world: W): void },
): Promise<Explored> {
  interface Env { readonly world: W; readonly told: () => string[]; threw: boolean }
  const commands = Object.keys(config.commands);
  /** コマンドも、プラットフォームのイベントの受け手も、外へ投げない。 */
  const attempt = (e: Env, run: () => void): void => {
    try {
      run();
    } catch {
      e.threw = true;
    }
  };
  const command = (e: Env, name: string): boolean => {
    if (config.refuses?.(e.world, name)) return false;
    attempt(e, () => config.commands[name]!(e.world));
    return true;
  };
  const harness: Harness<Env> = {
    make() {
      const world = config.make();
      onWorld(world);
      return { world, told: follow(world.core, config.prefix, config.outputs), threw: false };
    },
    steps(e) {
      const names = [...commands.filter((name) => !config.refuses?.(e.world, name)), ...Object.keys(config.happens(e.world))];
      const events = Object.keys(config.outputs);
      return names.flatMap((name) => [{ name }, ...(reentrant ? events.flatMap((on) => commands.map((call) => ({ name, on, call }))) : [])]);
    },
    async step(e, { name, on, call }) {
      onWorld(e.world);
      let hit = on === undefined;
      let tried = false;
      const reenter = (): void => {
        if (tried) return; // 呼んだコマンド自身のイベントでは、もう呼ばない
        tried = true;
        hit = command(e, call!);
      };
      if (on !== undefined) e.world.core.addEventListener(config.prefix + on, reenter);
      if (config.commands[name]) hit = command(e, name) && hit;
      else attempt(e, config.happens(e.world)[name]!);
      await settle();
      if (on !== undefined) e.world.core.removeEventListener(config.prefix + on, reenter);
      return hit;
    },
    key: (e) => JSON.stringify(config.key(e.world)),
    async broken(e) {
      onWorld(e.world);
      const laws = new Set<string>();
      const see = (each: Record<string, boolean>): void => { for (const [law, ok] of Object.entries(each)) if (!ok) laws.add(law); };
      const agree = (): void => {
        const { error, errorInfo } = e.world.core as unknown as { error: unknown; errorInfo: unknown };
        see({ BindingsAgree: e.told().length === 0, PairAgrees: errorInfo === undefined || (error === null) === (errorInfo === null), NeverThrows: !e.threw });
      };
      agree();
      see(config.now(e.world));
      try {
        await config.quiet(e.world);
      } catch {
        e.threw = true;
      }
      agree();
      see(config.now(e.world));
      see(config.then(e.world));
      return [...laws];
    },
  };
  return explore(harness, depth);
}
