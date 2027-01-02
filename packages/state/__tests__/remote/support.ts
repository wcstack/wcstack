/** The two sides of `$remote` in one process: pages (engines with the add-on), a hub, and a network between them. */
import { vi } from "vitest";
import { copyState } from "../../src/copy";
import { Engine } from "../../src/engine";
import { hooks, installFeatures } from "../../src/hooks";
import { DirtyStrategy } from "../../src/strategy/dirty";
import { listKeys } from "../../src/features/list-keys";
import { recursion } from "../../src/features/recursion";
import { temporal } from "../../src/features/temporal";
import { scriptGuard } from "../../src/features/script-guard";
import { scopes } from "../../src/features/scopes";
import { claimVolume, rootEngineCreated } from "../../src/scopes/volume";
import type { Claimed } from "../../src/hooks";
import { installRemote, remote } from "../../src/features/remote";

export const J = JSON.stringify;
export const nap = (ms = 0): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
export const until = async (f: () => unknown, n = 200): Promise<boolean> => {
  for (let i = 0; i < n; i++) {
    if (await f()) return true;
    await nap(5);
  }
  return false;
};
/** The message something throws or rejects with; null: it does not. */
export const fails = async (f: () => unknown): Promise<string | null> => {
  try {
    await f();
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};
/** What `console.error` is given, as text. */
export const quiet = (): string[] => {
  const said: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...a) => void said.push(a.map((x) => x?.message ?? String(x)).join(" ")));
  return said;
};
/** Random numbers from a seed (mulberry32). */
export const random = (seed: number): ((n: number) => number) => (n) => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
};

/** The network: `hub` is the server, `lag()` ms for each message, and a link can be cut with what is on its way. */
export const wire = {
  hub: null as any,
  user: { id: "u" } as any,
  links: [] as { over: boolean; cut(code?: number): void }[],
  lag: (): number => 0,
};
export function connectWire(): void {
  installRemote((_url, _declaration, onPatch, onClose) => {
    const s = wire.hub.session(wire.user);
    const waits = new Set<(e: Error) => void>();
    const link = {
      over: false,
      cut(code = 1006) {
        if (link.over) return;
        link.over = true;
        s.close();
        for (const no of waits) no(new Error("closed"));
        setTimeout(() => onClose(code));
      },
    };
    let up: Promise<unknown> = Promise.resolve();
    let down: Promise<unknown> = Promise.resolve();
    const back = (f: () => void): void => {
      down = down.then(() => nap(wire.lag())).then(() => void (link.over || f()));
    };
    s.addEventListener("wcs-state:patch", (e: any) => {
      const t = J(e.detail);
      back(() => onPatch(JSON.parse(t)));
    });
    s.addEventListener("wcs-state:closed", () => link.cut(4401));
    wire.links.push(link);
    return {
      close: () => {
        link.over = true;
        s.close();
      },
      invoke: (name, ...args) =>
        new Promise((yes, no) => {
          waits.add(no);
          const t = J(args);
          const end = (f: () => void): void => back(() => { waits.delete(no); f(); });
          up = up.then(() => nap(wire.lag())).then(() => {
            if (link.over) return;
            Promise.resolve().then(() => s[name](...JSON.parse(t))).then(
              (v) => { const j = J(v ?? null); end(() => yes(JSON.parse(j))); },
              (e) => end(() => no(new Error(e.message))),
            );
          });
        }),
    };
  });
}

