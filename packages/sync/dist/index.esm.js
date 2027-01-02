import { consoleLogger, RemoteShellProxy, WebSocketServerTransport } from '@wc-bindable/remote';
import { Refusal, createStateHub } from '@wcstack/state/hub';
import { randomBytes, createHash } from 'node:crypto';

/**
 * `mode: "single"`: nobody else is in the state, so there is no room to name and no row that is another's. What comes in is as
 * little trusted as ever.
 */
const hash = (text) => createHash("sha256").update(text).digest("base64url");
/** The cookie is the key to the state, and stays between the browser and these two: the page, the log and the store have what is made of it. */
function keyIn(req, name) {
    const start = `${name}=`;
    const got = (req.headers.get("cookie") ?? "").split(/;\s*/).filter((c) => c.startsWith(start));
    return got.length === 1 && /^[\w-]{43}$/.test(got[0].slice(start.length)) ? got[0].slice(start.length) : null;
}
const userOf = (key) => ({ user: { id: hash(`browser:${key}`) } });
function ownBrowser(own, days, secure) {
    // (`__Host-`: no other host of the domain can put one here. A browser takes it over https only. What a request says of its host
    // decides nothing: a proxy may have written it)
    const name = secure ? "__Host-wcs_single" : "wcs_single";
    if (days !== undefined && !(days > 0))
        throw new Error("access: days is a number of days");
    const age = days === undefined ? "" : `; Max-Age=${Math.round(days * 86400)}`;
    const authenticate = own ??
        ((req) => {
            const key = keyIn(req, name);
            return key === null ? null : userOf(key);
        });
    return {
        authenticate,
        // (a visit counts the days anew)
        begin: own ??
            ((req) => {
                const key = keyIn(req, name) ?? randomBytes(32).toString("base64url");
                return { ...userOf(key), cookie: `${name}=${key}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}${age}` };
            }),
        room: (user) => hash(`${typeof user.id}:${user.id}`),
    };
}

const RULES = ["mode", "authenticate", "shape", "write", "commands", "profile"];
/** `secure`: whether the pages come over https. */
function gateOf(access, secure) {
    const single = access.mode === "single";
    if (access.mode !== undefined && !single)
        throw new Error(`access: mode "${access.mode}": there is only "single"`);
    for (const k of Object.keys(access))
        if (![...RULES, single ? "days" : "room"].includes(k))
            throw new Error(`access: "${k}" is not read here`);
    if (typeof access.shape !== "function")
        throw new Error("access: shape is needed: what the shared paths can hold");
    if (single) {
        if (access.authenticate && access.days !== undefined)
            throw new Error("access: days is not read with authenticate: there is no cookie of ours");
        return ownBrowser(access.authenticate?.bind(access), access.days, secure());
    }
    if (typeof access.authenticate !== "function")
        throw new Error("access: authenticate is needed: who a request is from");
    if (access.room !== false && typeof access.room !== "function")
        throw new Error("access: room is needed: which state a user comes to, or false for one that all share");
    const authenticate = access.authenticate.bind(access);
    return { authenticate, begin: authenticate, room: access.room && access.room.bind(access) };
}
/** What `authenticate` answered, or null for nobody. Anything else is a mistake in it, and lets nobody in. */
function known(s) {
    if (s === null || s === undefined || s === false)
        return null;
    const id = s.user?.id;
    if (typeof id !== "string" && typeof id !== "number")
        throw new Error("access: authenticate gives { user: { id, … }, expires? }, or null");
    if (s.expires !== undefined && typeof s.expires !== "number")
        throw new Error("access: expires is a number: ms since 1970");
    return s.expires !== undefined && !(s.expires > Date.now()) ? null : s;
}

/**
 * How a connection ends. Codes of an application's own, because a standard WebSocket cannot be closed with others. A page
 * tries again after all of them but the first two.
 */
const SIGNED_OUT = 4401;
const REFUSED = 4403;
const TOO_MUCH = 4400;
const FAILED = 4500;
const AGAIN$1 = 4503;
/** What a page may say before its room is there. */
const EARLY = 64;
/**
 * One connection, whatever carries it. A server whose sockets have no listeners of their own (Bun) calls `received` and `closed`.
 * What comes before anybody listens is kept until somebody does.
 */
