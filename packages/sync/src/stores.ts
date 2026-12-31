/**
 * An app's own functions as a Core the hub can keep a path with (`static stores` / `static tables`, docs/remote-state-design.md §5).
 * They get the room's name first or last, and need no class, no event and no table of ours.
 */
import { Refusal, type Query, type RowChanges, type StateHub } from "@wcstack/state/hub";
import type { Answer } from "./access";

/** A value, or a list without `$listKeys`: loaded and saved whole. `room` is null with `room: false`. */
export interface ValueStore {
  load(room: any): Answer<unknown>;
  save(value: any, room: any): unknown;
}
/** A list with `$listKeys`: loaded whole, saved row by row. */
export interface RowStore {
  load(room: any): Answer<any[]>;
  save(changes: RowChanges, room: any): unknown;
}
/** A list of `$remote.windows`: only the rows somebody asks for are read. */
export interface TableStore {
  find(query: Query, total: boolean, room: any): Answer<{ rows: any[]; total: number | null }>;
  get(keys: (string | number)[], room: any): Answer<any[]>;
  save(changes: RowChanges, room: any): unknown;
}
export type Store = ValueStore | RowStore | TableStore;

/** For a store to throw: the change is not taken, and whoever asked for it is told why. */
export const refuse = (reason: string): Error => new Refusal(reason);
/** ... : what is kept is not as it was read. The change is done again on top of what is there. */
export const stale = (): Error => Object.assign(new Error("stale"), { stale: true });

const declare = (name: string): object => ({ protocol: "wc-bindable", version: 1, properties: [{ name, event: `wcs-sync:${name}` }] });
/** One path of one room. */
export abstract class Kept extends EventTarget {
  /** One thing after another: what was read before a save does not come after it. */
  private turn: Promise<unknown> = Promise.resolve();
  protected next<R>(fn: () => Answer<R>): Promise<R> {
    const p = this.turn.then(fn);
    this.turn = p.catch(() => {});
    return p;
  }
  abstract load(): Promise<unknown>;
  abstract changed(): Promise<void>;
  protected say(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(`wcs-sync:${name}`, { detail }));
  }
}
/** Saves, and when the store says that it is stale, says with it what is there. */
async function saving(save: () => unknown, reload: () => Promise<unknown>): Promise<void> {
  try {
    await save();
  } catch (e: any) {
    if (e?.stale !== true) throw e;
    throw Object.assign(stale(), { value: await reload() });
  }
}
class Whole extends Kept {
  static wcBindable = declare("value");
  static stores = { value: "save" };
  value: unknown;
  constructor(
    private readonly own: ValueStore,
    private readonly room: string | null,
  ) {
    super();
  }
  private readonly read = async (): Promise<unknown> => (this.value = await this.own.load(this.room));
  load(): Promise<unknown> {
    return this.next(this.read);
  }
  changed(): Promise<void> {
    return this.next(async () => this.say("value", await this.read()));
  }
  save(value: unknown): Promise<void> {
    return this.next(async () => {
      await saving(() => this.own.save(value, this.room), this.read);
      this.value = value;
    });
  }
}
class Rows extends Kept {
  static wcBindable = declare("rows");
  static tables = { rows: { save: "save", ordered: true } };
  rows: any[] = [];
  constructor(
    private readonly own: RowStore,
    private readonly room: string | null,
    private readonly key: string,
  ) {
    super();
  }
  private readonly read = async (): Promise<any[]> => (this.rows = await this.own.load(this.room));
  load(): Promise<any[]> {
    return this.next(this.read);
  }
  changed(): Promise<void> {
    return this.next(async () => this.say("rows", await this.read()));
  }
  save(changes: RowChanges): Promise<void> {
    return this.next(async () => {
      await saving(() => this.own.save(changes, this.room), this.read);
      const by = new Map(this.rows.map((r) => [r[this.key], r]));
      for (const { key } of changes.del) by.delete(key);
      for (const { row } of changes.put) by.set(row[this.key], row);
      this.rows = [...by.values()];
    });
  }
}
/** (nothing of it is held here, so there is nothing to keep in order) */
class Table extends Kept {
  static wcBindable = declare("rows");
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  constructor(
    private readonly own: TableStore,
    private readonly room: string | null,
  ) {
    super();
  }
  async load(): Promise<void> {}
  async changed(): Promise<void> {
    this.say("rows");
  }
  find(query: Query, total: boolean): unknown {
    return this.own.find(query, total, this.room);
  }
  get(keys: (string | number)[]): unknown {
    return this.own.get(keys, this.room);
  }
  save(changes: RowChanges): unknown {
    return this.own.save(changes, this.room);
  }
}

interface Keeper {
  path: string;
  make(room: string | null): Kept;
  bind(hub: StateHub, core: Kept): void;
}
/** What keeps `path`: by what the state says it is. */
export function keeperOf(path: string, store: any, table: boolean, key: string | undefined): Keeper {
  for (const f of table ? ["find", "get", "save"] : ["load", "save"])
    if (typeof store?.[f] !== "function") throw new Error(`stores: "${path}" needs ${f}()`);
  const map = { [table || key ? "rows" : "value"]: path };
  return {
    path,
    make: (room) => (table ? new Table(store, room) : key ? new Rows(store, room, key) : new Whole(store, room)),
    bind: (hub, core) => void hub.bind(core, map),
  };
}
