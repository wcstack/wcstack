/**
 * The server's side of a page's `$remote` (@wcstack/state/features/remote), as `@wcstack/sync` has it on a
 * `WebSocket`. What the two ends say to each other is a protocol of their own, which nobody should have to write by
 * hand: the agent says what the server has (`shared`), who the page's user is, what somebody else wrote since, and
 * what is refused. The rest is done here: a change of the page is taken and answered, and a method it has the server
 * run (`$remoteCall`) runs, on a copy of the page's own state.
 *
 * It is no `createStateHub`: no `access` is asked — neither its shape, nor its rules. Those are the server's, and
 * tested there.
 */
import { textOf } from "./json.js";

/** What speaks the protocol: loaded when a page's `$remote` is answered first, as it needs the window. */
export async function loadRemote() {
  const [{ RemoteShellProxy, WebSocketServerTransport }, { DECLARATION }] = await Promise.all([import("@wc-bindable/remote"), import("@wcstack/state/features/remote")]);
  return { RemoteShellProxy, WebSocketServerTransport, DECLARATION };
}
type Modules = Awaited<ReturnType<typeof loadRemote>>;

/** A step of an address: a key, a position, or the row with that key (`packages/state/src/remote/doc.ts`). */
type Step = string | number | readonly [field: string, key: unknown];
type Row = Record<string, unknown>;
/** `["=", at, value]`, or of a list with keys `["~", at, field, removed, [[after, row], …], order]`. */
type Op = readonly ["=", readonly Step[], unknown?] | readonly ["~", readonly Step[], string, readonly unknown[], ReadonlyArray<readonly [after: unknown, row: Row]>, (readonly unknown[])?];

/** What the page's state says of its server. */
export interface RemoteDeclaration {
  readonly url?: string;
  readonly paths?: readonly string[];
  readonly windows?: Readonly<Record<string, { readonly query: string; readonly total?: string }>>;
  readonly commands?: readonly string[];
}

/** The page's state, as its server's side needs it. */
export interface RemotePage {
  readonly declaration: RemoteDeclaration;
  /** The name of each list's key, by the list's path. */
  readonly keys: Readonly<Record<string, string>>;
  /** What is at a path now. */
  read(path: string): unknown;
  /** The state's definition as the page has it, for a method the server runs: a copy, without `$remote`. */
  definition(): Record<string, unknown>;
}

/** What the agent says of the server. */
export interface SharedAnswer {
  /** What the server has, by path: on answering, beside what the page starts with; later, what somebody else wrote. */
  readonly shared?: Readonly<Record<string, unknown>>;
  /** Who the page's user is there (`status`'s `user`). */
  readonly user?: unknown;
  /** Why it takes nothing from the page from here on; `null`: it does again. */
  readonly refuse?: string | null;
}

/** The server's end of the page's `WebSocket`. */
export interface RemoteSocket {
  send(data: string): void;
  close(code: number, reason: string): void;
}

/** A connection that is served. */
export interface Served {
  /** Takes what the page sent. */
  message(data: unknown): void;
  /** The connection is over. */
  end(): void;
}

/** What outlives a connection: the page may be cut off, and comes back to what the server has. */
export class RemoteServer {
  /** What is shared, with what the page's user changed. */
  readonly #doc: Record<string, unknown> = {};
  readonly #run = crypto.randomUUID();
  readonly #answered = new Map<string, number>();
  #rev = 0;
  #user: unknown = null;
  #refuse: string | null = null;
  #tell: ((patch: Record<string, unknown>) => void) | null = null;