class Socket {
    host;
    listeners = { message: [], close: [], error: [] };
    early = [];
    /** It is over: nothing is sent or heard any more. */
    over = false;
    constructor(host) {
        this.host = host;
    }
    get bufferedAmount() {
        return this.host.waiting?.();
    }
    send(text) {
        if (!this.over)
            this.host.send(text);
    }
    close(code) {
        if (this.over)
            return;
        this.closed();
        // (the transport has codes of the protocol's own for a page that does not read)
        this.host.close(code >= 3000 ? code : AGAIN$1);
    }
    on(type, listener) {
        this.listeners[type].push(listener);
        if (type === "message")
            for (const d of this.early.splice(0))
                listener(d);
    }
    off(type, listener) {
        this.listeners[type] = this.listeners[type].filter((f) => f !== listener);
    }
    received(data) {
        if (this.over)
            return;
        if (this.listeners.message.length)
            for (const f of this.listeners.message)
                f(data);
        else if (this.early.push(data) > EARLY)
            this.close(TOO_MUCH);
    }
    closed() {
        if (this.over)
            return;
        this.over = true;
        this.early = [];
        for (const f of this.listeners.close)
            f();
    }
}
function fromWebSocket(ws) {
    const s = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.bufferedAmount });
    ws.addEventListener("message", (e) => s.received(e.data));
    ws.addEventListener("close", () => s.closed());
    ws.addEventListener("error", () => s.closed());
    return s;
}

/**
 * An app's own functions as a Core the hub can keep a path with (`static stores` / `static tables`, docs/remote-state-design.md §5).
 * They get the room's name after what they are about, then a signal that says when they are not waited for any more, and need no class, no event and no table of ours.
 */
/** For a store to throw: the change is not taken, and whoever asked for it is told why. */
const refuse = (reason) => new Refusal(reason);
/** ... : what is kept is not as it was read. The change is done again on top of what is there. */
const stale = () => Object.assign(new Error("stale"), { stale: true });
const declare = (name) => ({ protocol: "wc-bindable", version: 1, properties: [{ name, event: `wcs-sync:${name}` }] });
/** A store that did not answer in time (`reason` is what the page is told). */
const silent = () => Object.assign(new Error("a store did not answer in time"), { reason: "no answer" });
/** After a store could not be read again: how long until the next try. */
const AGAIN = 1000;
/** One path of one room. */
class Kept extends EventTarget {
    room;
    patience;
    /** One thing after another: what was read before a save does not come after it. */
    turn = Promise.resolve();
    closed = false;
    constructor(room, patience) {
        super();
        this.room = room;
        this.patience = patience;
    }
    close() {
        this.closed = true;
    }
    next(fn) {
        const p = this.turn.then(fn);
        this.turn = p.catch(() => { });
        return p;
    }
    say(name, detail) {
        this.dispatchEvent(new CustomEvent(`wcs-sync:${name}`, { detail }));
    }
    /** What the app's function answers, or a throw when it takes too long. One that answers at once is not made to wait. */
    within(fn, late) {
        const stop = new AbortController(), r = fn(stop.signal);
        if (typeof r?.then !== "function")
            return r;
        return new Promise((ok, no) => {
            const timer = setTimeout(() => {
                const e = silent();
                no(e);
                late?.(r);
                stop.abort(e);
            }, this.patience);
            r.then(ok, no).finally(() => clearTimeout(timer));
        });
    }
    /** A save that did not answer may have been done, or may still be: what is there is read again, now and when it answers after all. */
    doubt = (answer) => {
        this.reread();
        answer.then(() => this.reread(), () => { });
    };
    reread() {
        if (this.closed)
            return;
        this.changed().catch((e) => {
            console.error(e);
            const timer = setTimeout(() => this.reread(), AGAIN);
            timer.unref?.();
        });
    }
}
/** What is loaded whole: a value, or the rows of a list. */
class Loaded extends Kept {
    /** Nobody knows what is there: a save did not answer, and it was not read again yet. */
    unsure = false;
    read = async () => {
        this.had = await this.within((signal) => this.own.load(this.room, signal));
        this.unsure = false;
        return this.had;
    };
    load() {
        return this.next(this.read);
    }
    changed() {
        return this.next(async () => this.say(this.name, await this.read()));
    }
    put(save, done) {
        const guessed = this.unsure;
        return this.next(async () => {
            // (nothing is written over what nobody has seen: read by now, the change is done on top of it)
            if (this.unsure)
                throw silent();
            if (guessed)
                throw Object.assign(stale(), { value: this.had });
            try {
                await this.within(save, (answer) => {
                    this.unsure = true;
                    this.doubt(answer);
                });
            }
            catch (e) {
                if (e?.stale !== true)
                    throw e;
                throw Object.assign(stale(), { value: await this.read() });
            }
            this.had = done();
        });
    }
}
class Whole extends Loaded {
    own;
    static wcBindable = declare("value");
    static stores = { value: "save" };
    name = "value";
    had;
    constructor(own, room, patience) {
        super(room, patience);
        this.own = own;
    }
    get value() {
        return this.had;
    }
    save(value) {
        return this.put((signal) => this.own.save(value, this.room, signal), () => value);
    }
}
class Rows extends Loaded {
    own;
    key;
    static wcBindable = declare("rows");
    static tables = { rows: { save: "save", ordered: true } };
    name = "rows";
    had = [];
    constructor(own, room, patience, key) {
        super(room, patience);
        this.own = own;
        this.key = key;
    }
    get rows() {
        return this.had;
    }
    save(changes) {
        return this.put((signal) => this.own.save(changes, this.room, signal), () => {
            const by = new Map(this.had.map((r) => [r[this.key], r]));
            for (const { key } of changes.del)
                by.delete(key);
            for (const { row } of changes.put)
                by.set(row[this.key], row);
            return [...by.values()];
        });
    }
}
/** (nothing of it is held here, so there is nothing to keep in order) */
class Table extends Kept {
    own;
    static wcBindable = declare("rows");
    static tables = { rows: { find: "find", get: "get", save: "save" } };
    constructor(own, room, patience) {
        super(room, patience);
        this.own = own;
    }
    async load() { }
    async changed() {
        this.say("rows");
    }
    find(query, total) {
        return this.within((signal) => this.own.find(query, total, this.room, signal));
    }
    get(keys) {
        return this.within((signal) => this.own.get(keys, this.room, signal));
    }
    save(changes) {
        return this.within((signal) => this.own.save(changes, this.room, signal), this.doubt);
    }
}
/** What keeps `path`: by what the state says it is. */
function keeperOf(path, store, table, key) {
    for (const f of table ? ["find", "get", "save"] : ["load", "save"])
        if (typeof store?.[f] !== "function")
            throw new Error(`stores: "${path}" needs ${f}()`);
    const map = { [table || key ? "rows" : "value"]: path };
    return {
        path,
        make: (room, patience) => table ? new Table(store, room, patience) : key ? new Rows(store, room, patience, key) : new Whole(store, room, patience),
        bind: (hub, core) => void hub.bind(core, map),
    };
}

