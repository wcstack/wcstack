/**
 * The server's part of `$remote` with everything around the hub: who may connect, a hub for each room, the stores it is kept in,
 * and the connections. It knows no web server and no database: an app gives it `Request`s, sockets, and functions to load and
 * save with. What must not be forgotten is asked for at the start, and a server that lacks it does not start.
 */
import { consoleLogger, RemoteShellProxy, WebSocketServerTransport } from "@wc-bindable/remote";
import { createStateHub, type StateHub, type StateSession } from "@wcstack/state/hub";
import { gateOf, known, type Answer, type SignedIn, type SyncAccess, type User } from "./access";
import { AGAIN, FAILED, fromWebSocket, REFUSED, SIGNED_OUT, Socket, type WebSocketLike } from "./socket";
import { keeperOf, type Kept, type Store } from "./stores";

export interface SyncOptions {
  /** The page's own state file. */
  state: any;
  access: SyncAccess;
  /** The pages that may connect, as a browser names them: `["https://shop.example"]`. */
  origins: readonly string[];
  /** Shared path → where it is kept. */
  stores?: Record<string, Store>;
  /** The shared paths that nothing keeps: they are gone when the room is closed. */
  unsaved?: readonly string[];
  /**
   * For what is built on this: called once for each room (null with `room: false`) when its stores have been read, to `hub.bind` more
   * to it. Gives what is called when the room is closed.
   */
  open?(hub: StateHub, room: string | null): Answer<void | (() => void)>;
  /** The shared paths that what `open` binds keeps. */
  kept?: readonly string[];
  /** Every how many ms each connection is looked at again: whether `authenticate` and `room` still let it in (5,000). */
  recheck?: number;
  /**
   * How many seconds a function of `stores` may take to answer (30). Then it is not waited for any more: a save is refused, and what is
   * there is read again.
   */
  patience?: number;
  /** How many seconds a room nobody is in stays open (30; with `mode: "single"` 1,800). */
  idle?: number;
  /** How many rooms there may be at once (no limit; with `mode: "single"` 10,000). */
  most?: number;
  /** How many changes of a room are kept for pages that come back (1,000). */
  history?: number;
}
/** Who a request is from and the room they come to (null with `room: false`), or why not. */
export type Visit = { status?: undefined; user: User; room: string | null; cookie?: string } | { status: 401 | 403 };
export interface Sync {
  /** Whether the request comes from a page of `origins`. `connect` asks it too; asked before the upgrade, it saves the handshake. */
  allowed(req: Request): boolean;
  /** Serves one connection until it ends. */
  connect(req: Request, socket: WebSocketLike | Socket): Promise<void>;
  /** For the page: who asks for it, and with `mode: "single"` the `Set-Cookie` its answer must have. */
  visit(req: Request): Promise<Visit>;
  /** `fn` with the room's hub, for the server's own code: `(hub) => hub.write((s) => …)`. The room stays open meanwhile. */
  use<R>(room: string | null, fn: (hub: StateHub) => R | Promise<R>): Promise<R>;
  /** Another program, or another part of this one, changed what the store of `path` has: the pages are sent it. */
  changed(path: string, room?: string | null): Promise<void>;
  /** Looks at every connection now: after somebody signed out, or was taken off a room. */
  recheck(): Promise<void>;
  /** The server stops: what is being saved is waited for (`within` ms at most), and the pages connect again later. */
  end(within?: number): Promise<void>;
}

/** The only room with `room: false`. No room can be called this. */
const ONE = "no.rooms";
const NAME = /^[\w-]{1,64}$/;
/** Rooms nobody is in and nothing was changed in: whoever makes one up for each request has only so many. */
const SPARE = 100;
/** How long a look at a connection may take: who cannot be asked about is not let stay. */
const PATIENCE = 10_000;
/** The connections are looked at in so many parts, one after another: who answers is not asked about all in one moment. */
const PARTS = 10;
/** Between two waves of pages that are told to come again. */
const BREATH = 20;
const nap = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

