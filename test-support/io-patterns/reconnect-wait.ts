import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `<wcs-ws>` と `<wcs-sse>` の Core が共有する再接続の待ち（io-core/reconnect-wait.ts、issue #856）の試験。
 * 各パッケージの試験から、自分の Core の作り方を渡して呼ぶ。
 */
export interface Reconnecting {
  /** 開いた接続の数（やり直しも数える）。 */
  attempts(): number;
  /** 今の接続が開く。 */
  open(): void;
  /** 今の接続が失われる（自動で再接続する失い方で）。 */
  lose(): void;
  close(): void;
}
export interface WaitOptions {
  reconnectInterval?: number;
  reconnectJitter?: number;
  reconnectBackoff?: number;
  maxReconnectInterval?: number;
  maxReconnects?: number;
}

export function describeReconnectWait(connect: (options: WaitOptions) => Reconnecting): void {
  describe("再接続の backoff（reconnectBackoff / maxReconnectInterval、5.1 — #856）", () => {
    let at: Reconnecting;
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => {
      at.close();
      expect(vi.getTimerCount()).toBe(0);
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    /** 失ってから、次の接続を試すまでの ms。 */
    const wait = (): number => {
      const before = at.attempts();
      at.lose();
      let ms = 0;
      while (at.attempts() === before && ms < 60_000) { vi.advanceTimersByTime(10); ms += 10; }
      return ms;
    };
    const steady = { reconnectInterval: 1000, reconnectJitter: 0 };

    it("既定は毎回同じ間隔のまま", () => {
      at = connect(steady);
      expect([wait(), wait(), wait()]).toEqual([1000, 1000, 1000]);
    });

    it("n 回目の待ちは reconnectInterval × backoff^n、上限は maxReconnectInterval。開いたら始めから", () => {
      at = connect({ ...steady, reconnectBackoff: 2, maxReconnectInterval: 5000 });
      expect([wait(), wait(), wait(), wait(), wait()]).toEqual([1000, 2000, 4000, 5000, 5000]);
      at.open();
      expect([wait(), wait()]).toEqual([1000, 2000]);
    });

    it("揺らぎは上限を掛けた後の待ちに掛かる: 上限で並んだ接続も散る", () => {
      const random = vi.spyOn(Math, "random").mockReturnValue(0.75);
      at = connect({ reconnectInterval: 1000, reconnectBackoff: 10, maxReconnectInterval: 2000 });
      expect([wait(), wait()]).toEqual([1250, 2500]);
      random.mockReturnValue(0);
      expect(wait()).toBe(1000);
    });

    it("1 より小さい倍率・NaN は 1、0 以下の上限・NaN は上限なし", () => {
      for (const reconnectBackoff of [0.5, 0, -1, Number.NaN]) {
        at = connect({ ...steady, reconnectBackoff });
        expect([wait(), wait()]).toEqual([1000, 1000]);
        at.close();
      }
      for (const maxReconnectInterval of [0, -1, Number.NaN]) {
        at = connect({ ...steady, reconnectBackoff: 3, maxReconnectInterval });
        expect([wait(), wait()]).toEqual([1000, 3000]);
        at.close();
      }
    });

    it("backoff の間は、online とタブがまた表示されたことで、待たずにつなぎ直し、間隔も始めから", () => {
      const seen = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      const wakes = [() => window.dispatchEvent(new Event("online")), () => document.dispatchEvent(new Event("visibilitychange"))];
      for (const wake of wakes) {
        at = connect({ ...steady, reconnectBackoff: 10 });
        wait();
        at.lose();
        vi.advanceTimersByTime(2000); // 10 秒の待ちの途中
        const before = at.attempts();
        wake();
        expect(at.attempts()).toBe(before + 1);
        wake(); // もう待っていない
        expect(at.attempts()).toBe(before + 1);
        expect(wait()).toBe(1000);
        at.close();
      }
      // 隠れたとき・まだ繋がっていないときは何もしない
      at = connect({ ...steady, reconnectBackoff: 10 });
      at.lose();
      const before = at.attempts();
      seen.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      seen.mockReturnValue("visible");
      const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      document.dispatchEvent(new Event("visibilitychange"));
      expect(at.attempts()).toBe(before);
      onLine.mockRestore();
    });

    it("固定の間隔では、online も表示も待ちを変えない（5.0 と同じ）", () => {
      at = connect(steady);
      at.lose();
      const before = at.attempts();
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
      expect(at.attempts()).toBe(before);
    });

    it("起こされた試行も maxReconnects に数える。閉じた後は起きない", () => {
      at = connect({ ...steady, reconnectBackoff: 2, maxReconnects: 1 });
      at.lose();
      window.dispatchEvent(new Event("online"));
      const after = at.attempts();
      at.lose();
      window.dispatchEvent(new Event("online"));
      expect(at.attempts()).toBe(after);
      at.close();
      at = connect({ ...steady, reconnectBackoff: 2 });
      at.lose();
      at.close();
      const closed = at.attempts();
      window.dispatchEvent(new Event("online"));
      expect(at.attempts()).toBe(closed);
    });
  });
}
