// Research prototype: what is kept in SQLite. Runs anywhere a host gives it one (`where.sql`).
import { Component, declare, NAME, columnsOf, indexesOf, kept, missing, refused, textual } from "./base.mjs";

/**
 * What a host gives the tables (`where.sql`): `open(file)` a connection, `place(tag, path, where)` where the file is, `files` the open ones.
 * run/ has one over node:sqlite (Node.js, Bun and Deno have it) and one over a Durable Object's own SQLite.
 */
let usual;
/** The host of a component made without one. */
export const useSql = (sql) => { usual = sql; };
/**
 * One connection for the same tag in every room: a visitor costs no open file. `made`: what is made of it once. Each member hears
 * (`changed`) when another program, or a member it shares rows with, wrote.
 */
function joinFile({ open, files }, key, file, member, poll, make) {
  let c = files.get(key);
  if (!c) {
    const db = open(file);
    try {
      c = { db, live: new Set(), ...make(db) };
      // (`version` null: nobody else can write)
      let seen = db.version?.();
      const timer = db.version ? setInterval(() => {
        try { const v = db.version(); if (v !== seen) { seen = v; for (const m of [...c.live]) m.changed(); } c.tick?.(); } catch (e) { console.error(e); }
      }, poll) : null;
      c.leave = (m) => { c.live.delete(m); if (c.live.size) return; clearInterval(timer); db.close(); files.delete(key); };
    } catch (e) { db.close(); throw e; }
    files.set(key, c);
  }
  c.live.add(member);
  return c;
}
/** All that `write` does, or none of it. Nobody else writes from its start on. */
function together(db, write) {
  try { db.together(write); } catch (e) {
    if (e.stale || e.reason) throw e;
    throw Object.assign(e, { reason: (e.errcode & 0xff) === 19 || /constraint/i.test(e.message) ? "constraint" : "unavailable" });
  }
}

/**
 * `<wcs-server-sqlite path table key columns index room-column shared>`: `rows` is the table, saved row by row before anyone sees a change. Bound to a list
 * of `$remote.windows` the table is never read whole. What it refuses never happened: it throws `{ reason }` (a word for the
 * page; the message is the log's), or `{ stale }` when a row is not what it was read as: the change is then done again.
 */
