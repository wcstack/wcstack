// Research prototype: components for the server. Each is a class with `static wcBindable`, made from its tag's attributes.
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { NotSaved, receiver } from "./dist/server.mjs";

const declare = (properties, inputs = []) => ({ protocol: "wc-bindable", version: 1, properties: properties.map((name) => ({ name, event: `wcs-server:${name}` })), inputs: inputs.map((name) => ({ name })) });
class Component extends EventTarget { tell(name, detail) { this.dispatchEvent(new CustomEvent(`wcs-server:${name}`, { detail })); } }
const NAME = /^[A-Za-z_]\w*$/;

/**
 * `<wcs-sqlite file table key columns index>`: `rows` is the table, saved row by row before anyone sees a change. Bound to a list
 * of `$remote.windows` the table is never read whole. What it refuses never happened: it throws `{ reason }` (a word for the
 * page; the message is the log's), or `{ stale }` when a row is not what it was read as: the change is then done again.
 */
export class Sqlite extends Component {
  static wcBindable = { ...declare(["rows"], ["rows"]), properties: [{ name: "rows", event: "wcs-server:rows", getter: (e) => e.target.rows }] };
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  #db; #sql; #cols; #key; #seen; #timer; #room; #from; #texts = new Map();
  constructor({ file, table, key = "id", columns, index = "", poll = "500", "room-column": roomColumn }, { dir, room }) {
    super();
    this.#cols = columns.split(/,(?![^(]*\))/).map((c) => { const [name, type] = c.trim().split(/\s+/); return { name, bool: type === "boolean" }; });
    const names = this.#cols.map((c) => c.name), indexes = index.split(";").filter((x) => x.trim()).map((x) => x.split(",").map((n) => n.trim()));
    for (const n of [table, key, ...(roomColumn ? [roomColumn] : []), ...names, ...indexes.flat()]) if (!NAME.test(n)) throw new Error(`<wcs-sqlite>: "${n}" is not a name`);
    // one table for every room: each reads and writes its own rows only, whatever key a page sends
    const all = roomColumn ? [...names, roomColumn] : names, own = roomColumn ? `${roomColumn} = ?` : "1";
    this.#room = roomColumn ? [room] : [];
    this.#key = key;
    this.#from = `FROM ${table} WHERE ${own}`;
    this.#db = new DatabaseSync(resolve(dir, file), { timeout: 1000 });
    this.#db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS ${table} (${columns}, ${roomColumn ? `${roomColumn} text not null, ` : ""}PRIMARY KEY (${key}))`);
    // (the room first, the key last: as the queries filter and sort)
    for (const x of indexes) this.#db.exec(`CREATE INDEX IF NOT EXISTS ${[table, ...x].join("_")} ON ${table} (${[...(roomColumn ? [roomColumn] : []), ...x, key]})`);
    this.#sql = {
      all: this.#db.prepare(`SELECT ${names} ${this.#from} ORDER BY rowid`),
      one: this.#db.prepare(`SELECT ${names} ${this.#from} AND ${key} = ?`),
      put: this.#db.prepare(`INSERT INTO ${table} (${all}) VALUES (${all.map(() => "?")}) ON CONFLICT (${key}) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`)}${roomColumn ? ` WHERE ${table}.${roomColumn} = excluded.${roomColumn}` : ""}`),
      del: this.#db.prepare(`DELETE ${this.#from} AND ${key} = ?`),
      version: this.#db.prepare("PRAGMA data_version"),
    };
    this.#seen = this.#sql.version.get().data_version;
    // another program wrote the file
    this.#timer = setInterval(() => { const v = this.#sql.version.get().data_version; if (v !== this.#seen) { this.#seen = v; this.tell("rows"); } }, +poll);
  }
  #out(r) { return Object.fromEntries(this.#cols.map((c) => [c.name, c.bool ? !!r[c.name] : r[c.name]])); }
  #in(r) { return this.#cols.map((c) => (c.bool ? +!!r[c.name] : r[c.name] ?? null)); }
  get rows() { return this.#sql.all.all(...this.#room).map((r) => this.#out(r)); }
  get(keys) { return keys.flatMap((k) => { const r = this.#sql.one.get(...this.#room, k); return r ? [this.#out(r)] : []; }); }
  /** The names in `q` are the shape's (boundary.ts); its values are bound, never part of the text. */
  find({ where, order, offset, limit }, total) {
    const bools = new Set(this.#cols.filter((c) => c.bool).map((c) => c.name)), args = [...this.#room];
    const test = { is: (f) => `${f} IS ?`, contains: (f) => `instr(lower(${f}), lower(?)) > 0`, from: (f) => `${f} >= ?`, to: (f) => `${f} <= ?` };
    const filter = where.map(([f, how, v]) => { args.push(bools.has(f) ? +v : v); return ` AND ${test[how](f)}`; }).join("");
    const sort = order.length ? [...order.map(([f, down]) => `${f}${down ? " DESC" : ""}`), `${this.#key}${order.at(-1)[1] ? " DESC" : ""}`] : ["rowid"];
    const rows = this.#text(`SELECT ${this.#cols.map((c) => c.name)} ${this.#from}${filter} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...args, limit, offset).map((r) => this.#out(r));
    return { rows, total: total ? this.#text(`SELECT count(*) AS n ${this.#from}${filter}`).get(...args).n : null };
  }
  #text(sql) {
    let s = this.#texts.get(sql);
    if (!s) { if (this.#texts.size > 200) this.#texts.clear(); this.#texts.set(sql, (s = this.#db.prepare(sql))); }
    return s;
  }
  save({ put, del }) {
    // (nobody else writes from BEGIN on: what is compared here is what is replaced)
    const check = (k, was) => { const r = this.#sql.one.get(...this.#room, k); if (JSON.stringify(r && this.#in(r)) !== JSON.stringify(was && this.#in(was))) throw { stale: true }; };
    try {
      this.#db.exec("BEGIN IMMEDIATE");
      for (const { key, was } of del) { check(key, was); this.#sql.del.run(...this.#room, key); }
      for (const { row, was } of put) {
        check(row[this.#key], was);
        if (this.#sql.put.run(...this.#in(row), ...this.#room).changes === 0) throw Object.assign(new Error("the key is taken in another room"), { reason: "taken" });
      }
      this.#db.exec("COMMIT");
    } catch (e) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      if (e.stale || e.reason) throw e;
      throw Object.assign(e, { reason: (e.errcode & 0xff) === 19 ? "constraint" : "unavailable" });
    }
  }
  close() { clearInterval(this.#timer); this.#db.close(); }
}

/**
 * `<wcs-file path type max poll readonly>`: `value` is the file, JSON or text. A store, as the table is: written before anyone sees
 * the change, all of it or nothing (a new file takes the old one's name). The path is the markup's: no value of the state can name
 * a file. `{room}` in it is the room's name.
 */
export class File extends Component {
  static wcBindable = declare(["value"], ["value"]);
  static stores = { value: "save" };
  #file; #json; #max; #readonly; #text; #value; #timer; #seen;
  constructor({ path, type, max = "1048576", poll = "500", readonly }, { dir, room }) {
    super();
    if (!path) throw new Error("<wcs-file>: path=");
    this.#readonly = readonly !== undefined;
    if (path.includes("{room}") && !room) throw new Error(`<wcs-file path="${path}">: this app has no rooms`);
    if (room && !this.#readonly && !path.includes("{room}")) throw new Error(`<wcs-file path="${path}">: every room would write this file: put {room} in the path, or readonly`);
    const kind = type ?? (extname(path) === ".json" ? "json" : "text");
    if (kind !== "json" && kind !== "text") throw new Error(`<wcs-file type="${type}">: json or text`);
    this.#json = kind === "json";
    this.#max = +max;
    if (!(this.#max > 0) || !(+poll > 0)) throw new Error("<wcs-file>: max and poll are numbers");
    // (where it really is: neither `..` nor a link leads out of the app)
    const asked = resolve(dir, path.replaceAll("{room}", room));
    const inside = (from, to) => { if (relative(from, to).split(sep)[0] === "..") throw new Error(`<wcs-file path="${path}">: outside the app`); };
    inside(resolve(dir), asked);
    this.#file = join(realpathSync(dirname(asked)), basename(asked));
    inside(realpathSync(dir), this.#file);
    if (!this.#readonly && process.permission && !process.permission.has("fs.write", this.#file)) throw new Error(`<wcs-file path="${path}">: only files in data/ can be written: put it there, or readonly`);
    // (a file that cannot be read now is a mistake to see at the start)
    this.#take(this.#read());
    this.#timer = setInterval(() => this.#look(), +poll);
  }
  /** The text, or null when there is no such file. */
  #read() {
    let fd;
    try { fd = openSync(this.#file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
    try {
      const s = fstatSync(fd);
      if (!s.isFile()) throw new Error(`${this.#file} is not a file`);
      if (s.size > this.#max) throw new Error(`${this.#file} is larger than ${this.#max}`);
      this.#seen = this.#mark(s);
      return readFileSync(fd, "utf8");
    } finally { closeSync(fd); }
  }
  #mark(s) { return `${s.ino}/${s.size}/${s.mtimeMs}/${s.ctimeMs}`; }
  #take(text) {
    const value = text === null ? undefined : this.#json ? JSON.parse(text) : text;
    this.#text = text;
    this.#value = value;
  }
  /** Another program wrote it? What is there now, if it can be read: a file half written is looked at again. */
  #look() {
    try {
      const s = statSync(this.#file, { throwIfNoEntry: false });
      if (!s || this.#mark(s) === this.#seen) return;
      const text = this.#read();
      if (text === null || text === this.#text) return;
      this.#take(text);
      this.tell("value", this.#value);
    } catch (e) { this.#seen = undefined; if (e.message !== this.#said) console.error(`<wcs-file>: ${(this.#said = e.message)}`); }
  }
  #said;
  /** undefined: there is no file yet, and the state keeps the value it starts with. */
  get value() { return structuredClone(this.#value); }
  set value(v) { this.save(v); }
  save(v) {
    const text = this.#json ? `${JSON.stringify(v, null, 2)}\n` : v ?? "";
    if (typeof text !== "string") throw Object.assign(new Error("not a text"), { reason: "not a text" });
    if (this.#json ? JSON.stringify(v) === JSON.stringify(this.#value) : text === this.#text) return;
    if (this.#readonly) throw Object.assign(new Error(`${this.#file} is readonly`), { reason: "read-only" });
    if (Buffer.byteLength(text) > this.#max) throw Object.assign(new Error(`more than ${this.#max}`), { reason: "too large" });
    const part = join(dirname(this.#file), `.${basename(this.#file)}.${process.pid}.part`);
    try {
      const now = this.#read();
      if (now !== null && now !== this.#text) { this.#take(now); throw { stale: true, value: this.value }; }
      // (O_SYNC: on the disk before it takes the name; `fsync` is not to be had in a restricted process)
      const fd = openSync(part, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW | constants.O_SYNC, 0o600);
      try { writeFileSync(fd, text); this.#seen = undefined; } finally { closeSync(fd); }
      renameSync(part, this.#file);
    } catch (e) {
      if (e.stale) throw e;
      rmSync(part, { force: true });
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { reason: "unavailable" });
    }
    this.#text = text;
    this.#value = structuredClone(v);
  }
  close() { clearInterval(this.#timer); }
}

/**
 * `<wcs-env name type default public>`: `value` is that one variable, read once. It is the server's own: bound to a path the pages
 * share, the server does not start, unless `public` says that it may be seen. A key or a password has no tag: a component takes its name (`token-env`).
 */
export class Env extends Component {
  static wcBindable = declare(["value"]);
  #value;
  constructor({ name, type = "text", default: other, public: shown }) {
    super();
    if (!NAME.test(name ?? "")) throw new Error("<wcs-env>: name=");
    const text = process.env[name] ?? other;
    if (text === undefined) throw new Error(`<wcs-env>: the environment has no ${name}, and there is no default=`);
    // (the message names the variable, not what is in it)
    const no = () => { throw new Error(`<wcs-env>: ${name} is not a ${type}`); };
    this.#value = type === "text" ? text : type === "number" ? (text.trim() !== "" && Number.isFinite(+text) ? +text : no()) : type === "flag" ? ({ true: true, 1: true, false: false, 0: false, "": false }[text] ?? no()) : no();
    this.serverOnly = shown === undefined;
  }
  get value() { return this.#value; }
}

/** `<wcs-schedule every="ms">` / `at="HH:MM"` (the server's local time): `fired`. */
export class Schedule extends Component {
  static wcBindable = declare(["fired"]);
  #timer;
  constructor({ every, at }) {
    super();
    const next = () => {
      let ms = +every;
      if (at) { const [h, m] = at.split(":").map(Number), d = new Date(); d.setHours(h, m, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); ms = d - new Date(); }
      if (!(ms > 0)) throw new Error("<wcs-schedule>: every= or at=");
      this.#timer = setTimeout(() => { next(); this.tell("fired", { at: Date.now() }); }, ms);
    };
    next();
  }
  close() { clearTimeout(this.#timer); }
}

/** `<wcs-webhook path token-env shape>`: `received` with the body, built by `receive.<shape>` of access.js. No token or no shape: it does not start. */
export class Webhook extends Component {
  static wcBindable = declare(["received"]);
  constructor({ path, "token-env": env, shape }, { routes, room, access }) {
    super();
    if (room) throw new Error("<wcs-webhook>: not with rooms yet");
    const token = process.env[env];
    if (!token) throw new Error(`<wcs-webhook>: the environment has no ${env}`);
    const of = new Map(Object.entries(access.receive ?? {})).get(shape);
    if (!of) throw new Error(`<wcs-webhook>: access.js has no receive.${shape}`);
    const receive = receiver(of);
    routes.set(path, async (req, res) => {
      const got = Buffer.from(req.headers.authorization ?? ""), want = Buffer.from(`Bearer ${token}`);
      if (req.method !== "POST") return res.writeHead(405).end();
      if (got.length !== want.length || !timingSafeEqual(got, want)) return res.writeHead(401).end();
      let text = "";
      for await (const c of req) if ((text += c).length > 65536) return res.writeHead(413).end();
      let body;
      try { body = receive(text); } catch { return res.writeHead(400).end(); }
      // the sender hears whether it is kept, and sends again what is not
      const waits = [];
      this.dispatchEvent(Object.assign(new CustomEvent("wcs-server:received", { detail: { body } }), { waitUntil: (p) => waits.push(p) }));
      try { await Promise.all(waits); } catch (e) {
        if (!(e instanceof NotSaved)) console.error(e);
        return res.writeHead(["constraint", "taken"].includes(e?.code) ? 422 : 503).end();
      }
      res.writeHead(204).end();
    });
  }
}

export const components = { "wcs-sqlite": Sqlite, "wcs-file": File, "wcs-env": Env, "wcs-schedule": Schedule, "wcs-webhook": Webhook };
