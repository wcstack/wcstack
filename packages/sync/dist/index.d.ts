import { Access, RowChanges, Query, StateHub } from '@wcstack/state/hub';

/**
 * Who comes in, and into which room. What must not be forgotten is required here, and a name that nobody would read stops the
 * start: a rule that is misspelled is no rule.
 */

/** Whoever is signed in. The rules get it as it is; the pages see its `id` and `name`, or what `profile` gives. */
interface User {
    id: string | number;
    [claim: string]: any;
}
interface SignedIn {
    user: User;
    /** Until when (ms since 1970): the connection ends then. */
    expires?: number;
}
type Nobody = null | undefined | false;
type Answer<T> = T | Promise<T>;
type Rules = Pick<Access, "shape" | "write" | "commands" | "profile">;
type RoomName = string | number;
/**
 * `room`: the state a person comes to: its name (letters, digits, `_`, `-`; 64 at most), or null for no entry. `{ name, user }`: with what
 * they are in this room (`{ ...user, role: "owner" }`), for the rules. `false`: there is one state, for all.
 */
interface Shared extends Rules {
    mode?: undefined;
    authenticate(req: Request): Answer<SignedIn | Nobody>;
    room: false | ((user: any, params: URLSearchParams) => Answer<RoomName | {
        name: RoomName;
        user: User;
    } | Nobody>);
}
/** A state of one's own: for each browser, by a cookie, or for each user when `authenticate` is given. */
interface Single extends Rules {
    mode: "single";
    authenticate?(req: Request): Answer<SignedIn | Nobody>;
    /** How long the browser keeps its cookie; without it, until it is closed. */
    days?: number;
}
type SyncAccess = Shared | Single;

/** What `Socket` needs of the connection under it. */
interface SocketHost {
    send(text: string): void;
    close(code: number): void;
    /** Bytes waiting to be sent: a page that does not read is let go. */
    waiting?(): number | undefined;
}
/** A WebSocket as the standard has it: `ws` (Node.js), Deno's. */
interface WebSocketLike {
    send(text: string): void;
    close(code?: number): void;
    readonly bufferedAmount?: number;
    addEventListener(type: "message", listener: (e: any) => void): void;
    addEventListener(type: "close" | "error", listener: () => void): void;
}
type Listener = (data?: unknown) => void;
/**
 * One connection, whatever carries it. A server whose sockets have no listeners of their own (Bun) calls `received` and `closed`.
 * What comes before anybody listens is kept until somebody does.
 */
declare class Socket {
    private readonly host;
    private readonly listeners;
    private early;
    /** It is over: nothing is sent or heard any more. */
    over: boolean;
    constructor(host: SocketHost);
    get bufferedAmount(): number | undefined;
    send(text: string): void;
    close(code: number): void;
    on(type: "message" | "close" | "error", listener: Listener): void;
    off(type: "message" | "close" | "error", listener: Listener): void;
    received(data: unknown): void;
    closed(): void;
}
declare function fromWebSocket(ws: WebSocketLike): Socket;

/**
 * An app's own functions as a Core the hub can keep a path with (`static stores` / `static tables`, docs/remote-state-design.md §5).
 * They get the room's name after what they are about, then a signal that says when they are not waited for any more, and need no class, no event and no table of ours.
 */

/** A value, or a list without `$listKeys`: loaded and saved whole. `room` is null with `room: false`. */
interface ValueStore {
    load(room: any, signal: AbortSignal): Answer<unknown>;
    save(value: any, room: any, signal: AbortSignal): unknown;
}
/** A list with `$listKeys`: loaded whole, saved row by row. */
interface RowStore {
    load(room: any, signal: AbortSignal): Answer<any[]>;
    save(changes: RowChanges, room: any, signal: AbortSignal): unknown;
}
/** A list of `$remote.windows`: only the rows somebody asks for are read. */
interface TableStore {
    find(query: Query, total: boolean, room: any, signal: AbortSignal): Answer<{
        rows: any[];
        total: number | null;
    }>;
    get(keys: (string | number)[], room: any, signal: AbortSignal): Answer<any[]>;
    save(changes: RowChanges, room: any, signal: AbortSignal): unknown;
}
type Store = ValueStore | RowStore | TableStore;
/** For a store to throw: the change is not taken, and whoever asked for it is told why. */
declare const refuse: (reason: string) => Error;
/** ... : what is kept is not as it was read. The change is done again on top of what is there. */
declare const stale: () => Error;

interface SyncOptions {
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
type Visit = {
    status?: undefined;
    user: User;
    room: string | null;
    cookie?: string;
} | {
    status: 401 | 403;
};
interface Sync {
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
declare function createSync(options: SyncOptions): Promise<Sync>;

/** A request of `node:http` as the `Request` that `connect` and `visit` read: its address and its headers, no body. */
declare function toRequest(req: {
    url?: string;
    headers: Record<string, string | string[] | undefined>;
}): Request;

export { Socket, createSync, fromWebSocket, refuse, stale, toRequest };
export type { RowStore, SignedIn, SocketHost, Store, Sync, SyncAccess, SyncOptions, TableStore, User, ValueStore, Visit, WebSocketLike };
