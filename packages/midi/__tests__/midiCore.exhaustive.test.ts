import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Permissions } from "../../../test-support/io-patterns/permissions";
import { MidiCore } from "../src/core/MidiCore";

/**
 * MidiCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * ブラウザは、要求ごとに別の MIDIAccess とポートを返す。機器は入力 1 つと、送ると失敗する出力 1 つ。
 *
 * 状態の数を掛け合わせないように、二つに分ける: 接続（Permissions API の無いブラウザ）と、許可の問い合わせ。
 */
type Lane = "access" | "permission";
let lane: Lane;

interface Access { onstatechange: (() => void) | null; readonly inputs: Map<string, any>; readonly outputs: Map<string, any> }
interface World {
  readonly core: MidiCore;
  readonly permissions: Permissions;
  readonly accesses: Access[];
  readonly asked: { resolve(access: Access): void; reject(error: Error): void; readonly gen: number }[];
  /** 答えの来ていない許可の問い合わせが、いつのものか。 */
  readonly queries: { readonly gen: number; readonly reacquires: boolean }[];
  /** ゴースト: 接続を望んでいるか（undefined は、許可を問い合わせてから決まる）、最後の結果（undefined は決まっていない）。 */
  wanted: boolean | undefined;
  code: string | null | undefined;
  observing: boolean;
  /** 効いた要求の番号と、答えを知らせている途中か。 */
  gen: number;
  settling: boolean;
  /** 許可された接続を持っているか。 */
  held: boolean;
}
let world: World;
beforeEach(() => vi.stubGlobal("navigator", {
  permissions: { query: (descriptor: { name: string }) => {
    if (lane === "access") return Promise.reject(new TypeError("unknown descriptor"));
    world.queries.push({ gen: (world.core as any)._gen, reacquires: world.wanted === undefined });
    return world.permissions.query(descriptor);
  } },
  requestMIDIAccess: () => new Promise((resolve, reject) => {
    if (world.wanted === undefined) { world.wanted = true; world.gen++; }
    world.asked.push({ resolve, reject, gen: world.gen });
  }),
}));
afterEach(() => vi.unstubAllGlobals());

