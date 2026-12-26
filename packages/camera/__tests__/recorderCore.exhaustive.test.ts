import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { RecorderCore } from "../src/core/RecorderCore";
import { isRecording } from "../src/media/recording";

/**
 * RecorderCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * MediaRecorder は、state をすぐに変え、イベントを後から順に届ける（stop の前に、録れたデータを届ける）。
 *
 * 状態の数を掛け合わせないように、二つに分ける: 一時停止のある録画と、トラックの終わるストリーム。
 */
type Lane = "pausing" | "dying";
let lane: Lane;
interface Handlers { onstart?: () => void; onstop?: () => void; onpause?: () => void; onresume?: () => void; onerror?: (event: unknown) => void; ondataavailable?: (event: { data: Blob }) => void }
class Recorder implements Handlers {
  static isTypeSupported = (): boolean => true;
  declare onstart?: () => void; declare onstop?: () => void; declare onpause?: () => void; declare onresume?: () => void;
  declare onerror?: (event: unknown) => void; declare ondataavailable?: (event: { data: Blob }) => void;
  state: "inactive" | "recording" | "paused" = "inactive";
  mimeType = "";
  /** dispose() が手放した。 */
  left = false;
  private readonly home = world;
  constructor() { this.home.recorders.push(this); }
  private later(name: string, tell: () => void): void { this.home.events.push({ name, tell }); }
  start(): void {
    if (this.home.dead) {
      this.home.wanted = false;
      this.home.code = "NotSupportedError";
      throw new DOMException("no tracks", "NotSupportedError");
    }
    this.home.code = null;
    this.state = "recording";
    this.later("onstart", () => { this.mimeType = "video/webm"; this.onstart?.(); });
  }
  pause(): void { this.state = "paused"; this.later("onpause", () => this.onpause?.()); }
  resume(): void { this.state = "recording"; this.later("onresume", () => this.onresume?.()); }
  stop(): void {
    this.state = "inactive";
    this.later("ondata", () => this.ondataavailable?.({ data: new Blob(["x"], { type: "video/webm" }) }));
    this.later("onstop", () => { this.home.ended++; this.onstop?.(); });
  }
  fail(): void {
    this.later("onerror", () => { if (!this.left) this.home.code = "UnknownError"; this.onerror?.({ error: new DOMException("broken", "UnknownError") }); });
    this.stop();
  }
}
interface World {
  readonly core: RecorderCore;
  readonly recorders: Recorder[];
  /** まだ届いていないイベント。 */
  readonly events: { readonly name: string; tell(): void }[];
  readonly stream: MediaStream;
  readonly urls: Set<string>;
  /** ストリームのトラックが終わっている（start() が投げる）。 */
  dead: boolean;
  /** ゴースト: 録画を頼まれているか、ストリームを渡されているか、最後の失敗、終わった録画と届いたクリップ。 */
  wanted: boolean;
  attached: boolean;
  code: string | null;
  ended: number;
  clips: number;
}
let world: World;
let time = 0;
beforeEach(() => {
  vi.stubGlobal("MediaRecorder", Recorder);
  vi.spyOn(performance, "now").mockImplementation(() => time);
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => { const url = `blob:${++time}`; world.urls.add(url); return url; });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => { world.urls.delete(url); });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const live = (w: World): Recorder[] => w.recorders.filter(({ state }) => state !== "inactive");
const config = (Core: typeof RecorderCore): OneResource<World> => {
  const start = (w: World): void => {
    if (w.attached) w.wanted = true; // 始まったか、断られたかは、Recorder の start() が書く
    else w.code = "NoStreamError";
  };
  return {
    prefix: "wcs-recorder:",
    outputs: {
      "recording-changed": [["recording", (d) => d]],
      "paused-changed": [["paused", (d) => d]],
      "duration-changed": [["duration", (d) => d]],
      "mimetype-changed": [["mimeType", (d) => d]],
      "error": [["error", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      // objectURL は dispose() が取り消すので、比べない（README）
      "recorded": [["blob", (d) => d.blob]],
    },
    make() {
      world = { recorders: [], events: [], stream: {} as MediaStream, urls: new Set(), dead: false, wanted: false, attached: false, code: null, ended: 0, clips: 0 } as unknown as World;
      const w = Object.assign(world, { core: new Core() });
      w.core.addEventListener("wcs-recorder:recorded", () => { w.clips++; });
      return w;
    },
    commands: {
      attach: (w) => { w.attached = true; w.core.attachStream(w.stream); },
      start: (w) => { start(w); w.core.start({ timeslice: 10 }); },
      stop: (w) => { w.wanted = false; w.core.stop(); },
      pause: (w) => w.core.pause(),
      resume: (w) => w.core.resume(),
      dispose: (w) => { w.wanted = w.attached = false; for (const each of w.recorders) each.left = true; w.core.dispose(); },
    },
    refuses: (w, command) => (lane === "dying" && (command === "pause" || command === "resume")) || command !== "dispose" && command !== "attach" && command !== "stop" && w.events.length >= 3,
    happens: (w) => ({
      ...(w.events.length > 0 && { [w.events[0]!.name]: () => { time++; w.events.shift()!.tell(); } }),
      ...(live(w).length > 0 && w.events.length < 3 && { broken: () => { w.wanted = false; live(w)[0]!.fail(); } }),
      ...(lane === "dying" && { die: () => { w.dead = !w.dead; } }),
    }),
    key: (w) => {
      const c = w.core as any;
      return [w.core.recording, w.core.paused, w.core.mimeType, w.core.duration === 0, w.core.error?.name, w.core.blob !== null, w.urls.size, c._recorder?.state, c._stream !== null, c._closing instanceof Map ? c._closing.size : c._closing !== null, !!c._next,
        w.recorders.filter((each) => each.state !== "inactive").map(({ state }) => state), w.events.map(({ name }) => name), isRecording(w.stream), w.dead, w.wanted, w.attached, w.code];
    },
    now: (w) => ({
      OneRecorder: live(w).length <= 1,
      StopStays: w.wanted || live(w).length === 0,
      ClipsArrive: w.clips === w.ended,
      OneUrl: w.urls.size <= 1,
      LastArrivalWins: (w.core.error?.name ?? null) === w.code,
    }),
    async quiet(w) {
      for (let i = 0; w.events.length > 0 && i < 20; i++) {
        w.events.shift()!.tell();
        await null;
      }
    },
    then: (w) => ({
      LastCommandWins: w.core.recording === w.wanted && live(w).length === (w.wanted ? 1 : 0),
      PausedIsFact: w.core.paused === live(w).some(({ state }) => state === "paused"),
      ReturnsTheStream: isRecording(w.stream) === live(w).length > 0,
      Settled: w.events.length === 0,
    }),
  };
};
const run = (Core: typeof RecorderCore, of: Lane, reentrant: boolean, depth?: number) => {
  lane = of;
  return exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });
};