export class Sqlite extends Component {
  static local = true;
  static attributes = ["path", "table", "key", "columns", "index", "poll", "room-column", "shared"];
  static wcBindable = { ...declare(["rows"], ["rows"]), properties: [{ name: "rows", event: "wcs-server:rows", getter: (e) => e.target.rows }] };
  static tables = { rows: { find: "find", get: "get", save: "save" } };
  #db; #sql; #cols; #key; #room; #from; #texts; #file;
  /** What the tag says, looked at and nothing made. */
  static check({ path, table, key = "id", columns = "", index = "", poll = "500", "room-column": roomColumn, shared }, where) {
    const { room, sql = usual } = where;
    const no = (why) => { throw new Error(`<wcs-server-sqlite table="${table}">: ${why}`); };
    const cols = columnsOf(columns), names = cols.map((c) => c.name), indexes = indexesOf(index);
    for (const n of [table, key, ...(roomColumn ? [roomColumn] : []), ...names, ...indexes.flat()]) if (!NAME.test(n ?? "")) no(`"${n}" is not a name`);
    if (!(+poll > 0)) no("poll is a number");
    if (room && !roomColumn && shared === undefined) no("every room would have every row: room-column, or shared");
    if (roomColumn && (!room || shared !== undefined)) no(room ? "room-column or shared, not both" : "room-column: this app has no rooms");
    if (room && shared !== undefined && sql.alone) no(`shared: ${sql.alone}`);
    return { sql, file: sql.place("wcs-server-sqlite", path, where), table, key, columns, cols, names, indexes, roomColumn, poll: +poll };
  }
  /** (as `Postgres.plain`) Nobody else writes in between: it is one step. */
  static plain(attrs, where) {
    const { sql = usual } = where, file = sql.place("wcs-server-sqlite", attrs.path, where), { db, texts } = joinFile(sql, JSON.stringify(["plain", file]), file, { changed() {} }, 60_000, () => ({ texts: new Map() }));
    const query = async (text, args) => {
      const order = [], q = text.replace(/\$(\d+)/g, (_, n) => { order.push(args[n - 1]); return "?"; });
      if (!texts.has(q)) texts.set(q, db.prepare(q));
      return texts.get(q).all(...order);
    };
    return { query, alone: (_name, text, args) => query(text, args), async make(all) { together(db, () => { for (const q of all) db.exec(q); }); } };
  }
  /** What is wrong with the table is seen at the start, not when somebody enters the first room. */
  static start(attrs, where) { new Sqlite(attrs, where).close(); }
  /** The rooms that have rows. */
  static async rooms(attrs, where) { const c = attrs["room-column"]; return c ? (await Sqlite.plain(attrs, where).query(`SELECT DISTINCT ${c} AS room FROM ${attrs.table}`, [])).map((r) => r.room) : []; }
  constructor(attrs, where) {
    super();
    const { sql, file, table, key, columns, cols, names, indexes, roomColumn, poll } = Sqlite.check(attrs, where);
    // one table for every room: each reads and writes its own rows only, whatever key a page sends
    if (roomColumn && typeof where.room !== "string") throw new Error("<wcs-server-sqlite>: which room?");
    const all = roomColumn ? [...names, roomColumn] : names, own = roomColumn ? `${roomColumn} = ?` : "1";
    // (a key is one room's: whether another room has the same is neither in its way nor told)
    const keys = roomColumn ? [key, roomColumn] : [key];
    this.#cols = cols;
    this.#room = roomColumn ? [where.room] : [];
    this.#key = key;
    this.#from = `FROM ${table} WHERE ${own}`;
    this.#file = joinFile(sql, JSON.stringify(["sqlite", file, table, key, columns, indexes, roomColumn, poll]), file, this, poll, (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${columns}, ${roomColumn ? `${roomColumn} text not null, ` : ""}PRIMARY KEY (${keys}))`);
      const has = db.prepare(`SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk`).all(table).map((r) => r.name);
      if (has.join() !== keys.join()) throw new Error(`<wcs-server-sqlite table="${table}">: it was made with the key (${has}), and needs (${keys}): make it anew and copy the rows`);
      const no = (why) => { throw new Error(`<wcs-server-sqlite table="${table}">: ${why}`); };
      const there = db.prepare("SELECT name, type, \"notnull\" AS must, dflt_value AS other, pk FROM pragma_table_info(?)").all(table).map((c) => ({ name: c.name, type: c.type, must: !!c.must && c.other === null && !c.pk }));
      for (const c of missing(no, there, cols, roomColumn ? [roomColumn] : [], () => !!db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get(), where.empty)) {
        // (two servers over one file: the other one may have been first)
        try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${c.name} ${c.type} ${c.rest}`); } catch (e) { if (!/duplicate column/i.test(e.message)) no(`"${c.name}" is new, and cannot be added: ${e.message}`); }
      }
      // (the room first, the key last: as the queries filter and sort)
      for (const x of indexes) db.exec(`CREATE INDEX IF NOT EXISTS ${[table, ...x].join("_")} ON ${table} (${[...(roomColumn ? [roomColumn] : []), ...x, key]})`);
      return { texts: new Map(), sql: {
        all: db.prepare(`SELECT ${names} ${this.#from} ORDER BY rowid`),
        one: db.prepare(`SELECT ${names} ${this.#from} AND ${key} = ?`),
        put: db.prepare(`INSERT INTO ${table} (${all}) VALUES (${all.map(() => "?")}) ON CONFLICT (${keys}) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`)}`),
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
    if (put.some(({ row }) => !textual(row, this.#cols.map((c) => c.name)))) throw refused("constraint");
    // (what is compared here is what is replaced)
    const check = (k, was) => { const r = this.#sql.one.get(...this.#room, k); if (JSON.stringify(r && this.#in(r)) !== JSON.stringify(was && this.#in(was))) throw { stale: true }; };
    together(this.#db, () => {
      for (const { key, was } of del) { check(key, was); this.#sql.del.run(...this.#room, key); }
      for (const { row, was } of put) {
        check(row[this.#key], was);
        this.#sql.put.run(...this.#in(row), ...this.#room);
      }
    });
    // (its own connection does not hear of it: the other rooms of a shared table)
    if (!this.#room.length) for (const m of this.#file.live) if (m !== this) setImmediate(() => { if (this.#file.live.has(m)) m.changed(); });
  }
  close() { this.#file.leave(this); }
}

/**
 * `<wcs-server-session path days max poll>`: `value` is kept for each room (with `mode: "single"`: each browser, or person) as one row
 * of a table, and forgotten when nobody has been there for `days`. A store: written before anyone sees the change. For what may be
 * lost one day, a cart or a form half filled in; an order belongs into a table of its own.
 */
export class Session extends Component {
  static local = true;
  static attributes = ["path", "days", "max", "poll"];
  static wcBindable = declare(["value"], ["value"]);
  static stores = { value: "save" };
  #file; #room; #name; #max; #text = null; #first; #fits;
  static check({ path, days = "30", max = "262144", poll = "1000" }, where) {
    const { room, sql = usual } = where;
    const no = (why) => { throw new Error(`<wcs-server-session path="${path}">: ${why}`); };
    if (!room) no("this app has no rooms: <wcs-server-file>");
    if (path?.includes("{room}")) no("one file for all of them: without {room}");
    if (![+days, +max, +poll].every((n) => n > 0)) no("days, max and poll are numbers");
    return { sql, file: sql.place("wcs-server-session", path, where), days: +days, max: +max, poll: +poll };
  }
  static #join(o, member) {
    return joinFile(o.sql, JSON.stringify(["session", o.file, o.days, o.poll]), o.file, member, o.poll, (db) => {
      db.exec("CREATE TABLE IF NOT EXISTS session (id text not null, name text not null, value text not null, used integer not null, PRIMARY KEY (id, name)) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS session_used ON session (used)");
      const keep = o.days * 86400_000, each = Math.min(3600_000, keep / 4);
      const sql = {
        get: db.prepare("SELECT value FROM session WHERE id = ? AND name = ? AND used > ?"),
        put: db.prepare("INSERT INTO session (id, name, value, used) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value, used = excluded.used"),
        use: db.prepare("UPDATE session SET used = ? WHERE id = ? AND name = ?"),
        del: db.prepare("DELETE FROM session WHERE id = ? AND name = ?"),
        old: db.prepare("DELETE FROM session WHERE used <= ?"),
        rooms: db.prepare("SELECT DISTINCT id FROM session WHERE used > ?"),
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
  static start(attrs, where) {
    const o = Session.check(attrs, where);
    // (a store of one room ends with it: when, is asked for by its host)
    if (o.sql.alone) return void o.sql.until(o.days * 86400_000);
    Session.#join(o, { changed() {} }).tick();
  }
  static rooms(attrs, where) {
    const o = Session.check(attrs, where), c = Session.#join(o, { changed() {} });
    return c.sql.rooms.all(Date.now() - c.keep).map((r) => r.id);
  }
  constructor(attrs, where) {
    super();
    const o = Session.check(attrs, where), { room, hub, bound, first } = where;
    this.#room = room;
    this.#name = bound?.value;
    if (!this.#name) throw new Error("<wcs-server-session>: data-wcs=\"value: …\"");
    this.#max = o.max;
    this.#first = first?.(this.#name);
    this.#fits = (v) => hub?.fits(this.#name, v) ?? true;
    this.#file = Session.#join(o, this);
    this.#text = this.#read();
  }
  #here = false;
  /** Somebody is here (not only the server's clock): what is kept is kept longer. (What is over stays over.) */
  visited() { this.#here = true; this.use(); }
  use() { if (this.#here && this.#text !== null) this.#file.sql.use.run(Date.now(), this.#room, this.#name); }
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
    return kept(this.#text, this.#first, this.#fits, this.#name);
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
