// Research prototype: components for the server. Each is a class with `static wcBindable`, made from its tag's attributes.
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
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

export const components = { "wcs-sqlite": Sqlite, "wcs-schedule": Schedule, "wcs-webhook": Webhook };
