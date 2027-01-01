/**
 * An app's own functions as a Core the hub can keep a path with (`static stores` / `static tables`, docs/remote-state-design.md §5).
 * They get the room's name after what they are about, then a signal that says when they are not waited for any more, and need no class, no event and no table of ours.
 */
import { Refusal, type Query, type RowChanges, type StateHub } from "@wcstack/state/hub";
import type { Answer } from "./access";

/** A value, or a list without `$listKeys`: loaded and saved whole. `room` is null with `room: false`. */
export interface ValueStore {
  load(room: any, signal: AbortSignal): Answer<unknown>;
  save(value: any, room: any, signal: AbortSignal): unknown;
}
/** A list with `$listKeys`: loaded whole, saved row by row. */
export interface RowStore {
  load(room: any, signal: AbortSignal): Answer<any[]>;
  save(changes: RowChanges, room: any, signal: AbortSignal): unknown;
}
/** A list of `$remote.windows`: only the rows somebody asks for are read. */
export interface TableStore {
  find(query: Query, total: boolean, room: any, signal: AbortSignal): Answer<{ rows: any[]; total: number | null }>;
  get(keys: (string | number)[], room: any, signal: AbortSignal): Answer<any[]>;
  save(changes: RowChanges, room: any, signal: AbortSignal): unknown;
}
export type Store = ValueStore | RowStore | TableStore;

/** For a store to throw: the change is not taken, and whoever asked for it is told why. */
export const refuse = (reason: string): Error => new Refusal(reason);
/** ... : what is kept is not as it was read. The change is done again on top of what is there. */
export const stale = (): Error => Object.assign(new Error("stale"), { stale: true });

const declare = (name: string): object => ({ protocol: "wc-bindable", version: 1, properties: [{ name, event: `wcs-sync:${name}` }] });
/** A store that did not answer in time (`reason` is what the page is told). */
const silent = (): Error => Object.assign(new Error("a store did not answer in time"), { reason: "no answer" });
/** After a store could not be read again: how long until the next try. */
const AGAIN = 1000;

