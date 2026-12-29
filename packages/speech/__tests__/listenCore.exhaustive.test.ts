import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { ListenCore } from "../src/core/ListenCore";

/**
 * ListenCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 偽の認識器はブラウザと同じく、前のセッションの end が来るまで start() を断る。1 つのセッションが返す結果は 1 回まで。
 * 許可の監視（Permissions API）は無い環境で動かす。
 */

type Phase = "idle" | "starting" | "running" | "ending";
class Recognition {
  phase: Phase = "idle";
  aborted = false;
  said = false;
  /** このセッションを頼んだ start() の番号。 */
  owner = 0;
  lang = ""; continuous = false; interimResults = false; maxAlternatives = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  start(): void {
    if (this.phase !== "idle") throw new Error("recognition has already started");
    if (!world.wanted) world.broken.add("AsksOnlyWanted");
    Object.assign(this, { phase: "starting", aborted: false, said: false, owner: world.starts });
  }
  stop(): void { if (this.phase !== "idle") this.phase = "ending"; }
  abort(): void { if (this.phase !== "idle") { this.phase = "ending"; this.aborted = true; } }
}
interface World {
  readonly core: ListenCore;
  readonly recognition: Recognition;
  /** 聞くことを望んでいるか。 */
  wanted: boolean;
  /** 効いた start() の数。 */
  starts: number;
  /** 続けて起きた、結果の無い再開の数。 */
  restarts: number;
  broken: Set<string>;
}
let world: World;
const MAX_RESTARTS = 1;

const config = (Core: typeof ListenCore, continuous: boolean): OneResource<World> => {
  const end = (w: World): void => {
    const r = w.recognition;
    if (r.aborted) r.onerror!({ error: "aborted" });
    // 望まれているセッションが終わった: 続けるのは、continuous で回数が残っているときと、終わるのを待っていた start() があるとき
    if (w.wanted && r.owner === w.starts) {
      if (continuous && w.restarts < MAX_RESTARTS) w.restarts++;
      else w.wanted = false;
    }
    r.phase = "idle";
    r.onend!();
  };
  const fail = (w: World, error: string): void => {
    w.recognition.phase = "ending";
    if (error === "not-allowed" && w.recognition.owner === w.starts) w.wanted = false;
    w.recognition.onerror!({ error });
  };
  return {
    prefix: "wcs-listen:",
    outputs: {
      "listening-changed": [["listening", (d) => d]],
      "interim-changed": [["interimTranscript", (d) => d]],
      "final-changed": [["finalTranscript", (d) => d]],
      "result": [["result", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      "error": [["error", (d) => d]],
    },
    make() {
      const core = new Core();
      return { core, recognition: (core as any)._recognition, wanted: false, starts: 0, restarts: 0, broken: new Set() };
    },
    commands: {
      start: (w) => {
        if (!w.wanted) { w.wanted = true; w.starts++; w.restarts = 0; }
        w.core.start({ continuous, maxRestarts: MAX_RESTARTS, interimResults: true });
      },
      stop: (w) => { w.wanted = false; w.core.stop(); },
      abort: (w) => { w.wanted = false; w.core.abort(); },
      dispose: (w) => { w.wanted = false; w.core.dispose(); },
    },
    happens: (w) => {
      const r = w.recognition;
      return {
        ...(r.phase === "starting" && { started: () => { r.phase = "running"; r.onstart!(); } }),
        ...((r.phase === "running" || (r.phase === "ending" && !r.aborted)) && !r.said && {
          say: () => {
            r.said = true;
            if (r.owner === w.starts) w.restarts = 0;
            r.onresult!({ resultIndex: 0, results: [
              Object.assign([{ transcript: `${r.owner};`, confidence: 1 }], { isFinal: true }),
              Object.assign([{ transcript: `${r.owner};`, confidence: 1 }], { isFinal: false }),
            ] });
          },
        }),
        ...((r.phase === "starting" || r.phase === "running") && {
          silent: () => fail(w, "no-speech"),
          deny: () => fail(w, "not-allowed"),
        }),
        ...(r.phase !== "idle" && { end: () => end(w) }),
      };
    },
    key: (w) => {
      const c = w.core as any, r = w.recognition;
      return [c._listening, c._active, c._live, c._stale, c._waiting, c._restartCount, c._error?.error, c._finalTranscript === "", c._interimTranscript === "",
        r.phase, r.aborted, r.said, r.owner === w.starts, w.wanted, w.restarts];
    },
    now: (w) => {
      const { finalTranscript, interimTranscript, listening } = w.core;
      return {
        ListeningIsLive: !listening || w.recognition.phase !== "idle",
        AsksOnlyWanted: !w.broken.has("AsksOnlyWanted"),
        // 書き起こしは、最後に効いた start() のセッションのものだけ（始まる途中で止められたら、前のものが残ってよい）
        OwnWords: (finalTranscript + interimTranscript).split(";").every((word) => word === "" || word === String(w.starts) || (!w.wanted && word === String(w.recognition.owner))),
      };
    },
    quiet: (w) => {
      for (;;) {
        const r = w.recognition;
        if (r.phase === "starting") { r.phase = "running"; r.onstart!(); } else if (r.phase === "ending") end(w);
        else break;
      }
    },
    then: (w) => ({
      StopStays: w.wanted || (w.recognition.phase === "idle" && !w.core.listening),
      LastStartListens: !w.wanted || (w.recognition.phase === "running" && w.core.listening),
    }),
  };
};
const run = (Core: typeof ListenCore, continuous: boolean, reentrant: boolean, depth?: number) =>
  exploreOneResource(config(Core, continuous), { reentrant, depth, onWorld: (w) => { world = w; } });

beforeEach(() => { (window as any).SpeechRecognition = Recognition; });
afterEach(() => { delete (window as any).SpeechRecognition; });

describe("ListenCore の全列挙", () => {
  for (const continuous of [false, true]) for (const reentrant of [false, true]) {
    it(`${continuous ? "continuous（再開 1 回まで）" : "1 回だけ"}・再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(ListenCore, continuous, reentrant);
      if (process.env.CORE_STATES) console.info(`ListenCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 終わりかけのセッションがある間の start() をあきらめる", async () => {
    class Broken extends (ListenCore as any) {
      _safeStart(): void {
        super._safeStart();
        const self = this as any;
        if (self._waiting) self._active = self._waiting = false;
      }
    }
    const { broken } = await run(Broken as unknown as typeof ListenCore, false, true, 4);
    expect(broken.get("LastStartListens")).toBe("start → deny{error-info-changed: start}");
  }, 60_000);

  it("壊した版: 始まる途中で止められても、始める", async () => {
    class Broken extends (ListenCore as any) {
      _clearIntent(): void {
        const self = this as any;
        self._active = false;
        self._waiting = false;
      }
    }
    const { broken } = await run(Broken as unknown as typeof ListenCore, false, true, 4);
    expect(broken.get("StopStays")).toBe("start → silent{error-info-changed: stop} → start{error-info-changed: stop}");
  }, 60_000);
});