describe("RecorderCore の全列挙", () => {
  for (const of of ["pausing", "dying"] as const) for (const reentrant of [false, true]) {
    it(`${of === "pausing" ? "一時停止のある録画" : "トラックの終わるストリーム"}、再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(RecorderCore, of, reentrant);
      if (process.env.CORE_STATES) console.info(`RecorderCore（${of}）: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版: 止めている途中の start() を、重なったものとして捨てる", async () => {
    class Broken extends (RecorderCore as any) {
      start(options: object): void {
        super.start(options);
        (this as any)._next = null;
      }
    }
    const { broken } = await run(Broken as unknown as typeof RecorderCore, "pausing", false, 5);
    expect(broken.get("LastCommandWins")).toBe("attach → start → stop → onstart → start");
  }, 60_000);

  it("壊した版: dispose() が、stop() の後のクリップを待たない", async () => {
    class Broken extends (RecorderCore as any) {
      dispose(): void {
        const self = this as any;
        if (self._recorder?.state === "inactive") self._recorder = null;
        super.dispose();
      }
    }
    const { broken } = await run(Broken as unknown as typeof RecorderCore, "pausing", false, 4);
    expect(broken.get("ClipsArrive")).toBe("attach → start → stop → dispose");
  }, 60_000);

  it("壊した版: 録画を始める前に、それを知らせる", async () => {
    class Broken extends (RecorderCore as any) {
      _setError(error: unknown): void {
        const self = this as any, recorder = self._recorder;
        if (error === null) self._recorder = null;
        super._setError(error);
        if (error === null) self._recorder = recorder;
      }
    }
    const { broken } = await run(Broken as unknown as typeof RecorderCore, "pausing", true, 2);
    expect(broken.get("StopStays")).toBe("start{error: attach} → start{error: stop}");
  }, 60_000);
});
