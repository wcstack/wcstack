import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { PermissionCore } from "../src/core/PermissionCore";
import { installPermissions, removePermissions, makePermissionStatus } from "./mocks";

describe("PermissionCore", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("初期状態", () => {
    it("descriptor 未指定なら state は prompt・query しない", () => {
      const mock = installPermissions();
      const core = new PermissionCore();
      expect(core.state).toBe("prompt");
      expect(core.prompt).toBe(true);
      expect(core.granted).toBe(false);
      expect(core.denied).toBe(false);
      expect(core.unsupported).toBe(false);
      expect(core.unsupportedReason).toBeNull();
      expect(mock.query).not.toHaveBeenCalled();
    });

    it("descriptor 指定で構築すると即 query する（ヘッドレス）", async () => {
      const mock = installPermissions({ state: "granted" });
      const core = new PermissionCore({ name: "geolocation" });
      await core.ready;
      expect(mock.query).toHaveBeenCalledTimes(1);
      expect(mock.descriptors[0]).toEqual({ name: "geolocation" });
      expect(core.state).toBe("granted");
    });
  });

  describe("4値の解決と派生 boolean", () => {
    beforeEach(() => {
      installPermissions();
    });

    it.each([
      ["granted", { granted: true, denied: false, prompt: false, unsupported: false }],
      ["denied", { granted: false, denied: true, prompt: false, unsupported: false }],
      ["prompt", { granted: false, denied: false, prompt: true, unsupported: false }],
    ] as const)("state=%s で派生 boolean が一致する", async (state, expected) => {
      installPermissions({ state });
      const core = new PermissionCore({ name: "geolocation" });
      await core.ready;
      expect(core.state).toBe(state);
      expect(core.granted).toBe(expected.granted);
      expect(core.denied).toBe(expected.denied);
      expect(core.prompt).toBe(expected.prompt);
      expect(core.unsupported).toBe(expected.unsupported);
    });
  });

  describe("wcs-permission:change イベント", () => {
    it("初回 query 解決で change を 1 回 dispatch する", async () => {
      installPermissions({ state: "granted" });
      const events: string[] = [];
      const core = new PermissionCore();
      core.addEventListener("wcs-permission:change", (e) => events.push((e as CustomEvent).detail));
      await core.observe({ name: "geolocation" });
      expect(events).toEqual(["granted"]);
    });

    it("初回が prompt（既定と同値）なら同値ガードで dispatch しない", async () => {
      installPermissions({ state: "prompt" });
      const events: string[] = [];
      const core = new PermissionCore();
      core.addEventListener("wcs-permission:change", (e) => events.push((e as CustomEvent).detail));
      await core.observe({ name: "geolocation" });
      expect(events).toEqual([]);
      expect(core.state).toBe("prompt");
    });

    it("getter 付き property は detail から boolean を派生する", () => {
      const byName = (n: string) => PermissionCore.wcBindable.properties.find((p) => p.name === n)!;
      const ev = (detail: string) => new CustomEvent("wcs-permission:change", { detail });
      // granted の detail に対し各 getter が正しく真偽を返す
      expect(byName("granted").getter!(ev("granted"))).toBe(true);
      expect(byName("denied").getter!(ev("granted"))).toBe(false);
      expect(byName("prompt").getter!(ev("granted"))).toBe(false);
      expect(byName("unsupported").getter!(ev("granted"))).toBe(false);
      // それぞれの一致ケース
      expect(byName("denied").getter!(ev("denied"))).toBe(true);
      expect(byName("prompt").getter!(ev("prompt"))).toBe(true);
      expect(byName("unsupported").getter!(ev("unsupported"))).toBe(true);
    });

    it("commands は空（read-only モニタ）", () => {
      expect(PermissionCore.wcBindable.commands).toEqual([]);
    });
  });

  describe("live change の追従", () => {
    it("PermissionStatus の change で state が遷移し再 publish する", async () => {
      const mock = installPermissions({ state: "prompt" });
      const events: string[] = [];
      const core = new PermissionCore();
      core.addEventListener("wcs-permission:change", (e) => events.push((e as CustomEvent).detail));
      await core.observe({ name: "geolocation" });

      mock.statuses[0].change("granted");
      expect(core.state).toBe("granted");
      mock.statuses[0].change("denied");
      expect(core.state).toBe("denied");
      expect(events).toEqual(["granted", "denied"]);
    });
  });

  describe("このページで使えない機能（安全でない origin・Permissions-Policy）", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      delete (document as { featurePolicy?: unknown }).featurePolicy;
    });

    it("安全なコンテキストでなければ、Permissions API が denied と答えても unsupported を報告し、購読しない", async () => {
      const mock = installPermissions({ state: "denied" });
      vi.stubGlobal("isSecureContext", false);
      const core = new PermissionCore();
      await core.observe({ name: "camera" });
      expect(core.state).toBe("unsupported");
      expect(core.unsupportedReason).toBe("insecure-context");
      expect(mock.query).not.toHaveBeenCalled();
    });

    it("Permissions-Policy が切った機能は、Permissions API が granted と答えても unsupported", async () => {
      const mock = installPermissions({ state: "granted" });
      vi.stubGlobal("isSecureContext", true);
      (document as any).featurePolicy = { allowsFeature: (f: string) => f !== "camera" };
      const camera = new PermissionCore();
      await camera.observe({ name: "camera" });
      expect(camera.state).toBe("unsupported");
      expect(camera.unsupportedReason).toBe("policy-blocked");
      // ポリシーが許す機能は、これまでどおり問い合わせる
      const mic = new PermissionCore();
      await mic.observe({ name: "microphone" });
      expect(mic.state).toBe("granted");
      expect(mic.unsupportedReason).toBeNull();
      expect(mock.query).toHaveBeenCalledTimes(1);
    });

    it("ブラウザのポリシーが知らない名前（features() に無い）は allowsFeature に聞かず、Permissions API に問い合わせる", async () => {
      // Chromium は知らない名前の allowsFeature に false を返し、コンソールに
      // 「Unrecognized feature: 'ambient-light-sensor'」を出す。聞かなければ出ない。
      const mock = installPermissions({ state: "granted" });
      vi.stubGlobal("isSecureContext", true);
      const allowsFeature = vi.fn(() => false);
      (document as any).featurePolicy = { features: () => ["camera", "microphone", "accelerometer"], allowsFeature };

      const light = new PermissionCore();
      await light.observe({ name: "ambient-light-sensor" });
      expect(allowsFeature).not.toHaveBeenCalled();
      expect(light.state).toBe("granted");
      expect(light.unsupportedReason).toBeNull();
      expect(mock.descriptors).toEqual([{ name: "ambient-light-sensor" }]);

      // 知っている名前は、これまでどおり聞く
      const accel = new PermissionCore();
      await accel.observe({ name: "accelerometer" });
      expect(allowsFeature.mock.calls).toEqual([["accelerometer"]]);
      expect(accel.state).toBe("unsupported");
      expect(accel.unsupportedReason).toBe("policy-blocked");
    });
  });

  describe("unsupportedReason（なぜ unsupported か）", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      delete (document as { featurePolicy?: unknown }).featurePolicy;
    });

    it("wcBindable に state として宣言され、専用の event を持つ（detail が値）", () => {
      const prop = PermissionCore.wcBindable.properties.find((p) => p.name === "unsupportedReason")!;
      expect(prop.event).toBe("wcs-permission:unsupported-reason-changed");
      expect(prop.semantics).toBe("state");
      expect(prop.getter).toBeUndefined();
      expect(PermissionCore.wcBindable.properties.map((p) => p.name)).toEqual([
        "state", "granted", "denied", "prompt", "unsupported", "unsupportedReason",
      ]);
    });

    it("Permissions API が無ければ no-permissions-api（query が関数でない場合も）", async () => {
      removePermissions();
      const core = new PermissionCore();
      await core.observe({ name: "geolocation" });
      expect(core.unsupportedReason).toBe("no-permissions-api");

      Object.defineProperty(navigator, "permissions", { value: {}, configurable: true, writable: true });
      const noQuery = new PermissionCore();
      await noQuery.observe({ name: "geolocation" });
      expect(noQuery.unsupportedReason).toBe("no-permissions-api");
    });

    it("ブラウザが名前を拒否したら unknown-name", async () => {
      installPermissions({ reject: true });
      const core = new PermissionCore();
      await core.observe({ name: "accelerometer" });
      expect(core.state).toBe("unsupported");
      expect(core.unsupportedReason).toBe("unknown-name");
    });

    it("name が空なら unknown-name", async () => {
      installPermissions({ state: "granted" });
      const core = new PermissionCore();
      await core.observe({ name: "" });
      expect(core.state).toBe("unsupported");
      expect(core.unsupportedReason).toBe("unknown-name");
    });

    it("理由の event は state の event より先に流れ、どちらの時点でも state と理由の両方が新しい値になっている", async () => {
      removePermissions();
      const core = new PermissionCore();
      const seen: Array<[string, unknown, string, string | null, boolean]> = [];
      core.addEventListener("wcs-permission:unsupported-reason-changed", (e) => {
        seen.push(["reason", (e as CustomEvent).detail, core.state, core.unsupportedReason, e.bubbles]);
      });
      core.addEventListener("wcs-permission:change", (e) => {
        seen.push(["state", (e as CustomEvent).detail, core.state, core.unsupportedReason, e.bubbles]);
      });

      await core.observe({ name: "geolocation" });

      expect(seen).toEqual([
        ["reason", "no-permissions-api", "unsupported", "no-permissions-api", true],
        ["state", "unsupported", "unsupported", "no-permissions-api", true],
      ]);
    });

    it("unsupported から抜けると理由は null に戻り、その event も state の event より先に流れる", async () => {
      const core = new PermissionCore();
      await core.observe({ name: "" });
      expect(core.unsupportedReason).toBe("unknown-name");
      const seen: Array<[string, unknown, string, string | null]> = [];
      core.addEventListener("wcs-permission:unsupported-reason-changed", (e) => {
        seen.push(["reason", (e as CustomEvent).detail, core.state, core.unsupportedReason]);
      });
      core.addEventListener("wcs-permission:change", (e) => {
        seen.push(["state", (e as CustomEvent).detail, core.state, core.unsupportedReason]);
      });

      installPermissions({ state: "granted" });
      await core.observe({ name: "geolocation" });

      expect(seen).toEqual([
        ["reason", null, "granted", null],
        ["state", "granted", "granted", null],
      ]);
    });

    it("unsupported のまま理由だけが変わると、理由の event だけが流れる", async () => {
      installPermissions({ state: "granted" });
      vi.stubGlobal("isSecureContext", true);
      (document as any).featurePolicy = { allowsFeature: (f: string) => f !== "camera" };
      const core = new PermissionCore();
      await core.observe({ name: "" });
      const reasons: unknown[] = [];
      const states: unknown[] = [];
      core.addEventListener("wcs-permission:unsupported-reason-changed", (e) => reasons.push((e as CustomEvent).detail));
      core.addEventListener("wcs-permission:change", (e) => states.push((e as CustomEvent).detail));

      await core.observe({ name: "camera" });

      expect(core.state).toBe("unsupported");
      expect(reasons).toEqual(["policy-blocked"]);
      expect(states).toEqual([]);
    });

    it("同じ理由のままなら event を流さない（同値ガード）", async () => {
      removePermissions();
      const core = new PermissionCore();
      const reasons: unknown[] = [];
      core.addEventListener("wcs-permission:unsupported-reason-changed", (e) => reasons.push((e as CustomEvent).detail));
      await core.observe({ name: "geolocation" });
      await core.observe({ name: "geolocation" });
      expect(reasons).toEqual(["no-permissions-api"]);
    });

    it("granted / denied / prompt の間の遷移では理由の event を流さない", async () => {
      const mock = installPermissions({ state: "prompt" });
      const core = new PermissionCore();
      const reasons: unknown[] = [];
      core.addEventListener("wcs-permission:unsupported-reason-changed", (e) => reasons.push((e as CustomEvent).detail));
      await core.observe({ name: "geolocation" });
      mock.statuses[0].change("granted");
      mock.statuses[0].change("denied");
      expect(reasons).toEqual([]);
      expect(core.unsupportedReason).toBeNull();
    });

    it("dispose で無効化された query の reject は理由を書かない", async () => {
      let rejectQuery!: (e: unknown) => void;
      const query = vi.fn(() => new Promise((_res, rej) => { rejectQuery = rej; }));
      Object.defineProperty(navigator, "permissions", { value: { query }, configurable: true, writable: true });
      const core = new PermissionCore();
      const ready = core.observe({ name: "geolocation" });
      core.dispose();
      rejectQuery(new TypeError("x"));
      await ready;
      expect(core.unsupportedReason).toBeNull();
    });

    it("target を渡すと、理由の event もそこへ流れる", async () => {
      removePermissions();
      const target = new EventTarget();
      const reasons: unknown[] = [];
      target.addEventListener("wcs-permission:unsupported-reason-changed", (e) => reasons.push((e as CustomEvent).detail));
      const core = new PermissionCore({ name: "geolocation" }, target);
      await core.ready;
      expect(reasons).toEqual(["no-permissions-api"]);
    });
  });

  describe("unsupported フォールバック", () => {
    it("navigator.permissions が無いと unsupported になる", async () => {
      removePermissions();
      const core = new PermissionCore();
      await core.observe({ name: "geolocation" });
      expect(core.state).toBe("unsupported");
      expect(core.unsupported).toBe(true);
    });

    it("query が無い（query が関数でない）と unsupported になる", async () => {
      Object.defineProperty(navigator, "permissions", {
        value: {},
        configurable: true,
        writable: true,
      });
      const core = new PermissionCore();
      await core.observe({ name: "geolocation" });
      expect(core.state).toBe("unsupported");
    });

    it("query が reject する名前は unsupported になる", async () => {
      installPermissions({ reject: true });
      const core = new PermissionCore();
      await core.observe({ name: "clipboard-read" });
      expect(core.state).toBe("unsupported");
    });

    it("name 未指定（空 name）は query せず unsupported に倒す", async () => {
      const mock = installPermissions({ state: "granted" });
      const core = new PermissionCore();
      await core.observe({ name: "" });
      expect(core.state).toBe("unsupported");
      expect(core.unsupported).toBe(true);
      // 失敗が約束された query は発行しない
      expect(mock.query).not.toHaveBeenCalled();
    });

    it("空 name で unsupported 後、dispose 無しで正常 name を observe すると再 query され state が反映される", async () => {
      // 空 name のガードは _permissionSubscribed を立てないので、後から正しい
      // descriptor を渡せば dispose 不要でそのまま購読を確立できる。
      const mock = installPermissions({ state: "granted" });
      const core = new PermissionCore();
      await core.observe({ name: "" });
      expect(core.state).toBe("unsupported");
      expect(mock.query).not.toHaveBeenCalled();

      await core.observe({ name: "geolocation" });
      expect(mock.query).toHaveBeenCalledTimes(1);
      expect(mock.descriptors[0]).toEqual({ name: "geolocation" });
      expect(core.state).toBe("granted");

      // 復帰後は live change も追従する（購読が正しく確立されている）
      mock.statuses[0].change("denied");
      expect(core.state).toBe("denied");
    });

    it("unsupported 環境で observe を2回呼ぶと query を都度試みるが dispatch は同値ガードで1回以下", async () => {
      // navigator.permissions 無し → unsupported（再購読フラグを立てないので再プローブする）
      removePermissions();
      const events: string[] = [];
      const core = new PermissionCore();
      core.addEventListener("wcs-permission:change", (e) => events.push((e as CustomEvent).detail));
      await core.observe({ name: "geolocation" });
      await core.observe({ name: "geolocation" });
      expect(core.state).toBe("unsupported");
      // 既定 prompt → unsupported の遷移は1回だけ。2回目は同値ガードで抑止される
      expect(events).toEqual(["unsupported"]);
    });
  });

  describe("descriptor の転送", () => {
    it("observe に渡した descriptor がそのまま query へ渡る", async () => {
      const mock = installPermissions();
      const core = new PermissionCore();
      await core.observe({ name: "push", userVisibleOnly: true });
      expect(mock.descriptors[0]).toEqual({ name: "push", userVisibleOnly: true });
    });
  });

  describe("dispose と再購読", () => {
    it("dispose 後は change を受けても publish しない", async () => {
      const mock = installPermissions({ state: "prompt" });
      const events: string[] = [];
      const core = new PermissionCore();
      core.addEventListener("wcs-permission:change", (e) => events.push((e as CustomEvent).detail));
      await core.observe({ name: "geolocation" });

      core.dispose();
      mock.statuses[0].change("granted");
      // change リスナーが外れているので state は変わらない
      expect(core.state).toBe("prompt");
      expect(events).toEqual([]);
    });

    it("dispose→observe で再購読し新しい status を追従する", async () => {
      const mock = installPermissions({ state: "prompt" });
      const core = new PermissionCore();
      await core.observe({ name: "geolocation" });
      core.dispose();
      await core.observe({ name: "geolocation" });
      expect(mock.query).toHaveBeenCalledTimes(2);

      mock.statuses[1].change("granted");
      expect(core.state).toBe("granted");
    });

    it("購読中の observe 再呼び出しは再 query しない（冪等）", async () => {
      const mock = installPermissions();
      const core = new PermissionCore();
      await core.observe({ name: "geolocation" });
      await core.observe({ name: "geolocation" });
      expect(mock.query).toHaveBeenCalledTimes(1);
    });

    it("購読中に別 descriptor で observe しても再 query しない（固定 descriptor）", async () => {
      const mock = installPermissions({ state: "granted" });
      const core = new PermissionCore();
      await core.observe({ name: "geolocation" });
      // 別の権限名で呼んでも、購読中なので再 query は発生しない
      await core.observe({ name: "camera" });
      expect(mock.query).toHaveBeenCalledTimes(1);
      expect(mock.descriptors).toEqual([{ name: "geolocation" }]);
      expect(core.state).toBe("granted");
      // dispose 後の observe で初めて新しい descriptor が反映される
      core.dispose();
      await core.observe({ name: "camera" });
      expect(mock.query).toHaveBeenCalledTimes(2);
      expect(mock.descriptors[1]).toEqual({ name: "camera" });
    });
  });

  describe("世代ガード（_permGen）", () => {
    it("dispose で無効化された in-flight query はリスナーを張らない", async () => {
      // query の解決を手動制御する
      const status = makePermissionStatus("granted");
      const addSpy = vi.spyOn(status, "addEventListener");
      let resolveQuery!: (s: typeof status) => void;
      const query = vi.fn(() => new Promise((res) => { resolveQuery = res as any; }));
      Object.defineProperty(navigator, "permissions", {
        value: { query }, configurable: true, writable: true,
      });

      const core = new PermissionCore();
      const ready = core.observe({ name: "geolocation" });
      // 解決前に dispose（世代を進める）
      core.dispose();
      resolveQuery(status);
      await ready;

      // stale 解決なので state は変わらず、change リスナーも張られない
      expect(core.state).toBe("prompt");
      expect(addSpy).not.toHaveBeenCalled();
    });

    it("dispose で無効化された in-flight query の reject も無視する", async () => {
      let rejectQuery!: (e: unknown) => void;
      const query = vi.fn(() => new Promise((_res, rej) => { rejectQuery = rej; }));
      Object.defineProperty(navigator, "permissions", {
        value: { query }, configurable: true, writable: true,
      });

      const events: string[] = [];
      const core = new PermissionCore();
      core.addEventListener("wcs-permission:change", (e) => events.push((e as CustomEvent).detail));
      const ready = core.observe({ name: "geolocation" });
      core.dispose();
      rejectQuery(new TypeError("x"));
      await ready;

      expect(core.state).toBe("prompt");
      expect(events).toEqual([]);
    });
  });

  describe("ターゲット指定", () => {
    it("target を渡すとそこへ change を dispatch する", async () => {
      installPermissions({ state: "granted" });
      const target = new EventTarget();
      const events: string[] = [];
      target.addEventListener("wcs-permission:change", (e) => events.push((e as CustomEvent).detail));
      const core = new PermissionCore({ name: "geolocation" }, target);
      await core.ready;
      expect(events).toEqual(["granted"]);
    });
  });

  describe("イベントの中のコマンド（issue #953）", () => {
    it("change の中の dispose は、ブラウザの change の受け手を残さない", async () => {
      const mock = installPermissions({ state: "granted" });
      const core = new PermissionCore({ name: "geolocation" });
      core.addEventListener("wcs-permission:change", () => core.dispose(), { once: true });
      await core.ready;
      mock.statuses[0].change("denied");
      expect(core.state).toBe("granted");
    });
  });
});
