// Research prototype: components for the server. Each is a class with `static wcBindable`, made from its tag's attributes.
import { DatabaseSync } from "node:sqlite";
import { timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { receiver } from "./dist/server.mjs";

const declare = (properties, inputs = []) => ({ protocol: "wc-bindable", version: 1, properties: properties.map((name) => ({ name, event: `wcs-server:${name}` })), inputs: inputs.map((name) => ({ name })) });
class Component extends EventTarget { tell(name, detail) { this.dispatchEvent(new CustomEvent(`wcs-server:${name}`, { detail })); } }
const NAME = /^[A-Za-z_]\w*$/;

/** `<wcs-sqlite file table key columns>`: `rows` is the table. What the database refuses is taken back from the state. */
export class Sqlite extends Component {
  static wcBindable = declare(["rows", "error"], ["rows"]);
  #db; #sql; #cols; #key; #rows = []; #error = null; #seen; #timer; #room;
  constructor({ file, table, key = "id", columns, poll = "500", "room-column": roomColumn }, { dir, room }) {
    super();
    this.#cols = columns.split(/,(?![^(]*\))/).map((c) => { const [name, type] = c.trim().split(/\s+/); return { name, bool: type === "boolean" }; });
    for (const n of [table, key, ...(roomColumn ? [roomColumn] : []), ...this.#cols.map((c) => c.name)]) if (!NAME.test(n)) throw new Error(`<wcs-sqlite>: "${n}" is not a name`);
    const names = this.#cols.map((c) => c.name);
    // one table for every room: each reads and writes its own rows only, whatever key a page sends
    const all = roomColumn ? [...names, roomColumn] : names, own = roomColumn ? `${roomColumn} = ?` : "1";
    this.#room = roomColumn ? [room] : [];
    this.#key = key;
    this.#db = new DatabaseSync(resolve(dir, file));
    this.#db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS ${table} (${columns}, ${roomColumn ? `${roomColumn} text not null, ` : ""}PRIMARY KEY (${key}))`);
    this.#sql = {
      all: this.#db.prepare(`SELECT ${names} FROM ${table} WHERE ${own} ORDER BY rowid`),
      put: this.#db.prepare(`INSERT INTO ${table} (${all}) VALUES (${all.map(() => "?")}) ON CONFLICT (${key}) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`)}${roomColumn ? ` WHERE ${table}.${roomColumn} = excluded.${roomColumn}` : ""}`),
      del: this.#db.prepare(`DELETE FROM ${table} WHERE ${key} = ? AND ${own}`),
      version: this.#db.prepare("PRAGMA data_version"),
    };
    this.#seen = this.#sql.version.get().data_version;
    this.#rows = this.#read();
    // another program wrote the file
    this.#timer = setInterval(() => { const v = this.#sql.version.get().data_version; if (v !== this.#seen) { this.#seen = v; this.#reload(); } }, +poll);
  }
  #read() { return this.#sql.all.all(...this.#room).map((r) => Object.fromEntries(this.#cols.map((c) => [c.name, c.bool ? !!r[c.name] : r[c.name]]))); }
  #reload() { this.#rows = this.#read(); this.tell("rows", this.#rows); }
  #fail(message) { if (message !== this.#error) this.tell("error", (this.#error = message)); }
  get error() { return this.#error; }
  get rows() { return this.#rows; }
  set rows(rows) {
    const before = new Map(this.#rows.map((r) => [r[this.#key], JSON.stringify(r)]));
    try {
      this.#db.exec("BEGIN IMMEDIATE");
      for (const r of rows) {
        const row = Object.fromEntries(this.#cols.map((c) => [c.name, r[c.name] ?? null]));
        if (before.get(row[this.#key]) !== JSON.stringify(row) && this.#sql.put.run(...this.#cols.map((c) => (c.bool ? +!!row[c.name] : row[c.name])), ...this.#room).changes === 0) throw new Error("the key is taken in another room");
        before.delete(row[this.#key]);
      }
      for (const k of before.keys()) this.#sql.del.run(k, ...this.#room);
      this.#db.exec("COMMIT");
    } catch (e) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      // (the message names tables and constraints: the log's, not the pages')
      console.error(`<wcs-sqlite>: ${e.message}`);
      this.#fail(e.errcode === undefined ? "taken" : (e.errcode & 0xff) === 19 ? "constraint" : "unavailable");
      this.#reload();
      return;
    }
    this.#rows = structuredClone(rows);
    this.#fail(null);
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
      this.tell("received", { body });
      res.writeHead(202).end();
    });
  }
}

export const components = { "wcs-sqlite": Sqlite, "wcs-schedule": Schedule, "wcs-webhook": Webhook };
