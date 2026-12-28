// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /io-core/sensor-lifecycle.ts by scripts/sync-io-core.mjs.
// Run `node scripts/sync-io-core.mjs` after editing the source.
// ===========================================================================

export type SensorLike = EventTarget & { start(): void; stop(): void };

export interface SensorErrorDetail {
  error: string;
  message: string;
}

export interface SensorLifecycleOptions {
  readonly globalName: string;
  readonly onReading: (target: EventTarget) => void;
  readonly onError: (detail: SensorErrorDetail) => void;
}

/**
 * Shared Generic Sensor API lifecycle controller (`Accelerometer`, `Gyroscope`,
 * `Magnetometer`, `AmbientLightSensor`). Encapsulates call-time constructor lookup,
 * idempotent start/stop, never-throw try/catch guards, and error-event teardown.
 */
export class SensorController {
  private _sensor: SensorLike | null = null;
  private readonly _options: SensorLifecycleOptions;

  constructor(options: SensorLifecycleOptions) {
    this._options = options;
  }

  get active(): boolean {
    return this._sensor !== null;
  }

  start(frequency?: number): void {
    const sensor = this._createSensor(frequency);
    if (!sensor) return;
    sensor.addEventListener("reading", this._onReading as EventListener);
    sensor.addEventListener("error", this._onError as EventListener);
    this._sensor = sensor;
    try {
      sensor.start();
    } catch (e: any) {
      this._teardownSensor(sensor);
      this._options.onError({ error: e?.name ?? "error", message: e?.message ?? String(e) });
    }
  }

  stop(): void {
    if (!this._sensor) return;
    const sensor = this._sensor;
    try {
      sensor.stop();
    } catch {
      // Never-throw defensive guard; teardown still runs below.
    }
    this._teardownSensor(sensor);
  }

  private _teardownSensor(sensor: SensorLike): void {
    sensor.removeEventListener("reading", this._onReading as EventListener);
    sensor.removeEventListener("error", this._onError as EventListener);
    if (this._sensor === sensor) this._sensor = null;
  }

  private _createSensor(frequency?: number): SensorLike | null {
    const { globalName } = this._options;
    const Ctor = (globalThis as Record<string, any>)[globalName];
    if (typeof Ctor !== "function") {
      this._options.onError({ error: "unsupported", message: `${globalName} is not supported` });
      return null;
    }
    try {
      return new Ctor(frequency !== undefined ? { frequency } : undefined);
    } catch (e: any) {
      this._options.onError({ error: e?.name ?? "error", message: e?.message ?? String(e) });
      return null;
    }
  }

  private _onReading = (event: Event): void => {
    this._options.onReading(event.target as EventTarget);
  };

  private _onError = (event: Event): void => {
    const err = (event as any).error as { name?: string; message?: string } | undefined;
    this._teardownSensor(this._sensor!);
    this._options.onError({ error: err?.name ?? "error", message: err?.message ?? "Sensor error" });
  };
}
