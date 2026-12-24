import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exploreOneResource, type OneResource } from "../../../test-support/io-patterns/one-resource";
import { Permissions } from "../../../test-support/io-patterns/permissions";
import { GeolocationCore } from "../src/core/GeolocationCore";

/**
 * GeolocationCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 *
 * レーンは 3 つ: 1 回の取得（重なってよい。届いた順に上書きする）、監視（1 つだけ）、許可の監視。3 つを合わせると
 * 再入ありは 20 秒を超えるので、取得と監視、許可の監視と取得 1 件に分ける。再入なしは 3 つを合わせて動かす。
 */

type Answer = { readonly ok: (position: unknown) => void; readonly fail: (error: unknown) => void };
interface World {
  readonly core: GeolocationCore;
  readonly permissions: Permissions;
  /** まだ答えていない 1 回の取得。disposed は、頼んだ後に破棄されたもの。 */
  readonly gets: (Answer & { disposed: boolean })[];
  readonly watches: Map<number, Answer>;
  fixes: number;
  /** ゴースト: 最後に届いた位置と結果（undefined は、破棄の後で決まっていない）、監視を望んでいるか、許可を見ているか、破棄されたままか。 */
  position: number | null | undefined;
  code: string | null | undefined;
  watching: boolean;
  observing: boolean;
  disposed: boolean;
  unwanted: boolean;
  /** 位置を知らせている途中か。 */
  arriving: boolean;
}
let world: World;
type Lanes = "all" | "acquisitions" | "permission";
let lanes: Lanes;
beforeEach(() => vi.stubGlobal("navigator", {
  get permissions() { return lanes === "acquisitions" ? undefined : world.permissions; },
  geolocation: {
    getCurrentPosition: (ok: Answer["ok"], fail: Answer["fail"]) => { if (world.disposed) world.unwanted = true; world.gets.push({ ok, fail, disposed: false }); },
    watchPosition: (ok: Answer["ok"], fail: Answer["fail"]) => { const id = ++world.fixes; world.watches.set(id, { ok, fail }); return id; },
    clearWatch: (id: number) => world.watches.delete(id),
  },
}));
afterEach(() => vi.unstubAllGlobals());

