// Research prototype: components for the server. Each is a class with `static wcBindable`, made from its tag's attributes.
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import { closeSync, constants, createReadStream, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { NotSaved, receiver } from "./dist/server.mjs";

const declare = (properties, inputs = []) => ({ protocol: "wc-bindable", version: 1, properties: properties.map((name) => ({ name, event: `wcs-server:${name}` })), inputs: inputs.map((name) => ({ name })) });
class Component extends EventTarget { tell(name, detail) { this.dispatchEvent(new CustomEvent(`wcs-server:${name}`, { detail })); } }
const NAME = /^[A-Za-z_]\w*$/;
const refused = (reason, message = reason) => Object.assign(new Error(message), { reason });

/** Where `path` of the markup really is: neither `..` nor a link leads out of the app. Written to: in data/ only, and one for each room. */
function place(tag, path, { dir, room }, readonly) {
  const no = (why) => { throw new Error(`<${tag} path="${path}">: ${why}`); };
  const or = tag === "wcs-server-file" ? ", or readonly" : "";
  if (!path) no("path=");
  if (path.includes("{room}") && !room) no("this app has no rooms");
  if (room && !readonly && !path.includes("{room}")) no(`every room would write this: put {room} in the path${or}`);
  const asked = resolve(dir, path.replaceAll("{room}", room));
  const inside = (from, to) => { if (relative(from, to).split(sep)[0] === "..") no("outside the app"); };
  inside(resolve(dir), asked);
  // (what is there of the way to it)
  let up = dirname(asked);
  while (!existsSync(up)) up = dirname(up);
  const real = join(realpathSync(up), relative(up, asked));
  inside(realpathSync(dir), real);
  if (!readonly && process.permission && !process.permission.has("fs.write", real)) no(`only what is in data/ can be written: put it there${or}`);
  return real;
}
/** All of `text` or nothing: a new file takes the old one's name. */
function replaceFile(file, text) {
  const part = join(dirname(file), `.${basename(file)}.${process.pid}.part`);
  try {
    // (O_SYNC: on the disk before it takes the name; `fsync` is not to be had in a restricted process)
    const fd = openSync(part, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW | constants.O_SYNC, 0o600);
    try { writeFileSync(fd, text); } finally { closeSync(fd); }
    renameSync(part, file);
  } catch (e) { rmSync(part, { force: true }); throw e; }
}

const files = new Map();
/**
 * One connection for the same tag in every room: a visitor costs no open file. `made`: what is made of it once. Each member hears
 * (`changed`) when another program, or a member it shares rows with, wrote.
 */
function joinFile(key, file, member, poll, make) {
  let c = files.get(key);
  if (!c) {
    const db = new DatabaseSync(file, { timeout: 1000 });
    try {
      db.exec("PRAGMA journal_mode = WAL");
      const version = db.prepare("PRAGMA data_version");
      c = { db, live: new Set(), ...make(db) };
      let seen = version.get().data_version;
      const timer = setInterval(() => {
        try { const v = version.get().data_version; if (v !== seen) { seen = v; for (const m of [...c.live]) m.changed(); } c.tick?.(); } catch (e) { console.error(e); }
      }, poll);
      c.leave = (m) => { c.live.delete(m); if (c.live.size) return; clearInterval(timer); db.close(); files.delete(key); };
    } catch (e) { db.close(); throw e; }
    files.set(key, c);
  }
  c.live.add(member);
  return c;
}
/** All that `write` does, or none of it. Nobody else writes from its start on. */
function together(db, write) {
  try { db.exec("BEGIN IMMEDIATE"); write(); db.exec("COMMIT"); } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (e.stale || e.reason) throw e;
    throw Object.assign(e, { reason: (e.errcode & 0xff) === 19 ? "constraint" : "unavailable" });
  }
}

/**
 * `<wcs-server-sqlite path table key columns index room-column shared>`: `rows` is the table, saved row by row before anyone sees a change. Bound to a list
 * of `$remote.windows` the table is never read whole. What it refuses never happened: it throws `{ reason }` (a word for the
 * page; the message is the log's), or `{ stale }` when a row is not what it was read as: the change is then done again.
 */
