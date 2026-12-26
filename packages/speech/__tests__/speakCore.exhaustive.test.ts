import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { SpeakCore } from "../src/core/SpeakCore";

/**
 * SpeakCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * ブラウザは、発話をページで 1 つの列に並べる。取り消された発話の知らせは、後から来る。
 *
 * 状態の数を掛け合わせないように、二つに分ける: 発話と、声の一覧。
 */
type Lane = "speech" | "voices";
let lane: Lane;
class Utterance {
  onstart?: () => void; onend?: () => void; onpause?: () => void; onresume?: () => void;
  onerror?: (event: { error: string }) => void;
  onboundary?: (event: { charIndex: number; charLength: number }) => void;
  started = false;
  paused = false;
  constructor(readonly text: string) {}
}
class Synth extends EventTarget {
  readonly queue: Utterance[] = [];
  /** 取り消された知らせを、まだ受け取っていない発話。 */
  readonly late: Utterance[] = [];
  readonly listeners = new Set<unknown>();
  paused = false;
  voices = 1;
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void { this.listeners.add(args[1]); super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void { this.listeners.delete(args[1]); super.removeEventListener(...args); }
  getVoices(): unknown[] { return Array.from({ length: this.voices }, (_, i) => ({ name: `v${i}`, lang: "ja", default: i === 0, localService: true, voiceURI: `v${i}` })); }
  speak(utterance: Utterance): void { this.queue.push(utterance); }
  cancel(): void { this.late.push(...this.queue.splice(0)); }
  pause(): void { this.paused = true; }
  resume(): void { this.paused = false; }
}
interface World {
  readonly core: SpeakCore;
  readonly synth: Synth;
  /** ゴースト: 話すように頼まれ、まだ終わっていない発話。要素が見ているもの（dispose の後は見ない）か。 */
  asked: { readonly text: string; tracked: boolean; started: boolean }[];
  spoken: number;
  /** 止めたと知らせてから、続きか、次の発話が始まるまで。 */
  paused: boolean;
  /** undefined は、どちらでもよい（失敗を知らせている間に dispose された）。 */
  word: string | null | undefined;
  failing: boolean;
  code: string | null;
  observing: boolean;
}
let world: World;
beforeEach(() => {
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("speechSynthesis", new Proxy({}, { get: (_, name) => { const value = (world.synth as any)[name]; return typeof value === "function" ? value.bind(world.synth) : value; } }));
});
afterEach(() => vi.unstubAllGlobals());

const tracked = (w: World): World["asked"] => w.asked.filter((each) => each.tracked);
const idle = (w: World): void => { if (tracked(w).length === 0) { w.word = null; w.paused = false; } };
const config = (Core: typeof SpeakCore): OneResource<World> => {
  /** 列の先頭が終わる。 */
  const over = (w: World, end: (utterance: Utterance) => void): void => {
    const mine = w.asked.shift()!.tracked;
    if (mine) idle(w);
    end(w.synth.queue.shift()!);
  };
  return {
    prefix: "wcs-speak:",
    outputs: {
      "voices-changed": [["voices", (d) => d]],
      "speaking-changed": [["speaking", (d) => d]],
      "paused-changed": [["paused", (d) => d]],
      "pending-changed": [["pending", (d) => d]],
      "boundary": [["charIndex", (d) => d.charIndex], ["spokenWord", (d) => d.word]],
      "error": [["error", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
    },
    make() {
      const synth = new Synth();
      world = { synth, asked: [], spoken: 0, paused: false, word: null, failing: false, code: null, observing: true } as unknown as World;
      return Object.assign(world, { core: new Core() });
    },
    commands: {
      observe: (w) => { w.observing = true; void w.core.observe(); },
      speak: (w) => { const text = `u${w.spoken++}`; w.asked.push({ text, tracked: true, started: false }); w.code = null; w.core.speak(text); },
      cancel: (w) => { w.asked = []; idle(w); w.core.cancel(); },
      pause: (w) => w.core.pause(),
      resume: (w) => w.core.resume(),
      dispose: (w) => { for (const each of w.asked) each.tracked = false; w.paused = false; if (w.failing) w.word = undefined; w.observing = false; w.core.dispose(); },
    },
    refuses: (w, command) => (command === "speak" && w.synth.queue.length >= 2) || (lane === "voices" && !["observe", "dispose"].includes(command)),
    happens(w) {
      const { queue, late, paused } = w.synth, [first] = queue, [head] = w.asked;
      return {
        ...(first && !first.started && !paused && { start: () => { first.started = head.started = true; if (head.tracked) { w.word = null; w.paused = false; } first.onstart!(); } }),
        ...(first?.started && !paused && !first.paused && {
          word: () => { if (head.tracked) w.word = first.text; first.onboundary!({ charIndex: 0, charLength: first.text.length }); },
          end: () => over(w, (utterance) => utterance.onend!()),
        }),
        ...(first && { fail: () => { if (head.tracked) w.code = "synthesis-failed"; w.failing = true; over(w, (utterance) => utterance.onerror!({ error: "synthesis-failed" })); } }),
        ...(first?.started && first.paused !== paused && { turn: () => { first.paused = paused; if (head.tracked) w.paused = paused; if (paused) first.onpause!(); else first.onresume!(); } }),
        ...(late.length > 0 && { late: () => late.shift()!.onerror!({ error: "canceled" }) }),
        ...(lane === "voices" && { voices: () => { w.synth.voices = 3 - w.synth.voices; w.synth.dispatchEvent(new Event("voiceschanged")); } }),
      };
    },
    key: (w) => {
      const c = w.core as any;
      return [w.asked.map(({ tracked: mine, started }) => [mine, started]), w.synth.queue.map(({ started, paused }) => [started, paused]), Math.min(w.synth.late.length, 1), w.synth.paused, w.synth.voices, w.synth.listeners.size,
        w.core.speaking, w.core.pending, w.core.paused, w.core.spokenWord !== null, w.word === undefined ? "?" : w.word !== null, w.paused, w.core.error?.error, w.code, w.core.voices.length, c._queued, c._started, w.observing];
    },
    now: (w) => ({
      SpeaksWhatWasAsked: JSON.stringify(w.synth.queue.map(({ text }) => text)) === JSON.stringify(w.asked.map(({ text }) => text)),
      SpeakingIsFact: w.core.speaking === tracked(w).some(({ started }) => started),
      PendingIsFact: w.core.pending === tracked(w).some(({ started }) => !started),
      PausedIsFact: w.core.paused === w.paused,
      WordIsCurrent: w.word === undefined || w.core.spokenWord === w.word,
      LastArrivalWins: (w.core.error?.error ?? null) === w.code,
      ListensOnce: w.synth.listeners.size === (w.observing ? 1 : 0),
      VoicesAreFact: !w.observing || w.core.voices.length === w.synth.voices,
    }),
    quiet: () => {},
    then: () => ({}),
  };
};
const run = (Core: typeof SpeakCore, of: Lane, reentrant: boolean, depth?: number) => {
  lane = of;
  return exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; w.failing = false; } });
};