const hooked = (w: World): Access[] => w.accesses.filter((a) => a.onstatechange !== null || a.inputs.get("in").onmidimessage !== null);
const config = (Core: typeof MidiCore): OneResource<World> => {
  const answer = (w: World, ok: boolean): void => {
    const { resolve, reject, gen } = w.asked.shift()!;
    if (gen === w.gen) {
      w.code = ok ? null : "not-allowed";
      // 断られた要求は、いま持っている接続を手放さない
      if (!ok && !w.held) w.wanted = false;
      if (ok) w.held = true;
      w.settling = true;
    }
    if (!ok) { reject(new DOMException("denied", "NotAllowedError")); return; }
    const access: Access = {
      onstatechange: null,
      inputs: new Map([["in", { id: "in", name: "in", state: "connected", onmidimessage: null }]]),
      outputs: new Map([["out", { id: "out", name: "out", state: "connected", send() { throw new DOMException("gone", "InvalidStateError"); } }]]),
    };
    w.accesses.push(access);
    resolve(access);
  };
  const release = (w: World): void => { w.wanted = false; w.held = false; w.gen++; if (w.settling) w.code = undefined; };
  return {
    prefix: "wcs-midi:",
    outputs: {
      "message": [["message", (d) => d]],
      "devices": [["devices", (d) => d]],
      "statechange": [["connected", (d) => d]],
      "permission": [["permission", (d) => d]],
      "error": [["error", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
    },
    make() {
      world = { permissions: new Permissions(), accesses: [], asked: [], queries: [], wanted: false, code: null, observing: false, gen: 0, settling: false, held: false } as unknown as World;
      return Object.assign(world, { core: new Core() });
    },
    commands: {
      observe: (w) => { if (w.wanted === false && (w.core as any)._grantedSysex !== null) { w.wanted = undefined; } w.observing = true; void w.core.observe({}); },
      request: (w) => { w.wanted = true; w.gen++; w.observing = true; if (w.settling) w.code = undefined; void w.core.request(); },
      send: (w) => { if (w.core.connected || hooked(w).length > 0) w.code = "send-failed"; w.core.send([1]); },
      close: (w) => { release(w); w.core.close(); },
      dispose: (w) => { release(w); w.observing = false; w.core.dispose(); },
    },
    refuses: (w, command) => ((command === "observe" || command === "request") && (w.asked.length >= (lane === "access" ? 2 : 1) || w.queries.length >= 2))
      || (command === "send" && lane === "permission"),
    happens: (w) => ({
      ...(w.asked.length > 0 && { grant: () => answer(w, true), deny: () => answer(w, false) }),
      ...(w.permissions.asked.length > 0 && { answer: () => { w.queries.shift(); w.permissions.answer(); } }),
      ...(lane === "permission" ? { flip: () => w.permissions.flip() } : {
      note: () => { for (const { inputs } of w.accesses) inputs.get("in").onmidimessage?.({ data: new Uint8Array([0x90, 60, 100]), target: inputs.get("in") }); },
      unplug: () => { for (const a of w.accesses) { a.inputs.get("in").state = a.inputs.get("in").state === "connected" ? "disconnected" : "connected"; a.onstatechange?.(); } },
      }),
    }),
    key: (w) => {
      const c = w.core as any;
      return [w.core.connected, w.core.devices.map(({ state }) => state), w.core.permission, w.core.errorInfo?.code, w.core.message === null, c._grantedSysex, c._pendingGen === c._gen, c._access === null,
        w.accesses.map((a) => [a.onstatechange !== null, a.inputs.get("in").onmidimessage !== null, a.inputs.get("in").state]).filter(([on, hook]) => on || hook),
        w.asked.map(({ gen }) => gen === w.gen), w.queries.map(({ gen, reacquires }) => [gen === c._gen, reacquires]), w.permissions.listeners, w.permissions.state, w.wanted === undefined ? "?" : w.wanted, w.code === undefined ? "?" : w.code, w.observing];
    },
    now: (w) => ({
      ConnectedIsLive: hooked(w).length === (w.core.connected ? 1 : 0) && w.core.devices.length === (w.core.connected ? 2 : 0),
      StopStays: w.wanted !== false || !w.core.connected,
      ListensOnce: w.permissions.listeners <= (w.observing ? 1 : 0),
      LastArrivalWins: w.code === undefined || (w.core.errorInfo?.code ?? null) === w.code,
    }),
    async quiet(w) {
      while (w.permissions.asked.length > 0 || w.asked.length > 0) {
        if (w.queries.length > 0) { w.queries.shift(); w.permissions.answer(); } else answer(w, true);
        for (let i = 0; i < 12; i++) await null;
      }
    },
    then: (w) => ({ LastRequestConnects: w.wanted !== true || w.core.connected }),
  };
};
const run = (Core: typeof MidiCore, of: Lane, reentrant: boolean, depth?: number) => {
  lane = of;
  return exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; w.settling = false; } });
};

describe("MidiCore の全列挙", () => {
  for (const [of, reentrant] of [["access", false], ["access", true], ["permission", false], ["permission", true]] as const) {
    it(`${of === "access" ? "接続" : "許可の問い合わせ"}、再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(MidiCore, of, reentrant);
      if (process.env.CORE_STATES) console.info(`MidiCore（${of}）: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版: 代わりが届いても、前の MIDIAccess の受け手を外さない", async () => {
    class Broken extends (MidiCore as any) {
      _publishDevices(access: Access): void {
        const self = this as any;
        super._publishDevices(access);
        for (const old of (self._replaced ??= [])) old.onstatechange = self._onStateChange;
        self._replaced.push(access);
      }
    }
    const { broken } = await run(Broken as unknown as typeof MidiCore, "access", false, 3);
    expect(broken.get("ConnectedIsLive")).toBe("request → grant → request");
  }, 60_000);

  it("壊した版: 知らせの中で閉じられても、つながったと知らせる", async () => {
    class Broken extends (MidiCore as any) {
      _publishDevices(access: Access): void {
        super._publishDevices(access);
        (this as any)._setConnected(true);
      }
    }
    const { broken } = await run(Broken as unknown as typeof MidiCore, "access", true, 2);
    expect(broken.get("StopStays")).toBe("request → grant{devices: close}");
  }, 60_000);

  it("壊した版: error を書いて知らせてから、errorInfo を書く", async () => {
    class Broken extends (MidiCore as any) {
      _setError(error: string | null, name?: string): void {
        const self = this as any;
        if (self._error !== error) {
          self._error = error;
          self.dispatchEvent(new CustomEvent("wcs-midi:error", { detail: error }));
        }
        super._setError(error, name);
      }
    }
    const { broken } = await run(Broken as unknown as typeof MidiCore, "access", true, 3);
    expect(broken.get("LastArrivalWins")).toBe("request → grant{devices: request} → deny{error: send}");
  }, 60_000);
});