const GETS = Number(process.env.CORE_CALLS ?? 2);
const config = (Core: typeof GeolocationCore): OneResource<World> => {
  const fix = (w: World, to: Answer, current: boolean): void => {
    const latitude = ++w.fixes;
    if (current) { w.position = latitude; w.code = null; }
    w.arriving = true;
    to.ok({ coords: { latitude }, timestamp: 0 });
    w.arriving = false;
  };
  const fail = (w: World, to: Answer, current: boolean): void => {
    if (current) w.code = "timeout";
    to.fail({ code: 3, message: "timeout" });
  };
  const take = (w: World, i: number, answer: typeof fix): void => {
    const [get] = w.gets.splice(i, 1);
    answer(w, get!, !get!.disposed);
  };
  return {
    prefix: "wcs-geo:",
    outputs: {
      "position": [["position", (d) => d], ["latitude", (d) => d.latitude]],
      "watching-changed": [["watching", (d) => d]],
      "loading-changed": [["loading", (d) => d]],
      "permission-changed": [["permission", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      "error": [["error", (d) => d]],
    },
    make() {
      world = { permissions: new Permissions(), gets: [], watches: new Map(), fixes: 0, position: null, code: null, watching: false, observing: true, disposed: false, unwanted: false } as unknown as World;
      return Object.assign(world, { core: new Core() });
    },
    commands: {
      observe: (w) => { w.observing = true; void w.core.observe(); },
      get: (w) => { w.code = null; w.disposed = false; void w.core.getCurrentPosition(); },
      watch: (w) => { if (!w.watching) w.code = null; w.watching = true; w.disposed = false; w.core.watch(); },
      // 位置を知らせている途中で止められたら、その位置は書かれなくてよい
      clearWatch: (w) => { w.watching = false; if (w.arriving) w.position = undefined; w.core.clearWatch(); },
      dispose: (w) => { w.watching = w.observing = false; w.disposed = true; w.position = w.code = undefined; for (const get of w.gets) get.disposed = true; w.core.dispose(); },
    },
    refuses: (w, command) => (command === "get" && w.gets.length >= (lanes === "permission" ? 1 : GETS)) || (command === "watch" && lanes === "permission") || (command === "observe" && w.permissions.asked.length >= 2),
    happens: (w) => ({
      ...Object.fromEntries(w.gets.flatMap((_, i) => [[`fix(${i + 1})`, () => take(w, i, fix)], [`fail(${i + 1})`, () => take(w, i, fail)]])),
      ...(w.watches.size > 0 && { move: () => fix(w, [...w.watches.values()].at(-1)!, true), lose: () => fail(w, [...w.watches.values()].at(-1)!, true) }),
      ...(w.permissions.asked.length > 0 && { answer: () => w.permissions.answer() }),
      ...(lanes !== "acquisitions" && { flip: () => w.permissions.flip() }),
    }),
    key: (w) => [w.core.loading, w.core.watching, w.core.errorInfo?.code, w.core.permission, (w.core as any)._permissionSubscribed,
      w.gets.map(({ disposed }) => disposed), w.watches.size, w.permissions.asked.length, w.permissions.listeners, w.permissions.state,
      w.position === null, w.code, w.watching, w.observing, w.disposed],
    now: (w) => ({
      LoadingWhileRunning: w.core.loading === w.gets.some(({ disposed }) => !disposed),
      OneWatch: w.watches.size === (w.watching ? 1 : 0) && w.core.watching === w.watching,
      LastArrivalWins: (w.position === undefined || w.core.latitude === w.position) && (w.code === undefined || (w.core.errorInfo?.code ?? null) === w.code),
      AsksOnlyWanted: !w.unwanted,
      ListensOnce: w.permissions.listeners <= (w.observing ? 1 : 0),
    }),
    async quiet(w) {
      while (w.permissions.asked.length > 0) {
        w.permissions.answer();
        for (let i = 0; i < 12; i++) await null;
      }
    },
    then: (w) => ({ PermissionIsFact: !w.observing || lanes === "acquisitions" || (w.core.permission === w.permissions.state && w.permissions.listeners === 1) }),
  };
};
const run = (Core: typeof GeolocationCore, of: Lanes, reentrant: boolean, depth?: number) => {
  lanes = of;
  return exploreOneResource(config(Core), { reentrant, depth, onWorld: (w) => { world = w; } });
};

describe("GeolocationCore の全列挙", () => {
  for (const [of, reentrant, name] of [
    ["all", false, "3 つのレーン・再入なし"], ["acquisitions", true, "取得と監視・再入あり"], ["permission", true, "許可の監視と取得 1 件・再入あり"],
  ] as const) {
    it(`${name}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(GeolocationCore, of, reentrant);
      if (process.env.CORE_STATES) console.info(`GeolocationCore: ${states} 状態`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 600_000);
  }

  it("壊した版: 重なった取得の 1 つが終わると、loading を下ろす", async () => {
    class Broken extends (GeolocationCore as any) {
      _setLoading(loading: boolean): void { super._setLoading(loading && (this as any)._starting); }
      getCurrentPosition(): Promise<void> {
        const self = this as any;
        self._starting = true;
        const got = super.getCurrentPosition();
        self._starting = false;
        return got;
      }
    }
    const { broken } = await run(Broken as unknown as typeof GeolocationCore, "acquisitions", false, 3);
    expect(broken.get("LoadingWhileRunning")).toBe("get → get → fix(1)");
  }, 60_000);

  it("壊した版: watch() が、イベントの後で世代を開く", async () => {
    class Broken extends (GeolocationCore as any) {
      _setWatching(watching: boolean): void {
        const self = this as any, gen = self._watchGen;
        super._setWatching(watching);
        if (watching) self._watchGen = gen;
      }
    }
    const { broken } = await run(Broken as unknown as typeof GeolocationCore, "acquisitions", true, 2);
    expect(broken.get("OneWatch")).toBe("watch{watching-changed: clearWatch}");
  }, 60_000);

  it("壊した版: 許可の change を、知らせた後に聞き始める", async () => {
    class Broken extends (GeolocationCore as any) {
      _setPermission(permission: string): void {
        const self = this as any, status = self._permissionStatus;
        status?.removeEventListener("change", self._onPermissionChange);
        super._setPermission(permission);
        status?.addEventListener("change", self._onPermissionChange);
      }
    }
    const { broken } = await run(Broken as unknown as typeof GeolocationCore, "permission", true, 2);
    expect(broken.get("ListensOnce")).toBe("answer{permission-changed: dispose}");
  }, 60_000);
});
