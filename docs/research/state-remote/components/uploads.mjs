// Research prototype: `<wcs-server-uploads bucket-env>`: the list is a table, the content an object in a bucket. Runs anywhere, on as many servers as the table does.
import { NAME, refused } from "./base.mjs";
import { bucketOf } from "./buckets.mjs";
import { accepted, asName, extension, Intake, taken, typeOf } from "./files.mjs";

const COLUMNS = ["id", "name", "size", "at", "owner"];
/** How long the content of a removed file is still there (a job may be taken back), and of one that never got into the list. */
const GRACE = +(process.env.UPLOADS_GRACE ?? 600_000), EACH = Math.min(60_000, GRACE);

/**
 * What is in the bucket, written down before it is there. No object is without a line here, and no line of the list without one: the
 * database sees to it (a foreign key). So a server may stop at any moment, and what it leaves is found and removed.
 *
 * `gone`: not counted any more. `due`: when to look whether the list has it; null: it has. An id beginning with "x " is being removed:
 * it was given this name in one step, which the key does not allow while the list has it, and no list can take it up again.
 */
class Ledger {
  static #all = new Map();
  static of(o, where) {
    // (a room of its own database has a ledger of its own)
    if (where.sql?.alone) return new Ledger(o, where);
    const k = JSON.stringify([o.inner["url-env"] ?? null, o.inner.path ?? null, where.dir, o.table, o.bucketEnv]);
    let l = Ledger.#all.get(k);
    if (!l) Ledger.#all.set(k, (l = new Ledger(o, where)));
    return l;
  }
  static end() { for (const l of Ledger.#all.values()) clearInterval(l.#timer); Ledger.#all.clear(); }
  #db; #t; #list; #bucket; #timer; #later; #busy = null; #said = "";
  constructor({ db, table, bucket }, { later }) { [this.#db, this.#list, this.#t, this.#bucket, this.#later] = [db, table, `${table}_content`, bucket, later]; }
  key(room, id) { return `${this.#bucket.prefix}${this.#list}/${room || "no.rooms"}/${id}`; }
  make() {
    return this.#db.make([
      `CREATE TABLE IF NOT EXISTS ${this.#t} (id text PRIMARY KEY, room text NOT NULL, size bigint NOT NULL, gone integer NOT NULL, due bigint)`,
      `CREATE INDEX IF NOT EXISTS ${this.#t}_room ON ${this.#t} (room) WHERE gone = 0`, `CREATE INDEX IF NOT EXISTS ${this.#t}_due ON ${this.#t} (due) WHERE due IS NOT NULL`,
    ]);
  }
  /** True: there is room for it, and now it has it. */
  async take(room, { id, size }, count, total) {
    const of = `FROM ${this.#t} WHERE room = $2 AND gone = 0`;
    const got = await this.#db.alone(`${this.#t} ${room}`, `INSERT INTO ${this.#t} (id, room, size, gone, due) SELECT ${["id", "room", "size", "gone", "due"].map((c, i) => `CAST($${i + 1} AS ${["text", "text", "bigint", "integer", "bigint"][i]}) AS ${c}`)} WHERE (SELECT count(*) ${of}) < $6 AND (SELECT coalesce(sum(size), 0) ${of}) + $3 <= $7 RETURNING id`, [id, room, size, 0, Date.now() + GRACE, count, total]);
    await this.#plan();
    return got.length === 1;
  }
  /** (`due` null: the list has them, unless somebody took them out of it in this very moment) */
  async mark(ids, gone, due) {
    if (!ids.length) return;
    await this.#db.query(`UPDATE ${this.#t} SET gone = $1, due = $2 WHERE id IN (${ids.map((_, i) => `$${i + 3}`)})${due === null ? " AND gone = 0" : ""}`, [gone, due, ...ids]);
    if (due !== null) await this.#plan();
  }
  async #plan() {
    if (!this.#later) return;
    const [{ due }] = await this.#db.query(`SELECT min(due) AS due FROM ${this.#t}`, []);
    this.#later(due === null ? null : +due, () => this.sweep());
  }
  put(room, id, body) { return this.#bucket.put(this.key(room, id), body); }
  get(room, id) { return this.#bucket.get(this.key(room, id)); }
  /** Every server does it; two at once do no harm. */
  sweep() { return (this.#busy ??= this.#sweep().finally(() => { this.#busy = null; })); }
  async #sweep() {
    const t = this.#t, has = `EXISTS (SELECT 1 FROM ${this.#list} WHERE ${this.#list}.id = ${t}.id)`, now = Date.now();
    try {
      await this.#db.query(`UPDATE ${t} SET gone = 0, due = NULL WHERE due <= $1 AND ${has}`, [now]);
      await this.#db.query(`UPDATE ${t} SET id = 'x ' || id, gone = 1 WHERE due <= $1 AND substr(id, 1, 2) <> 'x ' AND NOT ${has}`, [now]);
      const dead = await this.#db.query(`SELECT id, room FROM ${t} WHERE due <= $1 AND substr(id, 1, 2) = 'x ' ORDER BY due LIMIT 500`, [now]);
      for (let i = 0; i < dead.length; i += 8) await Promise.all(dead.slice(i, i + 8).map(async ({ id, room }) => { await this.#bucket.del(this.key(room, id.slice(2))); await this.#db.query(`DELETE FROM ${t} WHERE id = $1`, [id]); }));
      this.#said = "";
    } catch (e) {
      if (e.message !== this.#said) console.error(`<wcs-server-uploads>: not cleared away yet: ${(this.#said = e.message)}`);
      // (a host that sleeps: not again at once)
      if (this.#later) return void this.#later(Date.now() + EACH, () => this.sweep());
    }
    await this.#plan();
  }
  async watch() { await this.sweep(); if (!this.#later && !this.#timer) { this.#timer = setInterval(() => this.sweep().catch((e) => console.error(e.message)), EACH); this.#timer.unref?.(); } }
  /** A bucket that is not there, or not ours, is a mistake to see at the start. */
  async try() {
    const key = this.key("start.try", crypto.randomUUID());
    await this.#bucket.put(key, new TextEncoder().encode("wcstack"));
    const got = await this.#bucket.get(key), text = got && (await new Response(got.body).text());
    await this.#bucket.del(key);
    if (text !== "wcstack") throw new Error("the bucket does not give back what it was given");
  }
}

/**
 * `<wcs-server-uploads bucket-env url-env|path table url accept max max-files max-total>` over `Rows` (`Postgres` or `Sqlite`): the same
 * list and the same rules as on a disk. The server hands the content through: it asks each time who it is, and the bucket is open to nobody else.
 */
export const uploadsIn = (Rows) => class BucketUploads extends Intake {
  static local = Rows.local;
  static many = Rows.many;
  static attributes = ["bucket-env", Rows.many ? "url-env" : "path", "table", "url", "accept", "max", "max-files", "max-total"];
  static tables = { files: { save: "save", ordered: true } };
  static check(attrs, where) {
    const { table = "files", "bucket-env": bucketEnv, "max-files": count = "1000" } = attrs, no = (why) => { throw new Error(`<wcs-server-uploads table="${table}">: ${why}`); };
    if (!NAME.test(table)) no("table is a name");
    if (!(+count > 0)) no("max-files is a number");
    const own = Rows.many ? "url-env" : "path", inner = { [own]: attrs[own], table, key: "id", columns: `id text REFERENCES ${table}_content (id), name text NOT NULL, size integer NOT NULL, at integer NOT NULL, owner text`, ...(where.room ? { "room-column": "room" } : {}) };
    const o = { accept: accepted(attrs.accept, no), count: +count, ...taken(attrs, where, no), inner, table, bucketEnv, bucket: bucketOf("wcs-server-uploads", bucketEnv, where.bindings) };
    Rows.check(inner, where);
    return o;
  }
  static async start(attrs, where) {
    const o = BucketUploads.check(attrs, where), ledger = Ledger.of({ ...o, db: Rows.plain(o.inner, where) }, where);
    await ledger.make();
    await Rows.start?.(o.inner, where);
    if (!where.sql?.alone) await ledger.try();
    await ledger.watch();
  }
  static rooms(attrs, where) { return Rows.rooms(BucketUploads.check(attrs, where).inner, where); }
  static end() { Ledger.end(); return Rows.end?.(); }
  #rows; #room_; #ledger; #gone = new Map();
  ready;
  constructor(attrs, where) {
    const o = BucketUploads.check(attrs, where);
    super({ ...o, hub: where.hub, list: where.bound?.files });
    this.#room_ = where.room ?? "";
    this.#ledger = Ledger.of({ ...o, db: Rows.plain(o.inner, where) }, where);
    this.#rows = new Rows(o.inner, { ...where, bound: { rows: where.bound?.files } });
    this.#rows.addEventListener("wcs-server:rows", () => { this.#look(); this.tell("files"); });
    this.ready = (async () => { await this.#rows.ready; this.#look(); })();
  }
  #look() { this._files = new Map(this.#rows.rows.map((r) => [r.id, { id: r.id, name: r.name, type: typeOf(r.name), size: r.size, at: r.at, owner: r.owner ?? null }])); }
  _room(row) { return this.#ledger.take(this.#room_, row, this._count, this._total); }
  _keep(row, body) { return this.#ledger.put(this.#room_, row.id, body); }
  // (nobody will ask for it any more: should its row come after all, the key refuses it)
  async _drop(id) { try { await this.#ledger.mark([id], 1, Date.now()); if (!this.#gone.has(id)) this.#ledger.sweep().catch(() => {}); } catch (e) { console.error(e.message); } }
  async _open(r) {
    return { size: r.size, tag: `"${r.id}"`, body: async () => {
      try {
        const got = await this.#ledger.get(this.#room_, r.id);
        if (got?.size === r.size) return got.body;
        await got?.body?.cancel();
        console.error(`<wcs-server-uploads>: ${r.id}: ${got ? `${got.size} bytes, not ${r.size}` : "not in the bucket"}`);
      } catch (e) { console.error(e.message); }
      return null;
    } };
  }
  async save({ put, del }, undo) {
    if (!undo) this.#gone.clear();
    const row = (r) => r && Object.fromEntries(COLUMNS.map((c) => [c, r[c] ?? null])), fresh = [];
    for (const { row: r, was } of put) {
      // a file comes in through `url` only: a row alone makes none
      const mine = this._files.get(r.id), from = mine ?? this._coming.get(r.id) ?? (undo ? this.#gone.get(r.id) : undefined);
      if (!from) throw was ? { stale: true } : refused("no file");
      if (Object.keys(r).some((k) => k !== "name" && r[k] !== from[k])) throw refused("read-only");
      if (asName(r.name) !== r.name || extension(r.name) !== extension(from.name)) throw refused("name");
      if (!mine) fresh.push(r.id);
    }
    const ids = del.map((d) => d.key), soon = () => Date.now() + GRACE;
    try {
      // (first when to look, then the change: whatever happens in between, somebody looks)
      await this.#ledger.mark(ids, 1, soon());
      if (undo) await this.#ledger.mark(fresh, 0, soon());
      await this.#rows.save({ put: put.map((p) => ({ row: row(p.row), was: row(p.was) })), del: del.map((d) => ({ key: d.key, was: row(d.was) })) }, undo);
    } catch (e) {
      this.#look();
      await this.#ledger.mark(ids, 0, soon()).catch((x) => console.error(x.message));
      throw e.stale || e.reason ? e : Object.assign(e, { reason: "unavailable" });
    }
    for (const id of ids) { const r = this._files.get(id); if (r) this.#gone.set(id, r); }
    this.#look();
    await this.#ledger.mark(fresh, 0, null).catch((x) => console.error(x.message));
  }
  close() { this.#rows.close(); }
};