/**
 * The server's part of `$remote` with everything around the hub: who may connect, a hub for each room, the stores it is kept in,
 * and the connections. It knows no web server and no database: an app gives it `Request`s, sockets, and functions to load and
 * save with. What must not be forgotten is asked for at the start, and a server that lacks it does not start.
 */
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
const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
class Full extends Error {
}
// A page takes 64 MiB at once (client.ts), so the library's word about a frame over its usual limit is not one here.
const logger = {
    ...consoleLogger,
    warn: (text, ...more) => {
        if (!text.includes("over the default frame limit"))
            console.warn(text, ...more);
    },
};
async function createSync(options) {
    const { state, access, origins, stores = {}, unsaved = [], open, kept = [], recheck: every = 5000, patience = 30, history } = options;
    const gate = gateOf(access, () => origins.some((o) => o.startsWith("https:"))), single = access.mode === "single", alone = gate.room === false;
    const { idle = single ? 1800 : 30, most = single ? 10_000 : Infinity } = options;
    // (a timer takes no more than 31 bits, and would run all the time with more)
    if (!(every > 0 && every < 2 ** 31 && patience > 0 && patience * 1000 < 2 ** 31 && idle >= 0 && most > 0))
        throw new Error("createSync: recheck, patience, idle and most are numbers");
    if (!Array.isArray(origins) || !origins.length)
        throw new Error('createSync: origins is needed: the pages that may connect, as "https://shop.example"');
    for (const o of origins)
        if (!URL.canParse(o) || new URL(o).origin !== o)
            throw new Error(`createSync: origins: "${o}" is not an origin, as "https://shop.example"`);
    const newHub = () => createStateHub(state, { access, history });
    // What is wrong with the rules, the shape or a store shows now, and not when the first page comes
    const trial = newHub();
    const keepers = Object.entries(stores).map(([path, s]) => {
        const key = state.$listKeys?.[path];
        const k = keeperOf(path, s, trial.isTable(path), typeof key === "string" ? key : undefined);
        k.bind(trial, k.make(null, patience * 1000));
        return k;
    });
    const given = Object.keys(stores), loose = trial.loose([...given, ...kept]);
    for (const p of given)
        if (trial.loose([...given.filter((g) => g !== p), ...kept]).length === loose.length)
            throw new Error(`stores: "${p}" is not a shared path, or another store keeps it`);
    for (const p of loose)
        if (!unsaved.includes(p))
            throw new Error(`"${p}" is shared and nothing keeps it: it would be gone when everybody has left. Give it a store, or name it in unsaved`);
    for (const p of unsaved)
        if (!loose.includes(p))
            throw new Error(`unsaved: "${p}" is not a shared path that nothing keeps`);
    // (somebody who is not signed in comes sooner or later: what `authenticate` says of them is seen now)
    known(await gate.authenticate(new Request("http://localhost/")));
    /** A state per room. Made for the first who is let in, closed a while after the last has left. */
    const rooms = new Map(), coming = new Map();
    /** (the one left the longest first) */
    const spare = new Map();
    let ended = false;
    const empty = (r) => r.busy === 0 && !r.hub.saving();
    // (its stores stay where they are: what is still being saved is saved)
    function drop(name) {
        rooms.get(name)?.close();
        rooms.delete(name);
        spare.delete(name);
    }
    async function make(name) {
        const hub = newHub(), cores = new Map(keepers.map((k) => [k.path, k.make(name === ONE ? null : name, patience * 1000)]));
        await Promise.all([...cores.values()].map((c) => c.load()));
        for (const k of keepers)
            k.bind(hub, cores.get(k.path));
        const more = await open?.(hub, name === ONE ? null : name);
        const close = () => {
            for (const c of cores.values())
                c.close();
            more?.();
        };
        // (what it said of itself just now, it says again to the next one)
        hub.wrote = false;
        return { hub, cores, close, busy: 0, left: Date.now() };
    }
    /** Makes the room; one nobody is in gives way when there are `most`. */
    function begin(name) {
        if (rooms.size + coming.size >= most) {
            const [old] = spare.size ? spare : [...rooms].filter(([, r]) => empty(r)).sort((a, b) => a[1].left - b[1].left);
            if (!old)
                throw new Full("there are as many rooms as there may be");
            drop(old[0]);
        }
        const c = {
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
    async function enter(name) {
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
    function leave(name, r) {
        r.busy--;
        r.left = Date.now();
        if (alone || r.hub.wrote || !empty(r))
            return;
        spare.set(name, r);
        if (spare.size > SPARE) {
            const [old] = spare;
            drop(old[0]);
        }
    }
    /** Where somebody who is signed in comes to, and as whom. */
    async function admit(answer, req) {
        if (!answer)
            return { status: 401 };
        if (gate.room === false)
            return { ...answer, room: ONE };
        const to = await gate.room(answer.user, new URL(req.url).searchParams);
        const { name, user } = to !== null && typeof to === "object" ? to : { name: to, user: answer.user };
        if (user?.id !== answer.user.id)
            throw new Error("access: room gives { name, user } with the same user.id");
        return (typeof name === "string" || typeof name === "number") && NAME.test(String(name))
            ? { ...answer, user, room: String(name) }
            : { status: 403 };
    }
    const ask = async (req) => admit(known(await gate.authenticate(req)), req);
    const live = new Set();
    /** How often all were looked at. */
    let rounds = 0, part = 0, came = 0;
    const allowed = (req) => origins.includes(req.headers.get("origin") ?? "");
    async function connect(from, ws) {
        // (listened to at once: a page may speak before its room is there)
        const socket = ws instanceof Socket ? ws : fromWebSocket(ws);
        // (a server that forgot to ask lets nobody in from another site)
        if (!allowed(from))
            return socket.close(REFUSED);
        if (ended)
            return socket.close(AGAIN$1);
        // (it is asked again later, when the request itself is long over)
        const req = new Request(from.url, { headers: [...from.headers] });
        const round = rounds, since = Date.now();
        let entry, r;
        try {
            entry = await ask(req);
            if ("status" in entry)
                return socket.close(entry.status === 401 ? SIGNED_OUT : REFUSED);
            r = await enter(entry.room);
        }
        catch (e) {
            if (!(e instanceof Full))
                console.error(e);
            return socket.close(e instanceof Full ? AGAIN$1 : FAILED);
        }
        const { user, room } = entry;
        if (socket.over || ended) {
            leave(room, r);
            return socket.close(AGAIN$1);
        }
        const session = r.hub.session(user);
        const one = {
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
        if (rounds !== round || Date.now() - since >= every)
            await look(one);
        if (socket.over)
            return;
        new RemoteShellProxy(session, new WebSocketServerTransport(socket, { logger }));
    }
    /** Who signed out, or was taken off the room, goes; who may do something else now is known as such. */
    async function look(one) {
        const turn = ++one.looks, 
        // (a later look has answered: this one knows less)
        late = () => turn < one.seen;
        let entry, timer;
        try {
            const never = new Promise((_, no) => (timer = setTimeout(() => no(new Error("access: no answer: the connection is ended")), PATIENCE)));
            entry = await Promise.race([ask(one.req), never]);
        }
        catch (e) {
            // (whether they may stay is not known: they are asked who they are when they come again)
            console.error(e);
            return late() ? undefined : one.end(FAILED);
        }
        finally {
            clearTimeout(timer);
        }
        if (late())
            return;
        one.seen = turn;
        if ("status" in entry)
            return one.end(entry.status === 401 ? SIGNED_OUT : REFUSED);
        if (entry.room !== one.room)
            return one.end(REFUSED);
        // (somebody else's cookie by now: the page is to begin anew)
        if (entry.user.id !== one.session.user.id)
            return one.end(SIGNED_OUT);
        one.session.renew(entry.user);
    }
    const recheck = async () => {
        rounds++;
        await Promise.all([...live].map(look));
    };
    // (what cannot be loaded stops the start, where there is one state)
    if (alone)
        leave(ONE, await enter(ONE));
    const timer = setInterval(() => {
        part = (part + 1) % PARTS;
        for (const one of live)
            if (one.part === part)
                void look(one);
        if (!alone && part === 0)
            for (const [name, r] of rooms)
                if (empty(r) && Date.now() - r.left >= idle * 1000)
                    drop(name);
    }, every / PARTS);
    timer.unref?.();
    const nameOf = (room) => {
        if (alone ? room != null : typeof room !== "string" || !NAME.test(room))
            throw new Error(alone ? "there are no rooms (room: false)" : `"${room}" is not the name of a room`);
        return room ?? ONE;
    };
    let ending = null;
    async function end(within) {
        ended = true;
        clearInterval(timer);
        const until = Date.now() + within, all = [...live], wave = Math.max(1, Math.ceil((all.length * BREATH) / 2000));
        // (not all in one moment: they come again to another server, or to this one started anew)
        for (let i = 0; i < all.length; i += wave) {
            if (i)
                await nap(BREATH);
            for (const one of all.slice(i, i + wave))
                one.end(AGAIN$1);
        }
        while (Date.now() < until && [...rooms.values()].some((r) => !empty(r)))
            await nap(BREATH);
        for (const name of [...rooms.keys()])
            drop(name);
    }
    const sync = {
        allowed,
        connect,
        async visit(req) {
            const e = await admit(known(await gate.begin(req)), req);
            if ("status" in e)
                return e;
            const { user, room, cookie } = e;
            return { user, room: alone ? null : room, ...(cookie === undefined ? {} : { cookie }) };
        },
        async use(room, fn) {
            const name = nameOf(room), r = await enter(name);
            try {
                return await fn(r.hub);
            }
            finally {
                leave(name, r);
            }
        },
        async changed(path, room) {
            if (!keepers.some((k) => k.path === path))
                throw new Error(`changed: "${path}" has no store`);
            const name = nameOf(room);
            // (one that is just being made may have read it before the change)
            const r = rooms.get(name) ?? (await coming.get(name)?.room.catch(() => undefined));
            await r?.cores.get(path).changed();
        },
        recheck,
        end: (within = 8000) => (ending ??= end(within)),
    };
    return sync;
}

/** A request of `node:http` as the `Request` that `connect` and `visit` read: its address and its headers, no body. */
function toRequest(req) {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers))
        if (value !== undefined)
            headers.set(name, String(value));
    // (`Host` is what the client says, and may be no name at all; an address that is not a path names another site)
    const path = req.url?.startsWith("/") ? req.url : "/";
    const at = `http://${headers.get("host") ?? "localhost"}`;
    return new Request(URL.canParse(at) ? new URL(at).origin + path : `http://localhost${path}`, { headers });
}

export { Socket, createSync, fromWebSocket, refuse, stale, toRequest };
//# sourceMappingURL=index.esm.js.map