/** One path of one room. */
export abstract class Kept extends EventTarget {
  /** One thing after another: what was read before a save does not come after it. */
  private turn: Promise<unknown> = Promise.resolve();
  private closed = false;
  constructor(
    protected readonly room: string | null,
    private readonly patience: number,
  ) {
    super();
  }
  abstract load(): Promise<unknown>;
  abstract changed(): Promise<void>;
  close(): void {
    this.closed = true;
  }
  protected next<R>(fn: () => Answer<R>): Promise<R> {
    const p = this.turn.then(fn);
    this.turn = p.catch(() => {});
    return p;
  }
  protected say(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(`wcs-sync:${name}`, { detail }));
  }
  /** What the app's function answers, or a throw when it takes too long. One that answers at once is not made to wait. */
  protected within<R>(fn: (signal: AbortSignal) => Answer<R>, late?: (answer: Promise<R>) => void): Answer<R> {
    const stop = new AbortController(),
      r = fn(stop.signal);
    if (typeof (r as any)?.then !== "function") return r;
    return new Promise<R>((ok, no) => {
      const timer = setTimeout(() => {
        const e = silent();
        no(e);
        late?.(r as Promise<R>);
        stop.abort(e);
      }, this.patience);
      (r as Promise<R>).then(ok, no).finally(() => clearTimeout(timer));
    });
  }
  /** A save that did not answer may have been done, or may still be: what is there is read again, now and when it answers after all. */
  protected readonly doubt = (answer: Promise<unknown>): void => {
    this.reread();
    answer.then(
      () => this.reread(),
      () => {},
    );
  };
  protected reread(): void {
    if (this.closed) return;
    this.changed().catch((e) => {
      console.error(e);
      const timer: any = setTimeout(() => this.reread(), AGAIN);
      timer.unref?.();
    });
  }
}
/** What is loaded whole: a value, or the rows of a list. */
abstract class Loaded<V> extends Kept {
  /** Nobody knows what is there: a save did not answer, and it was not read again yet. */
  private unsure = false;
  protected abstract readonly name: string;
  protected abstract had: V;
  protected abstract readonly own: { load(room: any, signal: AbortSignal): Answer<V> };
  private readonly read = async (): Promise<V> => {
    this.had = await this.within((signal) => this.own.load(this.room, signal));
    this.unsure = false;
    return this.had;
  };
  load(): Promise<V> {
    return this.next(this.read);
  }
  changed(): Promise<void> {
    return this.next(async () => this.say(this.name, await this.read()));
  }
  protected put(save: (signal: AbortSignal) => unknown, done: () => V): Promise<void> {
    const guessed = this.unsure;
    return this.next(async () => {
      // (nothing is written over what nobody has seen: read by now, the change is done on top of it)
      if (this.unsure) throw silent();
      if (guessed) throw Object.assign(stale(), { value: this.had });
      try {
        await this.within(save, (answer) => {
          this.unsure = true;
          this.doubt(answer);
        });
      } catch (e: any) {
        if (e?.stale !== true) throw e;
        throw Object.assign(stale(), { value: await this.read() });
      }
      this.had = done();
    });
  }
}
class Whole extends Loaded<unknown> {
  static wcBindable = declare("value");
  static stores = { value: "save" };
  protected readonly name = "value";
  protected had: unknown;
  constructor(
    protected readonly own: ValueStore,
    room: string | null,
    patience: number,
  ) {
    super(room, patience);
  }
  get value(): unknown {
    return this.had;
  }
  save(value: unknown): Promise<void> {
    return this.put(
      (signal) => this.own.save(value, this.room, signal),
      () => value,
    );
  }
}
class Rows extends Loaded<any[]> {
  static wcBindable = declare("rows");
  static tables = { rows: { save: "save", ordered: true } };
  protected readonly name = "rows";
  protected had: any[] = [];
  constructor(
    protected readonly own: RowStore,
    room: string | null,
    patience: number,
    private readonly key: string,
  ) {
    super(room, patience);
  }
  get rows(): any[] {
    return this.had;
  }
  save(changes: RowChanges): Promise<void> {
    return this.put(
      (signal) => this.own.save(changes, this.room, signal),
      () => {
        const by = new Map(this.had.map((r) => [r[this.key], r]));
        for (const { key } of changes.del) by.delete(key);
        for (const { row } of changes.put) by.set(row[this.key], row);
        return [...by.values()];
      },
    );
  }
}
/** (nothing of it is held here, so there is nothing to keep in order) */
class Table extends Kept {
  static wcBindable = declare("rows");
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  constructor(
    private readonly own: TableStore,
    room: string | null,
    patience: number,
  ) {
    super(room, patience);
  }
  async load(): Promise<void> {}
  async changed(): Promise<void> {
    this.say("rows");
  }
  find(query: Query, total: boolean): unknown {
    return this.within((signal) => this.own.find(query, total, this.room, signal));
  }
  get(keys: (string | number)[]): unknown {
    return this.within((signal) => this.own.get(keys, this.room, signal));
  }
  save(changes: RowChanges): unknown {
    return this.within((signal) => this.own.save(changes, this.room, signal), this.doubt);
  }
}

interface Keeper {
  path: string;
  make(room: string | null, patience: number): Kept;
  bind(hub: StateHub, core: Kept): void;
}
/** What keeps `path`: by what the state says it is. */
export function keeperOf(path: string, store: any, table: boolean, key: string | undefined): Keeper {
  for (const f of table ? ["find", "get", "save"] : ["load", "save"])
    if (typeof store?.[f] !== "function") throw new Error(`stores: "${path}" needs ${f}()`);
  const map = { [table || key ? "rows" : "value"]: path };
  return {
    path,
    make: (room, patience) =>
      table ? new Table(store, room, patience) : key ? new Rows(store, room, patience, key) : new Whole(store, room, patience),
    bind: (hub, core) => void hub.bind(core, map),
  };
}