/** 壊した版: errorInfo の知らせの中で変わっても、error を知らせる。 */
class TellsAnyway extends SpeakCore {
  constructor() {
    super();
    const core = this as any;
    core._setError = (error: { error: string } | null): void => {
      if (core._error === error) return;
      core._error = error;
      core._commitErrorInfo(error && { code: error.error, phase: "execute", recoverable: true, message: "" });
      this.dispatchEvent(new CustomEvent("wcs-speak:error", { detail: error }));
    };
  }
}
/** 壊した版: 取り消した発話の、遅れて来る知らせを聞く。 */
class HearsTheCancelled extends SpeakCore {
  override cancel(): void { super.cancel(); (this as any)._gen--; }
}

describe("SpeakCore の全列挙", () => {
  for (const of of ["speech", "voices"] as const) for (const reentrant of [false, true]) {
    it(`${of === "speech" ? "発話" : "声の一覧"}、再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(SpeakCore, of, reentrant);
      if (process.env.CORE_STATES) console.info(`SpeakCore（${of}）: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(of === "speech" ? 20 : 5);
    }, 60_000);
  }

  it("壊した版（errorInfo の知らせの中で変わっても、error を知らせる）は、最短の反例で落ちる", async () => {
    expect([...(await run(TellsAnyway, "speech", true)).broken]).toEqual([["BindingsAgree", "speak → fail{error-info-changed: speak}"]]);
  }, 60_000);

  it("壊した版（取り消した発話の、遅れて来る知らせを聞く）は、最短の反例で落ちる", async () => {
    expect([...(await run(HearsTheCancelled, "speech", false)).broken]).toEqual([
      ["LastArrivalWins", "speak → cancel → late"],
      ["PendingIsFact", "speak → cancel → speak → late"],
      ["WordIsCurrent", "speak → cancel → speak → speak → start → word → end → late"],
      ["PausedIsFact", "speak → cancel → speak → speak → start → pause → turn → fail → late"],
    ]);
  }, 60_000);
});