interface Room {
  hub: StateHub;
  cores: Map<string, Kept>;
  close(): void;
  /** Connections, and uses by the server's own code. */
  busy: number;
  /** Since when nobody is in it. */
  left: number;
}
/** A room that is being read, and how many wait for it. */
interface Coming {
  room: Promise<Room>;
  waiting: number;
}
class Full extends Error {}
type Entry = (SignedIn & { room: string }) | { status: 401 | 403 };

// A page takes 64 MiB at once (client.ts), so the library's word about a frame over its usual limit is not one here.
const logger = {
  ...consoleLogger,
  warn: (text: string, ...more: unknown[]): void => {
    if (!text.includes("over the default frame limit")) console.warn(text, ...more);
  },
};

export async function createSync(options: SyncOptions): Promise<Sync> {
  const { state, access, origins, stores = {}, unsaved = [], open, kept = [], recheck: every = 5000, patience = 30, history } = options;
  const gate = gateOf(access, () => origins.some((o) => o.startsWith("https:"))),
    single = access.mode === "single",
    alone = gate.room === false;
  const { idle = single ? 1800 : 30, most = single ? 10_000 : Infinity } = options;
  // (a timer takes no more than 31 bits, and would run all the time with more)
  if (!(every > 0 && every < 2 ** 31 && patience > 0 && patience * 1000 < 2 ** 31 && idle >= 0 && most > 0))
    throw new Error("createSync: recheck, patience, idle and most are numbers");
  if (!Array.isArray(origins) || !origins.length)
    throw new Error('createSync: origins is needed: the pages that may connect, as "https://shop.example"');
  for (const o of origins)
    if (!URL.canParse(o) || new URL(o).origin !== o)
      throw new Error(`createSync: origins: "${o}" is not an origin, as "https://shop.example"`);

  const newHub = (): StateHub => createStateHub(state, { access, history });
  // What is wrong with the rules, the shape or a store shows now, and not when the first page comes
  const trial = newHub();
  const keepers = Object.entries(stores).map(([path, s]) => {
    const key = state.$listKeys?.[path];
    const k = keeperOf(path, s, trial.isTable(path), typeof key === "string" ? key : undefined);
    k.bind(trial, k.make(null, patience * 1000));
    return k;
  });
  const given = Object.keys(stores),
    loose = trial.loose([...given, ...kept]);
  for (const p of given)
    if (trial.loose([...given.filter((g) => g !== p), ...kept]).length === loose.length)
      throw new Error(`stores: "${p}" is not a shared path, or another store keeps it`);
  for (const p of loose)
    if (!unsaved.includes(p))
      throw new Error(
        `"${p}" is shared and nothing keeps it: it would be gone when everybody has left. Give it a store, or name it in unsaved`,
      );
  for (const p of unsaved) if (!loose.includes(p)) throw new Error(`unsaved: "${p}" is not a shared path that nothing keeps`);
  // (somebody who is not signed in comes sooner or later: what `authenticate` says of them is seen now)
  known(await gate.authenticate(new Request("http://localhost/")));

  /** A state per room. Made for the first who is let in, closed a while after the last has left. */
  const rooms = new Map<string, Room>(),
    coming = new Map<string, Coming>();
  /** (the one left the longest first) */
  const spare = new Map<string, Room>();
  let ended = false;
  const empty = (r: Room): boolean => r.busy === 0 && !r.hub.saving();

  // (its stores stay where they are: what is still being saved is saved)
  function drop(name: string): void {
    rooms.get(name)?.close();
    rooms.delete(name);
    spare.delete(name);
  }
  async function make(name: string): Promise<Room> {
    const hub = newHub(),
      cores = new Map(keepers.map((k) => [k.path, k.make(name === ONE ? null : name, patience * 1000)]));
    await Promise.all([...cores.values()].map((c) => c.load()));
    for (const k of keepers) k.bind(hub, cores.get(k.path)!);
    const more = await open?.(hub, name === ONE ? null : name);
    const close = (): void => {
      for (const c of cores.values()) c.close();
      more?.();
    };
    // (what it said of itself just now, it says again to the next one)
    hub.wrote = false;
    return { hub, cores, close, busy: 0, left: Date.now() };
  }
  /** Makes the room; one nobody is in gives way when there are `most`. */
  function begin(name: string): Coming {
    if (rooms.size + coming.size >= most) {
      const [old] = spare.size ? spare : [...rooms].filter(([, r]) => empty(r)).sort((a, b) => a[1].left - b[1].left);
      if (!old) throw new Full("there are as many rooms as there may be");
      drop(old[0]);
    }
    const c: Coming = {
      waiting: 0,
      room: make(name)
        .then((r) => {
          if (ended) {
            r.close();
            throw new Full("the server stops");
          }
          r.busy = c.waiting;
          rooms.set(name, r);
          return r;
        })
        .finally(() => coming.delete(name)),
    };
    coming.set(name, c);
    return c;
  }
  /** The room, which is not closed before `leave`. */
  async function enter(name: string): Promise<Room> {
    const r = rooms.get(name);
    if (r) {
      r.busy++;
      spare.delete(name);
      return r;
    }
    const c = coming.get(name) ?? begin(name);
    c.waiting++;
    return c.room;
  }
  function leave(name: string, r: Room): void {
    r.busy--;
    r.left = Date.now();
    if (alone || r.hub.wrote || !empty(r)) return;
    spare.set(name, r);
    if (spare.size > SPARE) {
      const [old] = spare;
      drop(old[0]);
    }
  }

  /** Where somebody who is signed in comes to, and as whom. */
  async function admit<S extends SignedIn>(answer: S | null, req: Request): Promise<(S & { room: string }) | { status: 401 | 403 }> {
    if (!answer) return { status: 401 };
    if (gate.room === false) return { ...answer, room: ONE };
    const to = await gate.room(answer.user, new URL(req.url).searchParams);
    const { name, user } = to !== null && typeof to === "object" ? to : { name: to, user: answer.user };
    if (user?.id !== answer.user.id) throw new Error("access: room gives { name, user } with the same user.id");
    return (typeof name === "string" || typeof name === "number") && NAME.test(String(name))
      ? { ...answer, user, room: String(name) }
      : { status: 403 };
  }
  const ask = async (req: Request): Promise<Entry> => admit(known(await gate.authenticate(req)), req);

  interface Live {
    req: Request;
    room: string;
    session: StateSession;
    /** Which part of the connections it is looked at with. */
    part: number;
    /** The looks begun, and the last of them that has answered. */
    looks: number;
    seen: number;
    end(code: number): void;
  }
  const live = new Set<Live>();
  /** How often all were looked at. */
  let rounds = 0,
    part = 0,
    came = 0;
  const allowed = (req: Request): boolean => origins.includes(req.headers.get("origin") ?? "");

  async function connect(from: Request, ws: WebSocketLike | Socket): Promise<void> {
    // (listened to at once: a page may speak before its room is there)
    const socket = ws instanceof Socket ? ws : fromWebSocket(ws);
    // (a server that forgot to ask lets nobody in from another site)
    if (!allowed(from)) return socket.close(REFUSED);
    if (ended) return socket.close(AGAIN);
    // (it is asked again later, when the request itself is long over)
    const req = new Request(from.url, { headers: [...from.headers] });
    const round = rounds,
      since = Date.now();
    let entry: Entry, r: Room;
    try {
      entry = await ask(req);
      if ("status" in entry) return socket.close(entry.status === 401 ? SIGNED_OUT : REFUSED);
      r = await enter(entry.room);
    } catch (e) {
      if (!(e instanceof Full)) console.error(e);
      return socket.close(e instanceof Full ? AGAIN : FAILED);
    }
    const { user, room } = entry;
    if (socket.over || ended) {
      leave(room, r);
      return socket.close(AGAIN);
    }
    const session = r.hub.session(user);
    const one: Live = {
      req,
      room,
      session,
      part: came++ % PARTS,
      looks: 0,
      seen: 0,
      end(code) {
        session.close(true);
        socket.close(code);
      },
    };
    live.add(one);
    socket.on("close", () => {
      live.delete(one);
      session.close();
      leave(room, r);
    });
    // (they may have signed out while the room was read: nothing is served before that is known)
    if (rounds !== round || Date.now() - since >= every) await look(one);
    if (socket.over) return;
    new RemoteShellProxy(session, new WebSocketServerTransport(socket as any, { logger }));
  }

  /** Who signed out, or was taken off the room, goes; who may do something else now is known as such. */
  async function look(one: Live): Promise<void> {
    const turn = ++one.looks,
      // (a later look has answered: this one knows less)
      late = (): boolean => turn < one.seen;
    let entry: Entry, timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const never = new Promise<never>(
        (_, no) => (timer = setTimeout(() => no(new Error("access: no answer: the connection is ended")), PATIENCE)),
      );
      entry = await Promise.race([ask(one.req), never]);
    } catch (e) {
      // (whether they may stay is not known: they are asked who they are when they come again)
      console.error(e);
      return late() ? undefined : one.end(FAILED);
    } finally {
      clearTimeout(timer);
    }
    if (late()) return;
    one.seen = turn;
    if ("status" in entry) return one.end(entry.status === 401 ? SIGNED_OUT : REFUSED);
    if (entry.room !== one.room) return one.end(REFUSED);
    // (somebody else's cookie by now: the page is to begin anew)
    if (entry.user.id !== (one.session.user as User).id) return one.end(SIGNED_OUT);
    one.session.renew(entry.user);
  }
  const recheck = async (): Promise<void> => {
    rounds++;
    await Promise.all([...live].map(look));
  };
  // (what cannot be loaded stops the start, where there is one state)
  if (alone) leave(ONE, await enter(ONE));
  const timer = setInterval(() => {
    part = (part + 1) % PARTS;
    for (const one of live) if (one.part === part) void look(one);
    if (!alone && part === 0) for (const [name, r] of rooms) if (empty(r) && Date.now() - r.left >= idle * 1000) drop(name);
  }, every / PARTS);
  (timer as any).unref?.();

  const nameOf = (room: string | null | undefined): string => {
    if (alone ? room != null : typeof room !== "string" || !NAME.test(room))
      throw new Error(alone ? "there are no rooms (room: false)" : `"${room}" is not the name of a room`);
    return room ?? ONE;
  };
  let ending: Promise<void> | null = null;
  async function end(within: number): Promise<void> {
    ended = true;
    clearInterval(timer);
    const until = Date.now() + within,
      all = [...live],
      wave = Math.max(1, Math.ceil((all.length * BREATH) / 2000));
    // (not all in one moment: they come again to another server, or to this one started anew)
    for (let i = 0; i < all.length; i += wave) {
      if (i) await nap(BREATH);
      for (const one of all.slice(i, i + wave)) one.end(AGAIN);
    }
    while (Date.now() < until && [...rooms.values()].some((r) => !empty(r))) await nap(BREATH);
    for (const name of [...rooms.keys()]) drop(name);
  }
  const sync: Sync = {
    allowed,
    connect,
    async visit(req) {
      const e = await admit(known(await gate.begin(req)), req);
      if ("status" in e) return e;
      const { user, room, cookie } = e;
      return { user, room: alone ? null : room, ...(cookie === undefined ? {} : { cookie }) };
    },
    async use(room, fn) {
      const name = nameOf(room),
        r = await enter(name);
      try {
        return await fn(r.hub);
      } finally {
        leave(name, r);
      }
    },
    async changed(path, room) {
      if (!keepers.some((k) => k.path === path)) throw new Error(`changed: "${path}" has no store`);
      const name = nameOf(room);
      // (one that is just being made may have read it before the change)
      const r = rooms.get(name) ?? (await coming.get(name)?.room.catch(() => undefined));
      await r?.cores.get(path)!.changed();
    },
    recheck,
    end: (within = 8000) => (ending ??= end(within)),
  };
  return sync;
}
