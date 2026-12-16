/**
 * The page's time: its timers, its `Date` and its `performance.now()`, on one clock. It goes as the real one
 * does, and can be put forward (`pass()`): the timers that come due run one after another, each with the clock at
 * its time — an hour of a 1-second timer is 3600 ticks, in a second or two — as Playwright's `runFor()` has it.
 *
 * Put on `globalThis` and on the window for as long as the page is there. What this package waits for itself goes
 * by Node's own (`node:timers`, `realNow()`): it must not stop, or jump, with the page's.
 */
import { clearTimeout as clearNodes, setImmediate, setTimeout as setNodes } from "node:timers";

const RealDate = Date;

/** The real time, whatever the page's is. */
export const realNow = Date.now.bind(Date);

/** A timer's delay is a 32-bit number, in a browser and here: a longer one is none. */
const delayOf = (ms: unknown): number => Math.max(0, Number(ms) | 0);

/** A timer set by a timer set by a timer …: from here on it waits 4 ms at least (HTML, "timer initialisation steps"). */
const NESTED = 5;
const NESTED_MS = 4;

interface Timer {
  readonly id: number;
  readonly run: () => void;
  /** The ms between two of an interval's, or `null`. */
  readonly every: number | null;
  /** When it is due, in the page's time. */
  at: number;
  /** Which of those due at the same time is first. */
  order: number;
  nesting: number;
  node: NodeJS.Timeout | undefined;
}

export interface PassOptions {
  /** Asked before the first timer, and after each: why to stop there, or `null`. */
  readonly stop: () => string | null;
  /** The longest this may take, in real ms. */
  readonly limit: number;
}

export interface Passed {
  /** How far the clock went, in ms. */
  readonly passed: number;
  /** What stopped it before its time: what `stop()` said, or `"limit"`. */
  readonly stopped?: string;
}

export interface PageClock {
  /** The page's time, in ms since 1970. */
  now(): number;
  /** How far the page's time is ahead of the real one, in ms. */
  ahead: number;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number | undefined): void;
  /** Puts the clock forward, and runs what comes due on the way. */
  pass(ms: number, options: PassOptions): Promise<Passed>;
  /** Drops the page's timers, and puts Node's own back. */
  restore(): void;
}

/** Gives the page its clock. `onThrown` hears what a timer's callback throws. */
export function installClock(window: object, onThrown: (error: unknown) => void): PageClock {
  const timers = new Map<number, Timer>();
  let ahead = 0;
  let lastId = 0;
  let lastOrder = 0;
  /** How deep the timer that runs is nested. */
  let nesting = 0;
  let isPassing = false;
  const now = (): number => realNow() + ahead;

  const arm = (timer: Timer, at: number): void => {
    timer.at = at;
    timer.order = ++lastOrder;
    if (!isPassing) timer.node = setNodes(run, at - now(), timer);
  };
  const waitOf = (timer: Pick<Timer, "nesting">, ms: number): number => (timer.nesting > NESTED ? Math.max(ms, NESTED_MS) : ms);
  function run(timer: Timer): void {
    const { at, every } = timer;
    nesting = timer.nesting;
    // (what the callback's promises set is nested too)
    setImmediate(() => { nesting = 0; });
    if (every === null) timers.delete(timer.id);
    else {
      timer.nesting++;
      const wait = waitOf(timer, every);
      // (one that was held up keeps to its beat, and does not make up for those it missed)
      arm(timer, wait === 0 ? now() : at + wait * (Math.floor(Math.max(0, now() - at) / wait) + 1));
    }
    try {
      timer.run();
    } catch (error) {
      onThrown(error);
    }
  }
  const set = (isInterval: boolean) => (callback: unknown, ms?: unknown, ...args: unknown[]): number => {
    if (typeof callback !== "function") throw new TypeError(`A timer's callback must be a function; got ${typeof callback}.`);
    const id = ++lastId;
    const delay = delayOf(ms);
    const timer: Timer = {
      id, at: 0, order: 0, nesting: nesting + 1, node: undefined,
      every: isInterval ? delay : null,
      run: () => { Reflect.apply(callback, window, args); },
    };
    timers.set(id, timer);
    arm(timer, now() + waitOf(timer, delay));
    return id;
  };
  const clear = (id?: unknown): void => {
    const timer = timers.get(Number(id));
    if (timer === undefined) return;
    timers.delete(timer.id);
    clearNodes(timer.node);
  };

  const PageDate = new Proxy(RealDate, {
    apply: () => new RealDate(now()).toString(),
    construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget) as object,
  });
  const names: Record<string, unknown> = { setTimeout: set(false), clearTimeout: clear, setInterval: set(true), clearInterval: clear, Date: PageDate };
  const undo: (() => void)[] = [];
  const put = (object: object, name: string, value: unknown): void => {
    const before = Object.getOwnPropertyDescriptor(object, name);
    Object.defineProperty(object, name, { configurable: true, enumerable: before?.enumerable ?? false, writable: true, value });
    undo.push(() => {
      if (before === undefined) Reflect.deleteProperty(object, name);
      else Object.defineProperty(object, name, before);
    });
  };
  for (const [name, value] of Object.entries(names)) {
    put(globalThis, name, value);
    put(window, name, value);
  }
  put(RealDate, "now", now);
  put(RealDate.prototype, "constructor", PageDate);
  const realPerformance = performance.now.bind(performance);
  put(performance, "now", () => realPerformance() + ahead);

  /** The timer that is due next, up to a time. */
  const nextBy = (to: number): Timer | undefined => {
    let next: Timer | undefined;
    for (const timer of timers.values()) {
      if (timer.at <= to && (next === undefined || timer.at < next.at || (timer.at === next.at && timer.order < next.order))) next = timer;
    }
    return next;
  };

  return {
    now,
    get ahead() {
      return ahead;
    },
    set ahead(ms) {
      ahead = ms;
    },
    setTimeout: set(false),
    clearTimeout: clear,

    async pass(ms, { stop, limit }) {
      const from = now();
      const to = from + ms;
      const started = realNow();
      // (it may have a reason before the first one)
      let stopped = stop();
      isPassing = true;
      for (const { node } of timers.values()) clearNodes(node);
      try {
        for (let timer = nextBy(to); timer !== undefined && stopped === null; timer = nextBy(to)) {
          ahead += Math.max(0, timer.at - now());
          run(timer);
          // (two turns: what it set off, and what that did)
          for (let i = 0; i < 2; i++) await new Promise<void>((done) => { setImmediate(done); });
          stopped = stop() ?? (realNow() - started > limit ? "limit" : null);
        }
        if (stopped === null) ahead += Math.max(0, to - now());
      } finally {
        isPassing = false;
        for (const timer of timers.values()) timer.node = setNodes(run, timer.at - now(), timer);
      }
      return { passed: now() - from, ...(stopped === null ? {} : { stopped }) };
    },

    restore() {
      for (const { node } of timers.values()) clearNodes(node);
      timers.clear();
      for (const one of undo.reverse()) one();
    },
  };
}
