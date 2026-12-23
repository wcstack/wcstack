import { describe, expect, it } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { AudioGraphCore } from "../src/core/AudioGraphCore";
import type { Patch } from "../src/types";
import { FakeAudioContext } from "./FakeAudioContext";

/**
 * AudioGraphCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * AudioContext はページで 1 つで、dispose() の後も残る。状態の数を掛け合わせないように、二つに分ける:
 * 文脈の再開と停止、音の出入り。
 */
type Lane = "context" | "notes";
const PATCHES: Record<"a" | "b", Patch> = {
  // 警告が 2 つ出る（宛先の無い lfo）。声は 2 つまで
  a: { nodes: [{ kind: "lfo", key: "l1" }, { kind: "lfo", key: "l2" }], voices: [{ key: "v", poly: 2, nodes: [{ kind: "osc", key: "o", note: true }] }] },
  b: { nodes: [{ kind: "delay", key: "d", children: [{ kind: "gain", key: "g" }] }], voices: [] },
};
class Context extends FakeAudioContext {
  listeners = 0;
  readonly asked: { readonly to: "running" | "suspended"; readonly gen: number; resolve(): void; reject(error: Error): void }[] = [];
  gen = 0;
  override addEventListener(type: string, fn: () => void): void { this.listeners++; super.addEventListener(type, fn); }
  override removeEventListener(type: string, fn: () => void): void { this.listeners--; super.removeEventListener(type, fn); }
  private ask(to: "running" | "suspended"): Promise<void> { return new Promise((resolve, reject) => { this.asked.push({ to, gen: ++this.gen, resolve, reject }); }); }
  override resume(): Promise<void> { return this.ask("running"); }
  override suspend(): Promise<void> { return this.ask("suspended"); }
}
interface World {
  readonly core: AudioGraphCore;
  readonly context: Context;
  /** ゴースト: 最後に渡した patch（null は、手放した）、鳴っている音、最後の要求の結果。 */
  patch: "a" | "b" | null;
  notes: number[];
  code: string | null;
  /** 手放した後に、音を知らせた。 */
  late: boolean;
  rejected: boolean;
}
const config = (Core: typeof AudioGraphCore, lane: Lane): OneResource<World> => {
  const install = (name: "a" | "b") => (w: World): void => {
    if (w.patch !== name) { w.patch = name; w.notes = []; }
    w.core.setPatch(PATCHES[name]);
  };
  const on = (note: number) => (w: World): void => {
    // 声は 2 つまで: 三つ目は、いちばん古い音を止める
    if (w.patch === "a") w.notes = [...w.notes.filter((n) => n !== note), note].slice(-2);
    w.core.noteOn(note);
  };
  const settled = (w: World, ready: Promise<void>): void => { ready.catch(() => { w.rejected = true; }); };
  const IN: Record<Lane, string[]> = { context: ["patchA", "patchB", "resume", "suspend", "dispose"], notes: ["patchA", "patchB", "low", "high", "top", "lowOff", "allOff", "dispose"] };
  return {
    prefix: "wcs-audio:",
    outputs: { "statechange": [["state", (d) => d]], "voices": [["voices", (d) => d]], "warnings": [["warnings", (d) => d]], "error": [["error", (d) => d]], "error-info-changed": [["errorInfo", (d) => d]] },
    make() {
      const context = new Context();
      const w: World = { core: new Core({ createContext: () => context as any }), context, patch: null, notes: [], code: null, late: false, rejected: false };
      for (const event of ["noteon", "noteoff"]) w.core.addEventListener(`wcs-audio:${event}`, () => { w.late ||= w.patch === null; });
      return w;
    },
    commands: {
      patchA: install("a"),
      patchB: install("b"),
      resume: (w) => { settled(w, w.core.resume()); },
      suspend: (w) => { settled(w, w.core.suspend()); },
      low: on(60),
      high: on(64),
      top: on(67),
      lowOff: (w) => { w.notes = w.notes.filter((n) => n !== 60); w.core.noteOff(60); },
      allOff: (w) => { w.notes = []; w.core.allNotesOff(); },
      dispose: (w) => { w.patch = null; w.notes = []; w.context.gen++; w.core.dispose(); },
    },
    refuses: (w, command) => !IN[lane].includes(command) || ((command === "resume" || command === "suspend") && w.context.asked.length >= 2),
    happens: (w) => ({
      ...(w.context.asked.length > 0 && {
        grant: () => {
          const { to, gen, resolve } = w.context.asked.shift()!;
          // statechange の中のコマンドは、この要求を古くする
          if (w.context.state !== to) w.context.setState(to);
          if (gen === w.context.gen && to === "running") w.code = null;
          resolve();
        },
        deny: () => {
          const { gen, reject } = w.context.asked.shift()!;
          if (gen === w.context.gen) w.code = "not-allowed";
          reject(new DOMException("denied", "NotAllowedError"));
        },
      }),
      ...(lane === "context" && { turn: () => w.context.setState(w.context.state === "running" ? "suspended" : "running") }),
    }),
    key: (w) => {
      const c = w.core as any;
      return [w.core.state, w.context.state, w.core.voices, Math.min(w.core.warnings.length, 1), w.core.errorInfo?.code, w.code, w.patch, w.notes, c._held, c._structureKey === null, c._ctx === null, w.context.listeners,
        w.context.asked.map(({ to, gen }) => [to, gen === w.context.gen])];
    },
    now: (w) => ({
      StateIsFact: w.core.state === (w.patch === null ? "suspended" : w.context.state),
      ListensOnce: w.context.listeners === (w.patch === null ? 0 : 1),
      LastPatchWins: [...w.context.edges].some((edge) => edge.startsWith("delay")) === (w.patch === "b"),
      NothingLeft: w.patch !== null || w.context.edges.size === 0,
      VoicesAreFact: w.core.voices === w.notes.length && w.core.soundingVoices === w.notes.length,
      LastArrivalWins: (w.core.errorInfo?.code ?? null) === w.code,
      StaleIsSilent: !w.late,
      ReadyResolves: !w.rejected,
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof AudioGraphCore, lane: Lane, reentrant: boolean, depth?: number) => exploreOneResource(config(Core, lane), { reentrant, depth, onWorld: () => {} });

/** 壊した版: 警告を、組み立ての途中で知らせる。 */
class WarnsWhileBuilding extends AudioGraphCore {
  constructor(...args: ConstructorParameters<typeof AudioGraphCore>) {
    super(...args);
    const core = this as any, warn = core._warn;
    core._warn = (...a: unknown[]): void => { warn.apply(core, a); core._tellWarnings(); };
  }
}
/** 壊した版: setPatch() が、イベントの中の dispose() に気づかない。 */
class PatchesOnAfterDispose extends AudioGraphCore {
  override dispose(): void { super.dispose(); (this as any)._patchCall--; }
}

describe("AudioGraphCore の全列挙", () => {
  for (const lane of ["context", "notes"] as const) for (const reentrant of [false, true]) {
    it(`${lane === "context" ? "文脈の再開と停止" : "音の出入り"}、再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(AudioGraphCore, lane, reentrant);
      if (process.env.CORE_STATES) console.info(`AudioGraphCore（${lane}）: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版（警告を組み立ての途中で知らせる）は、最短の反例で落ちる", async () => {
    expect([...(await run(WarnsWhileBuilding, "notes", true)).broken]).toEqual([
      ["VoicesAreFact", "patchA{warnings: low}"],
      ["NeverThrows", "patchA{warnings: dispose}"],
      ["NothingLeft", "patchA{warnings: dispose}"],
      ["LastPatchWins", "patchA{warnings: patchB} → patchA"],
    ]);
  }, 60_000);

  it("壊した版（setPatch() が、イベントの中の dispose() に気づかない）は、最短の反例で落ちる", async () => {
    expect([...(await run(PatchesOnAfterDispose, "context", true)).broken]).toEqual([["NeverThrows", "turn → patchA{statechange: dispose}"]]);
  }, 60_000);
});