export class Sqlite extends Component {
  static attributes = ["path", "table", "key", "columns", "index", "poll", "room-column", "shared"];
  static wcBindable = { ...declare(["rows"], ["rows"]), properties: [{ name: "rows", event: "wcs-server:rows", getter: (e) => e.target.rows }] };
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  #db; #sql; #cols; #key; #room; #from; #texts; #file;
  /** What the tag says, looked at and nothing made. */
  static check({ path, table, key = "id", columns = "", index = "", poll = "500", "room-column": roomColumn, shared }, { dir, room }) {
    const no = (why) => { throw new Error(`<wcs-server-sqlite table="${table}">: ${why}`); };
    const cols = columns.split(/,(?![^(]*\))/).map((c) => { const [name, type] = c.trim().split(/\s+/); return { name, bool: type === "boolean" }; });
    const names = cols.map((c) => c.name), indexes = index.split(";").filter((x) => x.trim()).map((x) => x.split(",").map((n) => n.trim()));
    for (const n of [table, key, ...(roomColumn ? [roomColumn] : []), ...names, ...indexes.flat()]) if (!NAME.test(n ?? "")) no(`"${n}" is not a name`);
    if (!(+poll > 0)) no("poll is a number");
    if (room && !roomColumn && shared === undefined) no("every room would have every row: room-column, or shared");
    if (roomColumn && (!room || shared !== undefined)) no(room ? "room-column or shared, not both" : "room-column: this app has no rooms");
    return { file: place("wcs-server-sqlite", path, { dir, room: null }, false), table, key, columns, cols, names, indexes, roomColumn, poll: +poll };
  }
  constructor(attrs, where) {
    super();
    const { file, table, key, columns, cols, names, indexes, roomColumn, poll } = Sqlite.check(attrs, where);
    // one table for every room: each reads and writes its own rows only, whatever key a page sends
    const all = roomColumn ? [...names, roomColumn] : names, own = roomColumn ? `${roomColumn} = ?` : "1";
    this.#cols = cols;
    this.#room = roomColumn ? [where.room] : [];
    this.#key = key;
    this.#from = `FROM ${table} WHERE ${own}`;
    this.#file = joinFile(JSON.stringify(["sqlite", file, table, key, columns, indexes, roomColumn, poll]), file, this, poll, (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${columns}, ${roomColumn ? `${roomColumn} text not null, ` : ""}PRIMARY KEY (${key}))`);
      // (the room first, the key last: as the queries filter and sort)
      for (const x of indexes) db.exec(`CREATE INDEX IF NOT EXISTS ${[table, ...x].join("_")} ON ${table} (${[...(roomColumn ? [roomColumn] : []), ...x, key]})`);
      return { texts: new Map(), sql: {
        all: db.prepare(`SELECT ${names} ${this.#from} ORDER BY rowid`),
        one: db.prepare(`SELECT ${names} ${this.#from} AND ${key} = ?`),
        put: db.prepare(`INSERT INTO ${table} (${all}) VALUES (${all.map(() => "?")}) ON CONFLICT (${key}) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`)}${roomColumn ? ` WHERE ${table}.${roomColumn} = excluded.${roomColumn}` : ""}`),
        del: db.prepare(`DELETE ${this.#from} AND ${key} = ?`),
      } };
    });
    [this.#db, this.#sql, this.#texts] = [this.#file.db, this.#file.sql, this.#file.texts];
  }
  changed() { this.tell("rows"); }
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
    // (what is compared here is what is replaced)
    const check = (k, was) => { const r = this.#sql.one.get(...this.#room, k); if (JSON.stringify(r && this.#in(r)) !== JSON.stringify(was && this.#in(was))) throw { stale: true }; };
    together(this.#db, () => {
      for (const { key, was } of del) { check(key, was); this.#sql.del.run(...this.#room, key); }
      for (const { row, was } of put) {
        check(row[this.#key], was);
        if (this.#sql.put.run(...this.#in(row), ...this.#room).changes === 0) throw refused("taken", "the key is taken in another room");
      }
    });
    // (its own connection does not hear of it: the other rooms of a shared table)
    if (!this.#room.length) for (const m of this.#file.live) if (m !== this) setImmediate(() => { if (this.#file.live.has(m)) m.changed(); });
  }
  close() { this.#file.leave(this); }
}

/**
 * `<wcs-server-file path type max poll readonly>`: `value` is the file, JSON or text. A store, as the table is: written before anyone sees
 * the change, all of it or nothing (a new file takes the old one's name). The path is the markup's: no value of the state can name
 * a file. `{room}` in it is the room's name.
 */
export class File extends Component {
  static attributes = ["path", "type", "max", "poll", "readonly"];
  static wcBindable = declare(["value"], ["value"]);
  static stores = { value: "save" };
  #file; #json; #max; #readonly; #text; #value; #timer; #seen;
  /** What the tag says, looked at and nothing made: serve.mjs asks before there is any room. */
  static check({ path, type, max = "1048576", poll = "500", readonly }, where) {
    const o = { readonly: readonly !== undefined, max: +max, poll: +poll };
    o.file = place("wcs-server-file", path, where, o.readonly);
    const kind = type ?? (extname(path) === ".json" ? "json" : "text");
    if (kind !== "json" && kind !== "text") throw new Error(`<wcs-server-file type="${type}">: json or text`);
    if (!(o.max > 0) || !(o.poll > 0)) throw new Error("<wcs-server-file>: max and poll are numbers");
    return { ...o, json: kind === "json" };
  }
  constructor(attrs, where) {
    super();
    const o = File.check(attrs, where);
    [this.#file, this.#json, this.#max, this.#readonly] = [o.file, o.json, o.max, o.readonly];
    // (a file that cannot be read now is a mistake to see at the start)
    this.#take(this.#read());
    this.#timer = setInterval(() => this.#look(), o.poll);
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
    } catch (e) { this.#seen = undefined; if (e.message !== this.#said) console.error(`<wcs-server-file>: ${(this.#said = e.message)}`); }
  }
  #said;
  /** undefined: there is no file yet, and the state keeps the value it starts with. */
  get value() { return structuredClone(this.#value); }
  set value(v) { this.save(v); }
  save(v) {
    // (undefined: a job is taken back, and there was no file before it)
    if (v === undefined && !this.#readonly) { if (this.#text !== null) rmSync(this.#file, { force: true }); this.#text = null; this.#value = undefined; return; }
    const text = this.#json ? `${JSON.stringify(v, null, 2)}\n` : v ?? "";
    if (typeof text !== "string") throw Object.assign(new Error("not a text"), { reason: "not a text" });
    if (this.#json ? JSON.stringify(v) === JSON.stringify(this.#value) : text === this.#text) return;
    if (this.#readonly) throw Object.assign(new Error(`${this.#file} is readonly`), { reason: "read-only" });
    if (Buffer.byteLength(text) > this.#max) throw Object.assign(new Error(`more than ${this.#max}`), { reason: "too large" });
    try {
      const now = this.#read();
      if (now !== null && now !== this.#text) { this.#take(now); throw { stale: true, value: this.value }; }
      this.#seen = undefined;
      replaceFile(this.#file, text);
    } catch (e) {
      if (e.stale) throw e;
      throw Object.assign(e instanceof Error ? e : new Error(String(e)), { reason: "unavailable" });
    }
    this.#text = text;
    this.#value = structuredClone(v);
  }
  close() { clearInterval(this.#timer); }
}

/** `v` with what `first` has and it has not (a state file that got a field since). A list is as it was. */
const filled = (first, v) => {
  if ([first, v].some((x) => x === null || typeof x !== "object" || Array.isArray(x))) return v === undefined ? first : v;
  return Object.fromEntries([...new Set([...Object.keys(first), ...Object.keys(v)])].map((k) => [k, Object.hasOwn(v, k) ? filled(first[k], v[k]) : first[k]]));
};
/**
 * `<wcs-server-session path days max poll>`: `value` is kept for each room (with `mode: "single"`: each browser, or person) as one row
 * of a table, and forgotten when nobody has been there for `days`. A store: written before anyone sees the change. For what may be
 * lost one day, a cart or a form half filled in; an order belongs into a table of its own.
 */
export class Session extends Component {
  static attributes = ["path", "days", "max", "poll"];
  static wcBindable = declare(["value"], ["value"]);
  static stores = { value: "save" };
  #file; #room; #name; #max; #text = null; #first; #fits;
  static check({ path, days = "30", max = "262144", poll = "1000" }, { dir, room }) {
    const no = (why) => { throw new Error(`<wcs-server-session path="${path}">: ${why}`); };
    if (!room) no("this app has no rooms: <wcs-server-file>");
    if (path?.includes("{room}")) no("one file for all of them: without {room}");
    if (![+days, +max, +poll].every((n) => n > 0)) no("days, max and poll are numbers");
    return { file: place("wcs-server-session", path, { dir, room: null }, false), days: +days, max: +max, poll: +poll };
  }
  static #join(o, member) {
    return joinFile(JSON.stringify(["session", o.file, o.days, o.poll]), o.file, member, o.poll, (db) => {
      db.exec("CREATE TABLE IF NOT EXISTS session (id text not null, name text not null, value text not null, used integer not null, PRIMARY KEY (id, name)) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS session_used ON session (used)");
      const keep = o.days * 86400_000, each = Math.min(3600_000, keep / 4);
      const sql = {
        get: db.prepare("SELECT value FROM session WHERE id = ? AND name = ? AND used > ?"),
        put: db.prepare("INSERT INTO session (id, name, value, used) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value, used = excluded.used"),
        use: db.prepare("UPDATE session SET used = ? WHERE id = ? AND name = ?"),
        del: db.prepare("DELETE FROM session WHERE id = ? AND name = ?"),
        old: db.prepare("DELETE FROM session WHERE used <= ?"),
      };
      let next = 0;
      return { sql, keep, tick() {
        if (Date.now() < next) return;
        next = Date.now() + each;
        // (first those that are here, however long: only what nobody is in is forgotten)
        together(db, () => { for (const m of this.live) m.use?.(); sql.old.run(Date.now() - keep); });
      } };
    });
  }
  /** serve.mjs calls it at the start: what is old goes, whether or not anybody comes. */
  static start(attrs, where) { Session.#join(Session.check(attrs, where), { changed() {} }).tick(); }
  constructor(attrs, { dir, room, hub, bound, first }) {
    super();
    const o = Session.check(attrs, { dir, room });
    this.#room = room;
    this.#name = bound?.value;
    if (!this.#name) throw new Error("<wcs-server-session>: data-wcs=\"value: …\"");
    this.#max = o.max;
    this.#first = first?.(this.#name);
    this.#fits = (v) => hub?.fits(this.#name, v) ?? true;
    this.#file = Session.#join(o, this);
    this.#text = this.#read();
    this.use();
  }
  use() { this.#file.sql.use.run(Date.now(), this.#room, this.#name); }
  #read() { return this.#file.sql.get.get(this.#room, this.#name, Date.now() - this.#file.keep)?.value ?? null; }
  /** Another process of this app wrote it? (Forgotten there while somebody is here: it is written again with the next change.) */
  changed() {
    const now = this.#read();
    if (now === null || now === this.#text) return;
    this.#text = now;
    this.tell("value", this.value);
  }
  /** undefined: nothing is kept, and the state has what it starts with. */
  get value() {
    if (this.#text === null) return undefined;
    const v = filled(this.#first, JSON.parse(this.#text));
    if (this.#fits(v)) return v;
    console.error(`<wcs-server-session>: what was kept at "${this.#name}" is not as access.shape says any more: it starts anew`);
    return undefined;
  }
  set value(v) { this.save(v); }
  save(v) {
    // (undefined: a job is taken back, and there was nothing before it)
    const text = v === undefined ? null : JSON.stringify(v);
    if (text === this.#text) return;
    if (text !== null && Buffer.byteLength(text) > this.#max) throw refused("too large", `more than ${this.#max}`);
    together(this.#file.db, () => {
      const now = this.#read();
      if (now !== null && now !== this.#text) { this.#text = now; const value = this.value; throw { stale: true, ...(value === undefined ? {} : { value }) }; }
      if (text === null) this.#file.sql.del.run(this.#room, this.#name); else this.#file.sql.put.run(this.#room, this.#name, text, Date.now());
    });
    this.#text = text;
  }
  close() { this.#file.leave(this); }
}

/** What a file may be shown as. Anything else is only ever saved to the reader's disk. */
const TYPES = new Map(Object.entries({
  png: ["image/png", /^\x89PNG\r\n\x1a\n/], jpg: ["image/jpeg", /^\xff\xd8\xff/], jpeg: ["image/jpeg", /^\xff\xd8\xff/], gif: ["image/gif", /^GIF8[79]a/], webp: ["image/webp", /^RIFF[^]{4}WEBP/],
  pdf: ["application/pdf", /^%PDF-/], txt: ["text/plain; charset=utf-8"], csv: ["text/csv; charset=utf-8"], zip: ["application/zip", /^PK/],
}));
const extension = (name) => extname(name).slice(1).toLowerCase();
const typeOf = (name) => TYPES.get(extension(name))?.[0].split(";")[0] ?? "application/octet-stream";
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** A file's name as a person may give it: it is shown, and never used as a path. */
const asName = (v) => {
  if (typeof v !== "string" || !v.isWellFormed()) return null;
  const n = v.normalize("NFC").trim();
  return n && n.length <= 200 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\]/u.test(n) && !n.startsWith(".") ? n : null;
};

/** What two tags have in common: files in one directory, listed, and read at `url/<id>` by those who may enter the room. */
class Files extends Component {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "files", event: "wcs-server:files", getter: (e) => e.target.files }] };
  /** The attribute with the address serve.mjs opens for it. */
  static door = "url";
  static look(tag, { path, accept, "max-files": count = "1000", poll = "1000" }, where, readonly) {
    const no = (why) => { throw new Error(`<${tag} path="${path}">: ${why}`); };
    const o = { tag, count: +count, poll: +poll, dir: place(tag, path, where, readonly) };
    o.accept = new Set((accept ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => (/^\.[a-z0-9]+$/.test(x) ? x.slice(1) : no(`accept: "${x}" is not like .png`))));
    if (!o.accept.size) no("accept= (.png,.pdf): what may be in it");
    if (!(o.count > 0) || !(o.poll > 0)) no("max-files and poll are numbers");
    if (existsSync(o.dir) && realpathSync(o.dir) !== o.dir) no("outside the app (a link)");
    return o;
  }
  _files = new Map();
  #tag; #timer; #seen = ""; #said = "";
  constructor(o) {
    super();
    [this.#tag, this._dir, this._accept, this._count] = [o.tag, o.dir, o.accept, o.count];
  }
  _start(poll) {
    this.#look();
    if (this.#said) throw new Error(`<${this.#tag}>: ${this.#said}`);
    this.#timer = setInterval(() => { this.#look(true); this._tick(); }, poll);
  }
  _tick() {}
  _names() { return readdirSync(this._dir); }
  /** What is there now. Another program, or a person, may have put it there or taken it away. */
  #look(tell) {
    try {
      const now = this._scan(this._names().filter((n) => !n.startsWith(".")).sort());
      const before = this.#seen;
      this.#said = "";
      this._mark(now);
      if (this.#seen === before) return;
      this._files = now;
      if (tell) this.tell("files");
    } catch (e) { if (e.message !== this.#said) console.error(`<${this.#tag}>: ${(this.#said = e.message)}`); }
  }
  _mark(files = this._files) { this.#seen = [...files.values()].map((r) => `${r.id}/${r.size}/${r.at}`).sort().join("\n"); }
  /** The newest first. */
  get files() { return [...this._files.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).map((r) => ({ ...r })); }
  /** serve.mjs calls it: signed in, let into this room, `id` null for the address itself. */
  async handle(req, res, { user, id }) {
    const say = (status, text = "") => { if (!res.headersSent) res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...(status >= 400 && !req.complete ? { connection: "close" } : {}) }); res.end(text); };
    if (id === null) return this._take(req, user, say);
    return req.method === "GET" || req.method === "HEAD" ? this.#send(req, res, id, say) : say(405);
  }
  _take(_req, _user, say) { say(405); }
  async #send(req, res, id, say) {
    const r = this._files.get(id);
    if (!r) return say(404);
    let fd;
    try { fd = openSync(join(this._dir, r.id), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return say(404); }
    const s = fstatSync(fd);
    if (!s.isFile()) { closeSync(fd); return say(404); }
    // what somebody sent is never a page of this site: no script runs in it, and only a picture is shown in place
    const [type, is] = TYPES.get(extension(r.name)) ?? ["application/octet-stream"];
    const start = Buffer.alloc(16);
    readSync(fd, start, 0, 16, 0);
    const shown = type.startsWith("image/") && is.test(start.toString("latin1")), tag = `"${s.ino}-${s.size}-${Math.round(s.mtimeMs)}"`;
    const head = {
      "content-type": type, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin", "cache-control": "private, no-cache", etag: tag,
      "content-disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(r.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    };
    if (req.headers["if-none-match"] === tag) { closeSync(fd); return res.writeHead(304, head).end(); }
    res.writeHead(200, { ...head, "content-length": s.size });
    if (req.method === "HEAD" || s.size === 0) { closeSync(fd); return res.end(); }
    // (as long as it said, whatever is added to the file meanwhile)
    try { await pipeline(createReadStream(null, { fd, start: 0, end: s.size - 1 }), res); } catch { /* the reader left */ }
  }
  close() { clearInterval(this.#timer); }
}

/**
 * `<wcs-server-directory path url accept max-files poll>`: `files` is the files somebody put there, under their own names, as
 * `{ id, name, type, size, at, owner: null }`. It is only read: there is nothing in it that writes.
 */
export class Directory extends Files {
  static attributes = ["path", "url", "accept", "max-files", "poll"];
  static check(attrs, where) {
    const o = Files.look("wcs-server-directory", attrs, where, true);
    if (!statSync(o.dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`<wcs-server-directory path="${attrs.path}">: not a directory`);
    return o;
  }
  constructor(attrs, where) {
    const o = Directory.check(attrs, where);
    super(o);
    this._start(o.poll);
  }
  _scan(names) {
    const now = new Map();
    for (const n of names) {
      if (now.size >= this._count) break;
      if (!this._accept.has(extension(n)) || asName(n) !== n) continue;
      const s = lstatSync(join(this._dir, n), { throwIfNoEntry: false });
      if (s?.isFile()) now.set(n, { id: n, name: n, type: typeOf(n), size: s.size, at: Math.round(s.mtimeMs), owner: null });
    }
    return now;
  }
}

/**
 * `<wcs-server-uploads path url accept max max-files max-total poll>`: where `<wcs-upload>` sends to. `files` is what was sent, as
 * `{ id, name, type, size, at, owner }`. A POST to `url` adds, a GET of `url/<id>` reads, and a row removed from the list is a
 * file removed: what the rules of access.js say about the list's rows is what they say about the files.
 *
 * On the disk a file has the name the server made, beside `<id>.json` with the rest; the second one being there is what makes it
 * exist. A name a person sent is only shown. A request names an id, which is looked up: no path is ever made of it.
 */
export class Uploads extends Files {
  static attributes = ["path", "url", "accept", "max", "max-files", "max-total", "poll"];
  static tables = { files: { save: "save" } };
  /** What all of them hold in memory while it comes in. */
  static #held = 0;
  static #HOLD = 64 << 20;
  #max; #total; #hub; #path;
  /** Written, and not in the list yet. */
  #coming = new Map();
  /** Taken off the list: the content waits until it is sure that the job was done. */
  #gone = new Map();
  /** (as `File.check`) */
  static check(attrs, where) {
    const { path, max = String(10 << 20), "max-total": total = String(100 * max) } = attrs;
    const no = (why) => { throw new Error(`<wcs-server-uploads path="${path}">: ${why}`); };
    const o = { ...Files.look("wcs-server-uploads", attrs, where, false), max: +max, total: +total };
    if (!attrs.url) no("url=");
    if (!(o.max > 0) || !(o.total > 0)) no("max and max-total are numbers");
    if (o.max > Uploads.#HOLD / 2) no(`max is ${Uploads.#HOLD / 2} at most: a file is held in memory while it comes in`);
    return o;
  }
  constructor(attrs, { dir, room, hub, bound }) {
    const o = Uploads.check(attrs, { dir, room });
    super(o);
    [this.#max, this.#total, this.#hub, this.#path] = [o.max, o.total, hub, bound?.files];
    // (what a crash left: only names this class makes)
    for (const n of this._names()) if (/^\.[0-9a-f-]{36}\.json\.\d+\.part$/.test(n) || (ID.test(n) && !existsSync(join(this._dir, `${n}.json`)))) rmSync(join(this._dir, n), { force: true });
    this._start(o.poll);
  }
  /** (made by the first file: somebody who only looks leaves nothing behind) */
  _names() { return existsSync(this._dir) ? readdirSync(this._dir) : []; }
  _tick() { for (const [id, g] of this.#gone) if (Date.now() - g.at > 60_000) this.#forget(id); }
  _scan(names) {
    const now = new Map(), all = new Set(names);
    for (const n of names) {
      const id = n.endsWith(".json") ? n.slice(0, -5) : "";
      if (!ID.test(id) || !all.has(id)) continue;
      const s = lstatSync(join(this._dir, id), { throwIfNoEntry: false });
      if (!s?.isFile()) continue;
      // (a row it knows is as it was: only this class writes them)
      const r = this._files.get(id) ?? this.#meta(id);
      if (r) now.set(id, { id, name: r.name, type: typeOf(r.name), size: s.size, at: r.at, owner: r.owner });
    }
    return now;
  }
  #meta(id) {
    try {
      const { name, at, owner } = JSON.parse(readFileSync(join(this._dir, `${id}.json`), "utf8"));
      if (asName(name) === name && this._accept.has(extension(name)) && Number.isSafeInteger(at) && (owner === null || typeof owner === "string")) return { name, at, owner };
    } catch { /* below */ }
    console.error(`<wcs-server-uploads>: ${id}.json is not as it was written: left out`);
    return null;
  }
  #forget(id) { this.#gone.delete(id); rmSync(join(this._dir, id), { force: true }); }
  /** `undo`: the job did not come through, so what it did to the files is taken back. */
  save({ put, del }, undo) {
    if (!undo) for (const id of [...this.#gone.keys()]) this.#forget(id);
    const write = (r) => { replaceFile(join(this._dir, `${r.id}.json`), JSON.stringify({ name: r.name, at: r.at, owner: r.owner })); this._files.set(r.id, r); };
    const drop = (r) => { rmSync(join(this._dir, `${r.id}.json`)); this._files.delete(r.id); if (!this.#coming.has(r.id)) this.#gone.set(r.id, { row: r, at: Date.now() }); };
    const back = [];
    try {
      for (const { key } of del) {
        const r = this._files.get(key);
        if (!r) throw { stale: true };
        drop(r);
        back.push(() => { write(r); this.#gone.delete(r.id); });
      }
      for (const { row, was } of put) {
        // a file comes in through `url` only: a row alone makes none
        const mine = this._files.get(row.id), from = mine ?? this.#coming.get(row.id) ?? (undo ? this.#gone.get(row.id)?.row : undefined);
        if (!from) throw was ? { stale: true } : refused("no file");
        if (Object.keys(row).some((k) => k !== "name" && row[k] !== from[k])) throw refused("read-only");
        if (mine && was?.name !== mine.name) throw { stale: true };
        if (mine && row.name === mine.name) continue;
        if (asName(row.name) !== row.name || extension(row.name) !== extension(from.name)) throw refused("name");
        write({ ...from, name: row.name });
        this.#gone.delete(row.id);
        back.push(mine ? () => write(mine) : () => drop(from));
      }
    } catch (e) {
      for (const f of back.reverse()) try { f(); } catch (x) { console.error(x); }
      throw e.stale || e.reason ? e : Object.assign(e, { reason: "unavailable" });
    } finally { this._mark(); }
  }
  async _take(req, user, say) {
    const length = +(req.headers["content-length"] ?? NaN);
    // (it is told why once it has sent what it wanted to: before that it does not listen)
    const no = async (status, text) => { if (length <= Uploads.#HOLD) for await (const _ of req); say(status, text); };
    if (req.method !== "POST") return no(405);
    // (another site's page sends this person's cookie too)
    try { if (new URL(req.headers.origin).host !== req.headers.host) return no(403, "another site"); } catch { return no(403, "another site"); }
    if (!Number.isSafeInteger(length)) return say(411);
    if (length > this.#max + 65536) return no(413, "too large");
    if (Uploads.#held + length > Uploads.#HOLD) return no(503, "busy");
    Uploads.#held += length;
    try { say(...await this.#receive(req, user)); } finally { Uploads.#held -= length; }
  }
  /** What to answer, once nothing of what was refused is left. */
  async #receive(req, user) {
    let sent;
    try {
      const parts = [];
      for await (const c of req) parts.push(c);
      sent = [...(await new Response(Buffer.concat(parts), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData()).values()].filter((v) => typeof v !== "string");
    } catch { return [400, "not a form"]; }
    if (!sent.length) return [400, "no file"];
    const rows = [], at = Date.now();
    try {
      for (const f of sent) {
        const name = asName(f.name), ext = name && extension(name);
        if (!name) return [400, "name"];
        if (!this._accept.has(ext)) return [415, "type"];
        const body = Buffer.from(await f.arrayBuffer());
        if (body.length > this.#max) return [413, "too large"];
        // (not what it says it is)
        const is = TYPES.get(ext)?.[1];
        if (is && !is.test(body.subarray(0, 16).toString("latin1"))) return [415, "type"];
        const here = [...this._files.values(), ...[...this.#coming.values()].filter((r) => !this._files.has(r.id))];
        if (here.length >= this._count || here.reduce((n, r) => n + r.size, body.length) > this.#total) return [507, "full"];
        const row = { id: crypto.randomUUID(), name, type: typeOf(name), size: body.length, at, owner: user?.id == null ? null : String(user.id) };
        rows.push(row);
        this.#coming.set(row.id, row);
        mkdirSync(this._dir, { recursive: true, mode: 0o700 });
        const h = await open(join(this._dir, row.id), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW | constants.O_SYNC, 0o600);
        try { await h.writeFile(body); } finally { await h.close(); }
      }
      const r = await this.#hub.add(user, this.#path, rows);
      if (!r.ok) return [r.reason.startsWith("not saved") ? 503 : 403, r.reason];
      if (!rows.every((x) => this._files.has(x.id))) throw new Error("agreed, and not there");
      return [201, rows.map((x) => x.id).join("\n")];
    } catch (e) { console.error(e); return [503, "unavailable"]; } finally {
      for (const { id } of rows) { this.#coming.delete(id); if (!this._files.has(id) && !this.#gone.has(id)) rmSync(join(this._dir, id), { force: true }); }
    }
  }
  close() { super.close(); for (const id of [...this.#gone.keys()]) this.#forget(id); }
}

/**
 * `<wcs-server-env name type default public>`: `value` is that one variable, read once. It is the server's own: bound to a path the pages
 * share, the server does not start, unless `public` says that it may be seen. A key or a password has no tag: a component takes its name (`token-env`).
 */
export class Env extends Component {
  static attributes = ["name", "type", "default", "public"];
  static wcBindable = declare(["value"]);
  static check(attrs, _where, bind) { bind(new Env(attrs))(); }
  #value;
  constructor({ name, type = "text", default: other, public: shown }) {
    super();
    if (!NAME.test(name ?? "")) throw new Error("<wcs-server-env>: name=");
    const text = process.env[name] ?? other;
    if (text === undefined) throw new Error(`<wcs-server-env>: the environment has no ${name}, and there is no default=`);
    // (the message names the variable, not what is in it)
    const no = () => { throw new Error(`<wcs-server-env>: ${name} is not a ${type}`); };
    this.#value = type === "text" ? text : type === "number" ? (text.trim() !== "" && Number.isFinite(+text) ? +text : no()) : type === "flag" ? ({ true: true, 1: true, false: false, 0: false, "": false }[text] ?? no()) : no();
    this.serverOnly = shown === undefined;
  }
  get value() { return this.#value; }
}

/** `<wcs-server-schedule every="ms">` / `at="HH:MM"` (the server's local time): `fired`. */
export class Schedule extends Component {
  static attributes = ["every", "at"];
  static wcBindable = declare(["fired"]);
  #timer;
  constructor({ every, at }) {
    super();
    const next = () => {
      let ms = +every;
      if (at) { const [h, m] = at.split(":").map(Number), d = new Date(); d.setHours(h, m, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); ms = d - new Date(); }
      if (!(ms > 0)) throw new Error("<wcs-server-schedule>: every= or at=");
      this.#timer = setTimeout(() => { next(); this.tell("fired", { at: Date.now() }); }, ms);
    };
    next();
  }
  close() { clearTimeout(this.#timer); }
}

/** `<wcs-server-webhook url token-env shape>`: `received` with the body, built by `receive.<shape>` of access.js. No token or no shape: it does not start. */
export class Webhook extends Component {
  static attributes = ["url", "token-env", "shape"];
  static wcBindable = declare(["received"]);
  constructor({ url, "token-env": env, shape }, { routes, room, access }) {
    super();
    if (room) throw new Error("<wcs-server-webhook>: not with rooms yet");
    const token = process.env[env];
    if (!token) throw new Error(`<wcs-server-webhook>: the environment has no ${env}`);
    const of = new Map(Object.entries(access.receive ?? {})).get(shape);
    if (!of) throw new Error(`<wcs-server-webhook>: access.js has no receive.${shape}`);
    const receive = receiver(of);
    routes.set(url, async (req, res) => {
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

export const components = { "wcs-server-sqlite": Sqlite, "wcs-server-file": File, "wcs-server-session": Session, "wcs-server-directory": Directory, "wcs-server-uploads": Uploads, "wcs-server-env": Env, "wcs-server-schedule": Schedule, "wcs-server-webhook": Webhook };