/** Where `page` puts a state: at the root, or as a volume mounted there (client.volume.test.ts). */
export const place = { mount: null as string | null };
/** `<wcs-state mount>` on a root node of its own, without the element: its state grafts when the root's engine is made. */
export function volume(root: Node, mount: string, state: any, more: Record<string, string> = {}): { el: any; claimed: Claimed } {
  const attributes: Record<string, string> = { mount, ...more };
  const el = { isConnected: true, phase() {}, getAttribute: (n: string) => attributes[n] ?? null, hasAttribute: (n: string) => n in attributes, constructor: {} };
  const claimed = claimVolume(el as any, root)!;
  void claimed.start(copyState(state), () => {});
  return { el, claimed };
}
let installed = false;
/** A page's engine: what `<wcs-state>` makes, without the element. */
export function page(definition: any, connected = true): { e: Engine; s: any; drain(): void; connect(): void; stop(): void } {
  if (!installed) {
    installed = true;
    // (scopes reads the element of a root: these have none)
    installFeatures([temporal, listKeys, recursion, scriptGuard, ...(place.mount ? [scopes] : []), remote]);
    connectWire();
  }
  const root = {} as Node, at = place.mount;
  let chroot: any;
  if (at) volume(root, at, Object.defineProperty(copyState(definition), "$connectedCallback", { value() { chroot = this; } }));
  const e = new Engine(copyState(at ? { beside: 1 } : definition), new DirtyStrategy());
  if (at) rootEngineCreated(e, root);
  else hooks.element!(e, "mounting");
  const p = { e, s: chroot ?? (e.proxy as any), drain: () => e.drain(), connect: () => hooks.element!(e, "connected"), stop: () => hooks.element!(e, "disconnected") };
  if (connected) p.connect();
  return p;
}

/** A Core that keeps one value whole. */
export class Value extends EventTarget {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "told" }], inputs: [{ name: "value" }] };
  static stores: Record<string, string> = { value: "save" };
  saves: unknown[] = [];
  constructor(public value: any, private readonly how: (v: any) => unknown = () => {}) { super(); }
  save(v: any): unknown {
    const done = (): void => { this.saves.push(v); this.value = v; };
    const r: any = this.how(v);
    return r?.then ? r.then(done) : done();
  }
  tell(v: any): void { this.value = v; this.dispatchEvent(new CustomEvent("told", { detail: v })); }
}
/** A Core with rows, saved one by one, that refuses what is not as it was read. */
export class Rows extends EventTarget {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "rows", event: "rows", getter: (e: any) => e.target.rows }], inputs: [{ name: "rows" }] };
  static tables: Record<string, any> = { rows: { find: "find", get: "get", save: "save" } };
  slow: number | null = null;
  away = false;
  asked: any[] = [];
  constructor(readonly disk: Map<any, any>, public no: (put: any[]) => unknown = () => false) { super(); }
  get rows(): any[] { return structuredClone([...this.disk.values()]); }
  private late<T>(f: () => T): T | Promise<T> { return this.slow === null ? f() : nap(this.slow).then(f); }
  get(keys: any[]): any { return this.late(() => keys.flatMap((k) => (this.disk.has(k) ? [structuredClone(this.disk.get(k))] : []))); }
  find(q: any, total: boolean): any {
    this.asked.push(q);
    return this.late(() => {
      if (this.away) throw new Error("the connection is lost");
      const all = this.rows.filter((r) => q.where.every(([f, how, v]: any) => (how === "is" ? r[f] === v : how === "contains" ? r[f].includes(v) : how === "from" ? r[f] >= v : r[f] <= v)));
      for (const [f, down] of [...q.order].reverse()) all.sort((a, b) => (a[f] < b[f] ? -1 : a[f] > b[f] ? 1 : 0) * (down ? -1 : 1));
      return { rows: all.slice(q.offset, q.offset + q.limit), ...(total ? { total: all.length } : {}) };
    });
  }
  save({ put, del }: any): any {
    return this.late(() => {
      if (this.no(put)) throw Object.assign(new Error("no"), { reason: "constraint" });
      for (const p of put) if (J(this.disk.get(p.row.id)) !== J(p.was)) throw { stale: true };
      for (const d of del) if (J(this.disk.get(d.key)) !== J(d.was)) throw { stale: true };
      for (const d of del) this.disk.delete(d.key);
      for (const p of put) this.disk.set(p.row.id, structuredClone(p.row));
    });
  }
  tell(): void { this.dispatchEvent(new Event("rows")); }
}
export const disk = (...ids: string[]): Map<any, any> => new Map(ids.map((id) => [id, { id, text: id }]));
export const ids = (rows: any[]): string => rows.map((r) => r.id).join("");