  constructor(private readonly page: RemotePage, private readonly modules: Modules) {
    for (const path of this.#roots()) put(this.#doc, path, copy(page.read(path)));
  }

  /** The paths that have a value of their own: what is shared whole, and the lists that are by some fields, or by windows. */
  #roots(): string[] {
    const { paths = [], windows = {} } = this.page.declaration;
    const names = paths.filter((path) => !path.startsWith("!")).map((path) => path.split(".*")[0]);
    return [...new Set([...names, ...this.#windows(), ...Object.values(windows).flatMap(({ total }) => total ?? [])])];
  }

  #windows(): string[] {
    return Object.keys(this.page.declaration.windows ?? {});
  }

  /** Checks what the agent says before anything is done with it. */
  check({ shared = {}, refuse }: SharedAnswer): void {
    if (typeof shared !== "object" || shared === null || Array.isArray(shared)) throw new Error(`"shared" is what the server has, by path: { "title": "Home", "items": [] }.`);
    if (refuse !== undefined && refuse !== null && (typeof refuse !== "string" || refuse === "")) throw new Error(`"refuse" is the reason the page is given: a text, or null to take its changes again.`);
    const roots = this.#roots();
    for (const [path, value] of Object.entries(shared)) {
      const root = roots.find((one) => path === one || path.startsWith(`${one}.`));
      if (root === undefined) throw new Error(`"${path}" is not shared by the page's $remote. Shared: ${roots.join(", ")}.`);
      if (path.split(".").some((step) => step === "*" || /^\d+$/.test(step))) throw new Error(`"${path}" names a row: give the whole list, "${path.split(/\.(?:\*|\d+)/)[0]}".`);
      const key = this.page.keys[path];
      if (key === undefined) continue;
      const taken = new Set<unknown>();
      if (!Array.isArray(value)) throw new Error(`"${path}" is a list: give an array.`);
      for (const row of value as (Row | null)[]) {
        const own = row?.[key];
        if (own === undefined || taken.has(own)) throw new Error(`"${path}": each row needs a "${key}" of its own (the page's $listKeys); got ${JSON.stringify(row)}.`);
        taken.add(own);
      }
    }
  }

  /** Takes what the agent says; a page that is connected hears of it. */
  say({ shared = {}, user, refuse }: SharedAnswer): void {
    if (refuse !== undefined) this.#refuse = refuse;
    for (const [path, value] of Object.entries(shared)) put(this.#doc, path, copy(value));
    if (user !== undefined) {
      this.#user = user;
      this.#tell?.({ user });
    }
    const given = Object.keys(shared);
    const rows = given.filter((path) => this.#isWindow(path));
    const others = given.filter((path) => !this.#isWindow(path));
    if (others.length > 0) this.#changed(others.flatMap((path) => this.#ops(path)), "", 0);
    if (rows.length > 0) this.#tell?.({ win: rows.flatMap((path) => this.#ops(path)) });
  }

  /** Whether a path is filled by the page's question (a list of `windows`, or its total), and not at once. */
  #isWindow(path: string): boolean {
    const { windows = {} } = this.page.declaration;
    return Object.entries(windows).some(([list, { total }]) => path === list || path === total);
  }

  /** What writes a path as it is here. Of a list that is shared by some of its fields only: those, row by row. */
  #ops(path: string): Op[] {
    const steps = path.split(".");
    const value = get(this.#doc, path);
    const { paths = [] } = this.page.declaration;
    const fields = this.#fields(path);
    const key = this.page.keys[path];
    if (fields.length === 0 || paths.includes(path)) return [["=", steps, this.#given(path)]];
    return (value as Row[]).flatMap((row) => fields.map((field): Op => ["=", [...steps, [key, row[key]], ...field.split(".")], get(row, field)]));
  }

  /** The fields of its rows a list is shared by, when it is not shared whole. */
  #fields(path: string): string[] {
    return (this.page.declaration.paths ?? []).filter((one) => one.startsWith(`${path}.*.`)).map((one) => one.slice(path.length + 3));
  }

  /** What is at a path, as the page is given it: without what `"!items.*.editing"` leaves to each side. */
  #given(path: string): unknown {
    const out = copy(get(this.#doc, path));
    for (const one of this.page.declaration.paths ?? []) {
      if (one.startsWith(`!${path}.`)) drop(out, one.slice(path.length + 2).split("."));
    }
    const fields = this.#fields(path);
    if (fields.length === 0 || (this.page.declaration.paths ?? []).includes(path)) return out;
    const key = this.page.keys[path];
    return ((out ?? []) as Row[]).map((row) => {
      const shown: Row = { [key]: row[key] };
      for (const field of fields) put(shown, field, get(row, field));
      return shown;
    });
  }

  #changed(ops: readonly Op[], client: string, seq: number): void {
    this.#rev++;
    this.#tell?.({ rev: this.#rev, ops, client, seq });
  }

  /** All that is shared, as a page that connects is given it. */
  #all(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const path of this.#roots()) if (!this.#isWindow(path)) put(out, path, this.#given(path));
    return out;
  }

  /** Runs one of the state's methods on what is shared. */
  async #call(name: string, args: readonly unknown[]): Promise<unknown> {
    if (!(this.page.declaration.commands ?? []).includes(name)) throw new Error(`"${name}" is not one of the page's $remote.commands`);
    const definition = this.page.definition();
    if (typeof definition[name] !== "function") throw new Error(`the state has no method "${name}"`);
    for (const path of this.#roots()) put(definition, path, copy(get(this.#doc, path)));
    const { createHeadlessState } = await import("@wcstack/state/headless");
    const state = createHeadlessState(definition);
    const result = copy(await state.write((s) => (s as Record<string, (...args: readonly unknown[]) => unknown>)[name](...args)));
    const ops: Op[] = [];
    for (const path of this.#roots()) {
      const now = copy(state.read((s) => (s as Record<string, unknown>)[path]));
      if (JSON.stringify(now) === JSON.stringify(get(this.#doc, path))) continue;
      put(this.#doc, path, now);
      ops.push(...this.#ops(path));
    }
    if (ops.length > 0) this.#changed(ops, "", 0);
    return result;
  }

  /**
   * Serves a connection of the page. `heard` is told what the page asks for, as it is told an agent. Gives what takes
   * the page's messages, and what ends it.
   */
  connect(socket: RemoteSocket, heard: (what: Record<string, unknown>) => void): Served {
    const { RemoteShellProxy, WebSocketServerTransport, DECLARATION } = this.modules;
    const server = this;
    // (made here: the classes are those of the page's window, once it is there)
    class Session extends EventTarget {
      static readonly wcBindable = DECLARATION;

      open(client: string): unknown {
        return { run: server.#run, rev: server.#rev, acked: server.#answered.get(client) ?? null, state: server.#all(), user: server.#user };
      }

      push(client: string, seq: number, ops: readonly Op[]): unknown {
        // (sent again after a cut: it was taken)
        if (seq <= (server.#answered.get(client) ?? 0)) return { ok: true, again: true };
        server.#answered.set(client, seq);
        const reason = server.#refuse;
        heard({ push: ops, ...(reason === null ? {} : { refused: reason }) });
        if (reason !== null) return { ok: false, reason };
        for (const op of ops) apply(server.#doc, op);
        server.#changed(ops, client, seq);
        return { ok: true };
      }

      async call(name: string, args: readonly unknown[]): Promise<unknown> {
        const reason = server.#refuse;
        heard({ call: name, args, ...(reason === null ? {} : { refused: reason }) });
        if (reason !== null) throw new Error(reason);
        return server.#call(name, args);
      }

      window(list: string, query: unknown): void {
        const reason = server.#refuse;
        heard({ window: list, query, ...(reason === null ? {} : { refused: reason }) });
        if (reason !== null) throw new Error(reason);
        const total = server.page.declaration.windows?.[list]?.total;
        server.#tell?.({ win: [list, ...(total === undefined ? [] : [total])].flatMap((path) => server.#ops(path)) });
      }
    }
    const session = new Session();
    const tell = (patch: Record<string, unknown>): void => { session.dispatchEvent(new CustomEvent("wcs-state:patch", { detail: patch })); };
    this.#tell = tell;
    const complain = (...said: unknown[]): void => { heard({ notUnderstood: said.map(textOf).join(" ") }); };
    const listeners = new Map<string, (event?: { data: unknown }) => void>();
    const shell = new RemoteShellProxy(session, new WebSocketServerTransport({
      send: (data) => { socket.send(data); },
      close: (code = 1000, reason = "") => { socket.close(code, reason); },
      addEventListener: (type: string, listener: (event: never) => void) => { listeners.set(type, listener as (event?: { data: unknown }) => void); },
      removeEventListener: (type: string) => { listeners.delete(type); },
    }, { logger: { warn: complain, error: complain } }));
    return {
      message(data) { listeners.get("message")?.({ data }); },
      end() {
        if (server.#tell === tell) server.#tell = null;
        shell.dispose();
      },
    };
  }
}

const copy = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function get(from: unknown, path: string): unknown {
  let at = from;
  for (const step of path.split(".")) at = isObject(at) && Object.hasOwn(at, step) ? at[step] : undefined;
  return at;
}

function put(into: Record<string, unknown>, path: string, value: unknown): void {
  const steps = path.split(".");
  const last = steps.pop() as string;
  let at = into;
  for (const step of steps) {
    if (!Object.hasOwn(at, step) || !isObject(at[step])) at[step] = {};
    at = at[step] as Record<string, unknown>;
  }
  Object.defineProperty(at, last, { value, writable: true, enumerable: true, configurable: true });
}

/** Takes out what a path names, in every row of its `*`. */
function drop(from: unknown, [step, ...rest]: readonly string[]): void {
  if (!isObject(from)) return;
  for (const key of step === "*" ? Object.keys(from) : [step]) {
    if (rest.length === 0) delete from[key];
    else drop(from[key], rest);
  }
}

/** Does what the page did to its copy. Nothing, where its row is gone. */
function apply(doc: Record<string, unknown>, op: Op): void {
  const keyOf = (at: unknown, step: Step): string | number => (Array.isArray(step) ? (Array.isArray(at) ? at.findIndex((row: Row) => row[step[0]] === step[1]) : -1) : step as string | number);
  const steps = [...op[1]];
  const last = steps.pop() as Step;
  let at: unknown = doc;
  for (const step of steps) at = isObject(at) ? at[keyOf(at, step)] : undefined;
  if (!isObject(at)) return;
  const key = keyOf(at, last);
  if (key === -1) return;
  if (op[0] === "=") {
    at[key] = copy(op[2]);
    return;
  }
  const [, , field, removed, added, order] = op;
  const rows = (at[key] as Row[]).filter((row) => !removed.includes(row[field]));
  for (const [after, row] of added) {
    const i = after === null ? 0 : rows.findIndex((one) => one[field] === after) + 1 || rows.length;
    rows.splice(i, 0, copy(row));
  }
  // (the order of all the rows the page had, when it moved some)
  if (order !== undefined) {
    const place = new Map(order.map((one, i) => [one, i]));
    rows.sort((a, b) => (place.get(a[field]) ?? order.length) - (place.get(b[field]) ?? order.length));
  }
  at[key] = rows;
}
