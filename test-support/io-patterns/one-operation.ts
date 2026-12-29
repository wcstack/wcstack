import { explore, follow, settle, type Explored, type Harness } from "./explore";

/**
 * 「一度に 1 つの操作」を持つ Core（operation lane の latest / exhaust）の全列挙。
 *
 * 実物の Core を動かし、書いた値を小さな手本（model）と比べる。手本の決まりは 1 つだけ: **イベントの中で呼んだ
 * コマンドは、その一手の後に呼んだのと同じに効く**（docs/async-io-node-guidelines.md §3.3）。
 */

/** コマンド 1 回と、それがプラットフォームへ出した要求。 */
export interface Call {
  readonly id: number;
  readonly command: string;
  /** レーンの上の操作か（aside のコマンドは false）。 */
  readonly lane: boolean;
  /** 呼んだときの、dispose の回数。 */
  readonly generation: number;
  /** プラットフォームへ頼んだ回数。 */
  asked: number;
  /** 頼んだものが答えを待っていれば、答える口。 */
  answer: ((how: string) => void) | null;
  /** 終わり方。置き換えられた・破棄されたものは null のまま。 */
  ended: string | null;
}

export interface OneOperation<C extends EventTarget, M extends object> {
  readonly prefix: string;
  make(): C;
  /** イベントと、それが運ぶ出力。 */
  readonly outputs: Record<string, [property: string, get: (detail: any) => unknown][]>;
  readonly policy: "latest" | "exhaust";
  /** 結果を持つコマンド。id の要求だと分かる引数を渡す。 */
  readonly starts: Record<string, (core: C, id: number) => Promise<unknown>>;
  /** レーンの外のコマンド（結果は競わないが、error を書く）。 */
  readonly aside?: Record<string, (core: C, id: number) => Promise<unknown>>;
  readonly abort?: (core: C) => void;
  /** プラットフォームの答え方。finishing が false なら、要求はまだ続く。 */
  readonly answers: Record<string, { finishing: boolean }>;
  /** 手本: 何かが起きた後の出力。what は "start"・"abort"・答え方・`${aside のコマンド}:${答え方}`。 */
  apply(model: M, what: string, id: number): M;
  readonly first: M;
  /** 答え how（または "start"）の途中、on のイベントの中で次を始めた・取り消したとき、そこまでに書かれているもの。null なら全部。 */
  written?(before: M, how: string, on: string): M | null;
  /** Core の今の出力を、手本と同じ形で読む。 */
  read(core: C): M;
}

export interface Env<C> {
  readonly core: C;
  readonly calls: Call[];
  readonly told: () => string[];
  current: Call | null;
  model: object;
  /** 破棄されていて、その後に何も始めていない。 */
  disposed: boolean;
  generation: number;
  /** 一手の途中（その前の手本と、イベントの名前）。 */
  during: { before: object; how: string; on: string; nested: boolean } | null;
  broken: Set<string>;
}

/** 偽のプラットフォームから呼ぶ: id のコマンドが要求を出した。 */
export function ask<C>(env: Env<C>, id: number, answer: (how: string) => void): Call | null {
  const call = env.calls[id - 1];
  // 断られるはずのコマンド（id 0）、置き換えられた・破棄された・取り消された後の要求
  if (call === undefined || (call.lane && call !== env.current) || call.ended !== null) {
    env.broken.add("StaleIsSilent");
    return null;
  }
  call.asked++;
  if (call.asked > 1) env.broken.add("AsksOnce");
  call.answer = (how) => { call.answer = null; answer(how); };
  return call;
}

