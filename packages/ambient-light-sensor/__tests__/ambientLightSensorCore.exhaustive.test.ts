import { describe, expect, it } from "vitest";
import { exploreSensor, type SensorPlace } from "../../../test-support/io-patterns/sensor";
import { AmbientLightSensorCore } from "../src/core/AmbientLightSensorCore";

/**
 * AmbientLightSensorCore の全列挙（docs/formal-methods-study.md §10、issue #953）。到達できる状態が尽きるまで動かし、
 * 一手ごとに法則を確かめる。操作には「どのイベントの中で、どのコマンドを呼ぶか」を 1 つまで足す。
 * 法則と偽のセンサーは test-support/io-patterns/sensor.ts にある。
 */
const run = (Core: typeof AmbientLightSensorCore, place: SensorPlace, reentrant: boolean) =>
  exploreSensor({ prefix: "wcs-ambient-light-sensor:", api: "AmbientLightSensor", field: "illuminance", make: () => new Core() }, { place, reentrant });

/** 壊した版: errorInfo の知らせの中で変わっても、error を知らせる。 */
class TellsAnyway extends AmbientLightSensorCore {
  constructor() {
    super();
    const core = this as any;
    core._setError = (error: { error: string; message: string } | null): void => {
      if (core._error?.error === error?.error && core._error?.message === error?.message) return;
      core._error = error;
      core._commitErrorInfo(error && { code: error.error, phase: "execute", recoverable: true, message: error.message });
      this.dispatchEvent(new CustomEvent("wcs-ambient-light-sensor:error", { detail: error }));
    };
  }
}

describe("AmbientLightSensorCore の全列挙", () => {
  for (const place of ["sensor"] as const) for (const reentrant of [false, true]) {
    it(`${place === "sensor" ? "センサーのクラス" : "devicemotion"}、再入${reentrant ? "あり" : "なし"}: 状態が尽きるまで、どの法則も破れない`, async () => {
      const { states, closed, broken } = await run(AmbientLightSensorCore, place, reentrant);
      if (process.env.CORE_STATES) console.info(`AmbientLightSensorCore（${place}）: ${states} 状態、閉じた: ${closed}`);
      expect([...broken]).toEqual([]);
      expect(closed).toBe(true);
      expect(states).toBeGreaterThan(20);
    }, 60_000);
  }

  it("壊した版（errorInfo の知らせの中で変わっても、error を知らせる）は、最短の反例で落ちる", async () => {
    expect([...(await run(TellsAnyway, "sensor", true)).broken]).toEqual([["BindingsAgree", "fault → start{error-info-changed: start}"]]);
  }, 60_000);
});
