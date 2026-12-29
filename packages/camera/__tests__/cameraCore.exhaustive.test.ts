import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { settle } from "../../../test-support/io-patterns/explore";
import { CameraCore } from "../src/core/CameraCore";
import { FakeMediaStream, installMedia, type InstalledMedia } from "./helpers";

/**
 * CameraCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 答えを待っている getUserMedia は同時に ASKS 件まで（`CORE_CALLS` で変えられる）。許可の監視（Permissions API）は
 * 無い環境で動かす。
 */

const ASKS = Number(process.env.CORE_CALLS ?? 2);

interface Ask { readonly grant: (stream: FakeMediaStream) => void; readonly fail: (name: string) => void }
interface World {
  readonly core: CameraCore;
  asks: Ask[];
  streams: FakeMediaStream[];
  /** 今の望みに答えることになる要求。置き換えられた・止められたら null。 */
  current: Ask | null;
  /** 利用者がカメラを望んでいるか（拒否されたら、もう一度頼むまで望まない）。 */
  wanted: boolean;
  /** 静まったときに点いているはずか（隠れている間・取れなかった後・抜かれた後は、望んでいても点かない）。 */
  expected: boolean;
  /** 望んでいないのに頼んだ・消えたストリームを渡した。 */
  broken: Set<string>;
}
let world: World;
let media: InstalledMedia;
const live = (w: World): FakeMediaStream[] => w.streams.filter((each) => each.getTracks().some((track) => !track.stopped));
const want = (w: World, wanted: boolean, expected = wanted): void => { w.wanted = wanted; w.expected = expected; w.current = null; };
const answer = (w: World, ask: Ask, how: "grant" | "deny" | "busy"): void => {
  w.asks.splice(w.asks.indexOf(ask), 1);
  if (how === "grant") {
    const stream = new FakeMediaStream();
    w.streams.push(stream);
    ask.grant(stream);
    return;
  }
  if (ask === w.current) want(w, how === "busy", false);
  ask.fail(how === "deny" ? "NotAllowedError" : "NotReadableError");
};

const config = (Core: typeof CameraCore): OneResource<World> => ({
  prefix: "wcs-camera:",
  outputs: {
    "active-changed": [["active", (d) => d]],
    "permission-changed": [["permission", (d) => d]],
    "device-changed": [["deviceId", (d) => d]],
    "error-info-changed": [["errorInfo", (d) => d]],
    "error": [["error", (d) => d]],
  },
  make() {
    const w: World = { core: new Core(), asks: [], streams: [], current: null, wanted: false, expected: false, broken: new Set() };
    w.core.addEventListener("wcs-camera:stream-ready", (e) => { if (!live(w).includes((e as CustomEvent).detail)) w.broken.add("ReadyIsLive"); });
    return w;
  },
  commands: {
    start: (w) => { want(w, true); w.core.start(); },
    stop: (w) => { want(w, false); w.core.stop(); },
    switchCamera: (w) => { if (w.wanted) want(w, true); w.core.switchCamera(); },
    suspend: (w) => { want(w, w.wanted, false); w.core.suspend(); },
    resume: (w) => { if (w.wanted && !w.core.active) want(w, true); w.core.resume(); },
    dispose: (w) => { want(w, false); w.core.dispose(); },
  },
  refuses: (w, command) => w.asks.length >= ASKS && ["start", "switchCamera", "resume"].includes(command),
  happens: (w) => Object.fromEntries([
    ...w.asks.flatMap((ask, n) => (["grant", "deny", "busy"] as const).map((how) => [`${how}(${n + 1})`, () => answer(w, ask, how)] as const)),
    ...live(w).map((stream) => ["unplug", () => {
      w.expected = false;
      const [track] = stream.getTracks();
      track!.stop();
      track!.end();
    }] as const),
  ]),
  key: (w) => {
    const c = w.core as any;
    return [c._active, c._permission, c._error?.name, c._desired, c._constraints.facingMode, live(w).map((each) => each === c._stream),
      w.asks.map((ask) => ask === w.current), w.wanted, w.expected];
  },
  now: (w) => ({
    OneStream: live(w).length <= 1,
    ActiveIsLive: w.core.active === (live(w).length === 1),
    AsksOnlyWanted: !w.broken.has("AsksOnlyWanted"),
    ReadyIsLive: !w.broken.has("ReadyIsLive"),
  }),
  quiet: async (w) => { while (w.asks.length > 0) { answer(w, w.asks[0]!, "grant"); await settle(); } },
  then: (w) => ({
    StopStays: w.expected || live(w).length === 0,
    LastStartLives: !w.expected || (live(w).length === 1 && w.core.error === null),
  }),
});
const run = (Core: typeof CameraCore, reentrant: boolean, depth?: number) =>
  exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });

beforeEach(() => {
  media = installMedia({ noPermissions: true });
  (navigator.mediaDevices as any).getUserMedia = () => new Promise((resolve, reject) => {
    if (!world.wanted) world.broken.add("AsksOnlyWanted");
    const ask: Ask = { grant: (stream) => resolve(stream as unknown as MediaStream), fail: (name) => reject(Object.assign(new Error(name), { name })) };
    world.asks.push(ask);
    world.current = ask;
  });
});
afterEach(() => media.uninstall());

describe("CameraCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(CameraCore, reentrant);
      if (process.env.CORE_STATES) console.info(`CameraCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 取得を待つ間の stop() を忘れる", async () => {
    class Broken extends (CameraCore as any) {
      stop(): void { (this as any)._release(); }
    }
    const { broken } = await run(Broken as unknown as typeof CameraCore, true, 4);
    expect(broken.get("StopStays")).toBe("start → stop");
  }, 60_000);

  it("壊した版: 片付けの知らせの中で止められても、取得を頼む", async () => {
    class Broken extends (CameraCore as any) {
      _restart(): void {
        const self = this as any;
        self._release();
        void self._acquire(++self._gen);
      }
    }
    const { broken } = await run(Broken as unknown as typeof CameraCore, true, 4);
    expect(broken.get("AsksOnlyWanted")).toBe("start → grant(1) → start{active-changed: stop}");
  }, 60_000);
});