export function exploreOneOperation<C extends EventTarget, M extends object>(
  config: OneOperation<C, M>,
  { calls: limit, reentrant, depth = Infinity, onEnv }: { calls: number; reentrant: boolean; depth?: number; onEnv(env: Env<C>): void },
): Promise<Explored> {
  const starts = Object.keys(config.starts);
  const aside = Object.keys(config.aside ?? {});
  const commands = [...starts, ...aside, ...(config.abort ? ["abort"] : []), "dispose"];
  const outputs = (e: Env<C>): string => JSON.stringify(config.read(e.core));
  const loading = (core: C): boolean => (core as unknown as { loading: boolean }).loading;
  const apply = (e: Env<C>, what: string, id: number): void => { e.model = config.apply(e.model as M, what, id); };

  /** イベントの中で呼ばれた: 途中の一手は、ここまでしか書いていない。 */
  const cut = (e: Env<C>): void => {
    if (e.during?.nested) e.model = config.written?.(e.during.before as M, e.during.how, e.during.on) ?? e.model;
  };
  const add = (e: Env<C>, command: string, lane: boolean): Call => {
    const call: Call = { id: e.calls.length + 1, command, lane, generation: e.generation, asked: 0, answer: null, ended: null };
    e.calls.push(call);
    return call;
  };

  /** 呼べなければ（要求の数の上限）false。 */
  const command = (e: Env<C>, name: string): boolean => {
    const threw = (): void => { e.broken.add("NeverThrows"); };
    try {
      if (config.starts[name]) {
        // exhaust が断ってよいのは、要素が loading だと言っている間だけ
        if (config.policy === "exhaust" && loading(e.core)) {
          config.starts[name]!(e.core, 0).catch(threw);
          return true;
        }
        if (e.calls.length === limit) return false;
        const call = add(e, name, true);
        e.current = call;
        e.disposed = false;
        cut(e);
        apply(e, "start", call.id);
        config.starts[name]!(e.core, call.id).catch(threw);
      } else if (config.aside?.[name]) {
        if (e.calls.length === limit) return false;
        e.disposed = false;
        config.aside[name]!(e.core, add(e, name, false).id).catch(threw);
      } else if (name === "abort") {
        if (e.current && e.current.ended === null) {
          e.current.ended = "abort";
          cut(e);
          apply(e, "abort", e.current.id);
        }
        config.abort!(e.core);
      } else {
        e.generation++;
        e.current = null;
        (e.core as unknown as { dispose(): void }).dispose();
        // 破棄は途中の実行を止めるだけなので、その時の出力がそのまま残る（dispose の出すイベントの中で、次が始まることがある）
        if (e.current === null) { e.disposed = true; e.model = config.read(e.core); }
      }
    } catch {
      threw();
    }
    return true;
  };
  const answer = (e: Env<C>, call: Call, how: string): void => {
    const finishing = config.answers[how]!.finishing;
    if (!call.lane) {
      if (call.generation === e.generation) apply(e, `${call.command}:${how}`, call.id);
    } else if (call === e.current && call.ended === null) {
      if (finishing) call.ended = how;
      apply(e, how, call.id);
    }
    const reply = call.answer!;
    reply(how);
    if (!finishing) call.answer = reply;
  };

  const harness: Harness<Env<C>> = {
    make() {
      const core = config.make();
      const env: Env<C> = {
        core, calls: [], told: follow(core, config.prefix, config.outputs), current: null, model: config.first,
        disposed: false, generation: 0, during: null, broken: new Set(),
      };
      onEnv(env);
      return env;
    },
    steps(e) {
      const names = [...commands];
      for (const call of e.calls) {
        if (call.answer) names.push(...Object.keys(config.answers).filter((how) => call.lane || config.answers[how]!.finishing).map((how) => `${how}(${call.id})`));
      }
      const events = Object.keys(config.outputs);
      return names.flatMap((name) => [{ name }, ...(reentrant ? events.flatMap((on) => commands.map((call) => ({ name, on, call }))) : [])]);
    },
    async step(e, { name, on, call }) {
      onEnv(e);
      let hit = on === undefined;
      let tried = false;
      const reenter = (): void => {
        if (tried) return; // 呼んだコマンド自身のイベントでは、もう呼ばない
        tried = true;
        e.during!.nested = true;
        hit = command(e, call!);
      };
      if (on !== undefined) e.core.addEventListener(config.prefix + on, reenter);
      const target = /^(\w+)\((\d+)\)$/.exec(name);
      e.during = { before: e.model, how: target?.[1] ?? "start", on: on ?? "", nested: false };
      if (target) answer(e, e.calls[Number(target[2]) - 1]!, target[1]!);
      else hit = command(e, name) && hit;
      await settle();
      e.during = null;
      if (on !== undefined) e.core.removeEventListener(config.prefix + on, reenter);
      return hit;
    },
    key: (e) => JSON.stringify([
      outputs(e), loading(e.core), e.disposed, e.current?.id ?? 0, e.model,
      e.calls.map((c) => [c.command, c.asked, c.answer !== null, c.ended, c.generation === e.generation]),
    ]),
    async broken(e) {
      const laws = new Set(e.broken);
      const see = (law: string, ok: boolean): void => { if (!ok) laws.add(law); };
      const agree = (): void => {
        see("BindingsAgree", e.told().length === 0);
        const { error, errorInfo } = e.core as unknown as { error: unknown; errorInfo: unknown };
        see("PairAgrees", (error === null) === (errorInfo === null));
      };
      agree();
      if (e.current && e.current.ended === null) {
        see("AsksOnce", e.current.asked === 1);
        see("LoadingWhileRunning", loading(e.core));
      }
      const wrote = (): void => see(e.disposed ? "StaleIsSilent" : "LatestWins", outputs(e) === JSON.stringify(e.model));
      wrote();
      // 静まるまで進める: 待っている要求に、古い順に答える
      onEnv(e);
      const how = Object.keys(config.answers).find((name) => config.answers[name]!.finishing)!;
      for (const call of e.calls) if (call.answer) { answer(e, call, how); await settle(); }
      agree();
      for (const law of e.broken) laws.add(law);
      see("QuietAgrees", !loading(e.core));
      see("NothingLeft", (e.core as unknown as { _lane: { inFlightCount: number } })._lane.inFlightCount === 0);
      wrote();
      return [...laws];
    },
  };
  return explore(harness, depth);
}
