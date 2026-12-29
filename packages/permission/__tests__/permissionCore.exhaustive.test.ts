import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Permissions } from "../../../test-support/io-patterns/permissions";
import { PermissionCore } from "../src/core/PermissionCore";

/**
 * PermissionCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * 名前は 3 つ: ブラウザが知っている geolocation、知らずに断る unknown、空（問い合わせずに、その場で unsupported）。Shell は、名前が変わると
 * dispose() してから observe() し直す。
 */

interface World {
  readonly core: PermissionCore;
  readonly permissions: Permissions;
  /** 見ている名前。見ていなければ null。 */
  name: string | null;
}
let world: World;
beforeEach(() => vi.stubGlobal("navigator", { get permissions() { return world.permissions; } }));
afterEach(() => vi.unstubAllGlobals());

const config = (Core: typeof PermissionCore): OneResource<World> => {
  const observe = (name: string) => (w: World): void => {
    if (w.name !== null && w.name !== name) w.core.dispose();
    w.name = name;
    void w.core.observe({ name });
  };
  const answer = (w: World): void => {
    if (w.permissions.asked[0]!.name === "unknown") w.permissions.asked.shift()!.reject(new TypeError("unknown name"));
    else w.permissions.answer();
  };
  return {
    prefix: "wcs-permission:",
    outputs: {
      "change": [["state", (d) => d], ["granted", (d) => d === "granted"], ["unsupported", (d) => d === "unsupported"]],
      "unsupported-reason-changed": [["unsupportedReason", (d) => d]],
    },
    make: () => ({ core: new Core(), permissions: new Permissions(), name: null }),
    commands: {
      observe: observe("geolocation"),
      observeUnknown: observe("unknown"),
      observeNone: observe(""),
      dispose: (w) => { w.name = null; w.core.dispose(); },
    },
    refuses: (w, command) => command !== "dispose" && w.permissions.asked.length >= 3,
    happens: (w) => ({
      ...(w.permissions.asked.length > 0 && { answer: () => answer(w) }),
      flip: () => w.permissions.flip(),
    }),
    key: (w) => {
      const c = w.core as any;
      return [w.core.state, w.core.unsupportedReason, c._permissionSubscribed, c._descriptor?.name, w.permissions.asked.map(({ name }) => name), w.permissions.listeners, w.permissions.state, w.name];
    },
    now: (w) => ({
      ListensOnce: w.permissions.listeners <= (w.name === "geolocation" ? 1 : 0),
      ReasonWithUnsupported: w.core.unsupported === (w.core.unsupportedReason !== null),
    }),
    async quiet(w) {
      while (w.permissions.asked.length > 0) {
        answer(w);
        for (let i = 0; i < 12; i++) await null;
      }
    },
    then: (w) => ({
      StateIsFact: w.name === null || w.core.state === (w.name === "geolocation" ? w.permissions.state : "unsupported"),
    }),
  };
};
const run = (Core: typeof PermissionCore, reentrant: boolean, depth?: number) =>
  exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });

describe("PermissionCore の全列挙", () => {
  for (const reentrant of [false, true]) {
    it(`再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(PermissionCore, reentrant);
      if (process.env.CORE_STATES) console.info(`PermissionCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 理由のイベントの後、確かめずに state を知らせる", async () => {
    class Broken extends (PermissionCore as any) {
      _setState(state: string, reason?: string): void {
        const self = this as any, changed = self._state !== state;
        super._setState(state, reason);
        if (changed && self._state !== state) self.dispatchEvent(new CustomEvent("wcs-permission:change", { detail: state }));
      }
    }
    const { broken } = await run(Broken as unknown as typeof PermissionCore, true, 4);
    expect(broken.get("BindingsAgree")).toBe("observe → answer{change: observeNone}");
  }, 60_000);
});
