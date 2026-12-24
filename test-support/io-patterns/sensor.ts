import { vi } from "vitest";
import type { Explored } from "./explore";
import { exploreOneResource, type OneResource } from "./one-resource";

/**
 * Generic Sensor の 4 つの Core（accelerometer・gyroscope・magnetometer・ambient-light-sensor）の全列挙。
 *
 * 環境は二つ。「sensor」は、センサーのクラスのあるブラウザ。「motion」は iOS の Safari で、クラスは無く、
 * `devicemotion` と、タップの中でだけ聞ける `DeviceMotionEvent.requestPermission()` がある。
 */
export type SensorPlace = "sensor" | "motion";
interface SensorCore extends EventTarget {
  readonly error: { readonly error: string } | null;
  start(frequency?: number): void;
  stop(): void;
  dispose(): void;
  requestPermission?(): Promise<unknown>;
  readonly permissionState?: string;
}
export interface SensorConfig {
  readonly prefix: string;
  /** グローバルにあるクラスの名前（"Accelerometer" など）。 */
  readonly api: string;
  /** 読み取った値の 1 つ目。wcs-*:reading が運ぶ。 */
  readonly field: string;
  make(): SensorCore;
}
/** 付いている受け手を数える EventTarget。 */
export class Counted extends EventTarget {
  readonly listeners = new Set<string>();
  readonly #ids = new Map<unknown, number>();
  #id(type: string, listener: unknown): string {
    if (!this.#ids.has(listener)) this.#ids.set(listener, this.#ids.size);
    return `${type}#${this.#ids.get(listener)}`;
  }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void { this.listeners.add(this.#id(args[0], args[1])); super.addEventListener(...args); }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void { this.listeners.delete(this.#id(args[0], args[1])); super.removeEventListener(...args); }
}
interface World {
  readonly core: SensorCore;
  readonly sensors: (Counted & { active: boolean })[];
  readonly window: Counted;
  readonly asks: { resolve(answer: string): void; reject(error: Error): void }[];
  /** 次の start() から順に、こう失敗する。 */
  next: string[];
  /** ゴースト: 動いているべきか、最後に読んだ値、最後の失敗、ブラウザの答え。 */
  wanted: boolean;
  value: number | null;
  failure: string | null;
  answer: string;
}

export async function exploreSensor(sensor: SensorConfig, { reentrant, place }: { reentrant: boolean; place: SensorPlace }): Promise<Explored> {
  let world!: World;
  class Sensor extends Counted {
    active = false;
    constructor() {
      super();
      if (world.next[0] === "SecurityError") { world.next.shift(); throw new DOMException("refused", "SecurityError"); }
      world.sensors.push(this);
    }
    get [sensor.field]() { return world.value; }
    start(): void {
      if (world.next[0] !== undefined) throw new DOMException("no sensor", world.next.shift());
      this.active = true;
    }
    stop(): void { this.active = false; }
  }
  const asking = (w: World): boolean => typeof w.core.requestPermission === "function";
  const read = (w: World): number => { w.value = w.value === 1 ? 2 : 1; return w.value; };
  const live = (w: World) => w.sensors.filter(({ active }) => active);
  const config: OneResource<World> = {
    prefix: sensor.prefix,
    outputs: {
      "reading": [[sensor.field, (d) => d[sensor.field]]],
      "error": [["error", (d) => d]],
      "error-info-changed": [["errorInfo", (d) => d]],
      ...(sensor.make().requestPermission && { "permission-changed": [["permissionState", (d) => d]] }),
    },
    make: () => ({ core: sensor.make(), sensors: [], window: new Counted(), asks: [], next: [], wanted: false, value: null, failure: null, answer: "unknown" }),
    commands: {
      start: (w) => {
        if (!w.wanted) {
          const [failure] = place === "sensor" ? w.next : [];
          if (failure === undefined) w.wanted = true; else w.failure = failure;
        }
        w.core.start();
      },
      stop: (w) => { w.wanted = false; w.core.stop(); },
      dispose: (w) => { w.wanted = false; w.core.dispose(); },
      ask: (w) => {
        // クラスのあるブラウザは、聞くものが無いので、その場で「granted」になる
        if (place === "sensor") { w.failure = null; w.answer = "granted"; }
        void w.core.requestPermission!();
      },
    },
    refuses: (w, command) => command === "ask" && (!asking(w) || w.asks.length >= 2),
    happens: (w) => ({
      ...(place === "sensor" && w.next.length === 0 && { fault: () => { w.next = ["SecurityError", "NotReadableError"]; } }),
      ...(live(w).length > 0 && {
        read: () => { read(w); for (const each of live(w)) each.dispatchEvent(new Event("reading")); },
        fail: () => {
          w.wanted = false;
          w.failure = "NotReadableError";
          const [each] = live(w);
          each!.active = false;
          each!.dispatchEvent(Object.assign(new Event("error"), { error: new DOMException("no sensor", "NotReadableError") }));
        },
      }),
      ...(place === "motion" && {
        move: () => {
          const v = w.wanted ? read(w) : 0;
          w.window.dispatchEvent(Object.assign(new Event("devicemotion"), { accelerationIncludingGravity: { x: v, y: 0, z: 0 }, rotationRate: { alpha: 0, beta: v * 180 / Math.PI, gamma: 0 } }));
        },
      }),
      ...(w.asks.length > 0 && {
        grant: () => { w.failure = null; w.answer = "granted"; w.asks.shift()!.resolve("granted"); },
        deny: () => { w.failure = null; w.answer = "denied"; w.asks.shift()!.resolve("denied"); },
        noTap: () => { w.failure = "NotAllowedError"; w.asks.shift()!.reject(new DOMException("not in a tap", "NotAllowedError")); },
      }),
    }),
    key: (w) => [live(w).length, w.sensors.reduce((n, { listeners }) => n + listeners.size, 0), [...w.window.listeners].length, w.asks.length, w.next, w.wanted, w.value, (w.core as any)[sensor.field], w.core.error?.error, w.failure, w.core.permissionState, w.answer],
    now: (w) => ({
      OneSensor: live(w).length === (place === "sensor" && w.wanted ? 1 : 0),
      ListensOnce: w.sensors.reduce((n, { listeners }) => n + listeners.size, 0) === (place === "sensor" && w.wanted ? 2 : 0) && w.window.listeners.size === (place === "motion" && w.wanted ? 1 : 0),
      ReadingIsLast: (w.core as any)[sensor.field] === w.value,
      LastArrivalWins: (w.core.error?.error ?? null) === w.failure,
      PermissionIsTheAnswer: !asking(w) || w.core.permissionState === w.answer,
    }),
    quiet: () => {},
    then: () => ({}),
  };
  vi.stubGlobal(sensor.api, place === "sensor" ? Sensor : undefined);
  vi.stubGlobal("DeviceMotionEvent", place === "motion"
    ? class { static requestPermission = (): Promise<string> => new Promise((resolve, reject) => { world.asks.push({ resolve, reject }); }); }
    : undefined);
  vi.stubGlobal("window", new Proxy({}, { get: (_, name) => { const value = (world.window as any)[name]; return typeof value === "function" ? value.bind(world.window) : value; } }));
  try {
    return await exploreOneResource(config, { reentrant, onWorld: (w) => { world = w; } });
  } finally {
    vi.unstubAllGlobals();
  }
}
