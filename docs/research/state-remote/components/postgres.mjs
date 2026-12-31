// Research prototype: what is kept in PostgreSQL (Amazon RDS / Aurora, Cloud SQL, Azure Database for PostgreSQL): for an app on several
// servers at once. What was read is compared with what is there before it is written over; who else has it is told by NOTIFY.
import pg from "pg";
import { columnsOf, Component, declare, indexesOf, kept, missing, NAME, refused, textual } from "./base.mjs";

const CHANNEL = "wcs_state", TYPES = { text: `text COLLATE "C"`, integer: "bigint", real: "double precision", boolean: "boolean" };
// (`integer` is 64 bits here as in SQLite, and a number in the state)
const types = { getTypeParser: (oid, format) => (oid === 20 ? Number : pg.types.getTypeParser(oid, format)) };
/** How often the connection that listens is asked whether it is there (ms), and how long it may take to answer. */
const BEAT = +(process.env.PG_BEAT ?? 10_000);
/** A column as it is written: PostgreSQL makes `createdAt` another name without the quotes. */
const q = (name) => `"${name}"`;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** The connections to one database, and who in this process has what of it. */
class Link {
  static #all = new Map();
  static of(tag, env) {
    const url = process.env[env ?? ""];
    if (!env || !NAME.test(env)) throw new Error(`<${tag}>: url-env= names the variable that has the address`);
    if (!url) throw new Error(`<${tag}>: the environment has no ${env}`);
    let l = Link.#all.get(url);
    if (!l) Link.#all.set(url, (l = new Link(url)));
    return l;
  }
  static async end() { const all = [...Link.#all.values()]; Link.#all.clear(); await Promise.all(all.map((l) => l.#end())); }
  /** This process: it is not told of what it wrote. */
  #id = crypto.randomUUID();
  #members = new Map();
  #options; #pool; #ear; #ended = false; #heard;
  constructor(url) {
    this.#options = { connectionString: url, types, connectionTimeoutMillis: 5000, keepAlive: true, application_name: "wcstack" };
    this.#pool = new pg.Pool({ ...this.#options, max: +(process.env.PG_CONNECTIONS ?? 8), statement_timeout: 5000, lock_timeout: 3000, query_timeout: 8000 });
    // (a connection that breaks while nobody uses it)
    this.#pool.on("error", (e) => console.error(e.message));
    // (and one that breaks while somebody does: the query says so, but an event nobody hears would end the process)
    this.#pool.on("connect", (c) => c.on("error", () => {}));
  }
  /** Resolves once changes of others are heard: what is read after that is not missed. */
  heard() { return (this.#heard ??= this.#listen().catch((e) => { this.#heard = undefined; throw e; })); }
  async #listen() {
    const c = new pg.Client(this.#options);
    let over = false;
    const lost = () => { if (over) return; over = true; if (this.#ear === c) this.#ear = null; if (!this.#ended && this.#heard) this.#again(); };
    c.on("error", lost);
    c.on("end", lost);
    c.on("notification", ({ payload }) => {
      const i = payload.indexOf(" ");
      if (payload.slice(0, i) !== this.#id) for (const m of this.#members.get(payload.slice(i + 1)) ?? []) m.changed();
    });
    try { await c.connect(); await c.query(`LISTEN ${CHANNEL}`); } catch (e) { over = true; c.end().catch(() => {}); throw e; }
    if (this.#ended) return c.end();
    this.#ear = c;
    // (a connection may die without a word: a gateway that forgot it. Then nothing is heard any more, and nothing says so)
    const beat = setInterval(async () => {
      if (over) return clearInterval(beat);
      let late;
      try { await Promise.race([c.query("SELECT 1"), new Promise((_, no) => { late = setTimeout(() => no(new Error("no answer")), BEAT); })]); } catch (e) {
        clearInterval(beat);
        if (over) return;
        console.error(`PostgreSQL: the connection that listens is gone: ${e.message}`);
        lost();
        c.connection?.stream?.destroy();
      } finally { clearTimeout(late); }
    }, BEAT);
    beat.unref();
  }
  async #again() {
    for (let n = 0; !this.#ended; n++) {
      await wait(Math.min(200 * 2 ** n, 5000));
      try { await this.#listen(); } catch (e) { console.error(`PostgreSQL: ${e.message}`); continue; }
      // (whatever was said meanwhile)
      for (const all of this.#members.values()) for (const m of all) m.changed();
      return;
    }
  }
  join(name, member) { let s = this.#members.get(name); if (!s) this.#members.set(name, (s = new Set())); s.add(member); }
  leave(name, member) { const s = this.#members.get(name); s?.delete(member); if (s && !s.size) this.#members.delete(name); }
  async query(text, args) { return (await this.#pool.query(text, args)).rows; }
  /** All that `write` does, or none of it; `name`: whom it is about. */
  async together(name, member, write) {
    let c, sent = false;
    try {
      c = await this.#pool.connect();
      await c.query("BEGIN");
      await write((text, args) => c.query(text, args));
      if (name) await c.query("SELECT pg_notify($1, $2)", [CHANNEL, `${this.#id} ${name}`]);
      sent = true;
      await c.query("COMMIT");
      c.release();
    } catch (e) {
      // (a connection that is not sound any more does not go back)
      if (c) await c.query("ROLLBACK").then(() => c.release(), (x) => c.release(x));
      if (e.stale || e.reason) throw e;
      // (it may have been saved: whoever has it here looks)
      if (sent && name) setTimeout(() => { for (const m of this.#members.get(name) ?? []) m.changed(); }, 200);
      // two servers at once, and this one is to begin again
      if (e.code === "40P01" || e.code === "40001" || e.code === "55P03") throw { stale: true };
      throw Object.assign(e, { reason: /^2[23]/.test(e.code ?? "") ? "constraint" : "unavailable" });
    }
    if (name) for (const m of this.#members.get(name) ?? []) if (m !== member) setImmediate(() => m.changed());
  }
  /** Makes what is not there yet; one server at a time. */
  async make(sql) { await this.together(null, null, async (q) => { await q("SELECT pg_advisory_xact_lock(hashtext($1))", [CHANNEL]); for (const s of sql) await q(s); }); }
  async #end() { this.#ended = true; await Promise.allSettled([this.#ear?.end(), this.#pool.end()]); }
}
/** One after another: a reading that began before a change was saved does not come after it. */
class Turns { #last = Promise.resolve(); take(fn) { const r = this.#last.then(fn); this.#last = r.catch(() => {}); return r; } }

/**
 * `<wcs-server-postgres url-env table key columns index room-column shared>`: as `<wcs-server-sqlite>`, with the same attributes but
 * `path` and `poll`. Column types: text, integer, real, boolean.
 */
export class Postgres extends Component {
  /** Several servers may have it at once. */
  static many = true;
  static attributes = ["url-env", "table", "key", "columns", "index", "room-column", "shared"];
  static wcBindable = { ...declare(["rows"], ["rows"]), properties: [{ name: "rows", event: "wcs-server:rows", getter: (e) => e.target.rows }] };
  static tables = { rows: { find: "find", get: "get", save: "save", ordered: true } };
  static check({ "url-env": env, table, key = "id", columns = "", index = "", "room-column": roomColumn, shared }, { room }) {
    const no = (why) => { throw new Error(`<wcs-server-postgres table="${table}">: ${why}`); };
    const cols = columnsOf(columns), names = cols.map((c) => c.name), indexes = indexesOf(index);
    for (const n of [table, key, ...(roomColumn ? [roomColumn] : []), ...names, ...indexes.flat()]) if (!NAME.test(n ?? "")) no(`"${n}" is not a name`);
    for (const c of cols) if (!Object.hasOwn(TYPES, c.type)) no(`"${c.name} ${c.type}": ${Object.keys(TYPES).join(", ")}`);
    if (!names.includes(key)) no(`"${key}" is not in columns`);
    if (room && !roomColumn && shared === undefined) no("every room would have every row: room-column, or shared");
    if (roomColumn && (!room || shared !== undefined)) no(room ? "room-column or shared, not both" : "room-column: this app has no rooms");
    return { link: Link.of("wcs-server-postgres", env), table, key, cols, names, indexes, roomColumn };
  }
  /** The database itself: `query(text, args)`, `make(sql)`, and `alone(name, text, args)`: nobody else does what has this name meanwhile. */
  static plain(attrs) {
    const link = Link.of("wcs-server-postgres", attrs["url-env"]);
    return {
      query: (text, args) => link.query(text, args), make: (sql) => link.make(sql),
      async alone(name, text, args) { let rows; await link.together(null, null, async (q) => { await q("SELECT pg_advisory_xact_lock(hashtext($1))", [name]); rows = (await q(text, args)).rows; }); return rows; },
    };
  }
  static async start(attrs, where) {
    const { link, table, key, cols, indexes, roomColumn } = Postgres.check(attrs, where), keys = roomColumn ? [key, roomColumn] : [key];
    const no = (why) => { throw new Error(`<wcs-server-postgres table="${table}">: ${why}`); }, of = (c) => `${q(c.name)} ${TYPES[c.type]} ${c.rest}`, room = roomColumn && q(roomColumn);
    // (`wcs_at`: the order they came in, which SQLite has as `rowid`; an index has empty values where SQLite has them, first)
    await link.make([`CREATE TABLE IF NOT EXISTS ${table} (${[...cols.map(of), ...(roomColumn ? [`${room} text NOT NULL`] : []), "wcs_at bigint GENERATED ALWAYS AS IDENTITY", `PRIMARY KEY (${keys.map(q)})`].join(", ")})`]);
    const has = (await link.query("SELECT a.attname AS name FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = to_regclass($1) AND i.indisprimary ORDER BY array_position(i.indkey::int2[], a.attnum)", [table])).map((r) => r.name);
    if (has.join() !== keys.join()) throw new Error(`<wcs-server-postgres table="${table}">: it has the key (${has}), and needs (${keys}): ALTER TABLE ${table} DROP CONSTRAINT …, ADD PRIMARY KEY (${keys})`);
    const there = await link.query("SELECT attname AS name, format_type(atttypid, atttypmod) AS type, attnotnull AND NOT atthasdef AND attidentity = '' AS must FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped", [table]);
    const [{ some }] = await link.query(`SELECT EXISTS (SELECT 1 FROM ${table}) AS some`);
    for (const c of missing(no, there, cols, [roomColumn, "wcs_at"], () => some, where.empty)) await link.make([`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${of(c)}`]).catch((e) => no(`"${c.name}" is new, and cannot be added: ${e.message}`));
    await link.make([
      ...(roomColumn ? [`CREATE INDEX IF NOT EXISTS ${table}_${roomColumn} ON ${table} (${room}, wcs_at)`] : []),
      ...indexes.map((x) => `CREATE INDEX IF NOT EXISTS ${[table, ...x].join("_")} ON ${table} (${[...(roomColumn ? [room] : []), ...[...x, key].map((n) => `${q(n)} NULLS FIRST`)]})`),
    ]);
  }
  static async rooms(attrs, where) { const { link, table, roomColumn } = Postgres.check(attrs, where); return roomColumn ? (await link.query(`SELECT DISTINCT ${q(roomColumn)} AS room FROM ${table}`)).map((r) => r.room) : []; }
  static end = Link.end;
  /** Where a row is in the order they came in. */
  #at = new WeakMap();
  #o; #room; #name; #whole; #rows = []; #turns = new Turns(); #asked = false; #closed = false;
  /** Read, and told of changes: serve.mjs waits for it before it binds this. */
  ready;
  constructor(attrs, where) {
    super();
    this.#o = Postgres.check(attrs, where);
    if (this.#o.roomColumn && typeof where.room !== "string") throw new Error("<wcs-server-postgres>: which room?");
    this.#room = this.#o.roomColumn ? where.room : null;
    this.#name = `rows ${this.#o.table} ${this.#room ?? ""}`;
    // (a table of `$remote.windows` is never read whole)
    this.#whole = !where.hub?.isTable(where.bound?.rows);
    this.#o.link.join(this.#name, this);
    this.ready = (async () => { await this.#o.link.heard(); if (this.#whole) await this.#turns.take(async () => { this.#rows = await this.#all(); }); })();
  }
  /** `WHERE` of this room's rows, and its value. */
  #mine(args) { return this.#room === null ? "TRUE" : `${q(this.#o.roomColumn)} = $${args.push(this.#room)}`; }
  #out(r) { return Object.fromEntries(this.#o.cols.map((c) => [c.name, c.bool ? !!r[c.name] : r[c.name]])); }
  #same(a, b) { const of = (r) => r && JSON.stringify(this.#o.cols.map((c) => (c.bool ? !!r[c.name] : r[c.name] ?? null))); return of(a) === of(b); }
  async #all() { const args = []; return (await this.#o.link.query(`SELECT ${this.#o.names.map(q)}, wcs_at FROM ${this.#o.table} WHERE ${this.#mine(args)} ORDER BY wcs_at`, args)).map((r) => { const row = this.#out(r); this.#at.set(row, r.wcs_at); return row; }); }
  /** Another server, or another room here with the same rows, wrote. */
  changed() {
    if (this.#closed || this.#asked) return;
    if (!this.#whole) return this.tell("rows");
    this.#asked = true;
    this.#turns.take(async () => {
      this.#asked = false;
      const rows = await this.#all();
      if (this.#closed || JSON.stringify(rows) === JSON.stringify(this.#rows)) return;
      this.#rows = rows;
      this.tell("rows");
    }).catch((e) => { console.error(e.message); setTimeout(() => this.changed(), 1000); });
  }
  get rows() { return this.#rows.map((r) => ({ ...r })); }
  async get(keys) { const args = [keys]; return (await this.#o.link.query(`SELECT ${this.#o.names.map(q)} FROM ${this.#o.table} WHERE ${q(this.#o.key)} = ANY($1) AND ${this.#mine(args)}`, args)).map((r) => this.#out(r)); }
  /** (as `Sqlite.find`: the names are the shape's, the values are bound) */
  async find({ where, order, offset, limit }, total) {
    const { link, table, key, names } = this.#o, args = [], test = { is: (f, v) => `${f} IS NOT DISTINCT FROM ${v}`, contains: (f, v) => `strpos(lower(${f}), lower(${v})) > 0`, from: (f, v) => `${f} >= ${v}`, to: (f, v) => `${f} <= ${v}` };
    const filter = [this.#mine(args), ...where.map(([f, how, v]) => test[how](q(f), `$${args.push(v)}`))].join(" AND "), counting = [...args];
    const by = (f, down) => `${q(f)} ${down ? "DESC NULLS LAST" : "ASC NULLS FIRST"}`;
    const sort = order.length ? [...order.map(([f, down]) => by(f, down)), by(key, order.at(-1)[1])] : ["wcs_at"];
    const page = `${limit >= 0 && limit !== null ? ` LIMIT $${args.push(limit)}` : ""} OFFSET $${args.push(offset)}`;
    const [rows, n] = await Promise.all([
      link.query(`SELECT ${names.map(q)} FROM ${table} WHERE ${filter} ORDER BY ${sort}${page}`, args),
      total ? link.query(`SELECT count(*) AS n FROM ${table} WHERE ${filter}`, counting) : null,
    ]);
    return { rows: rows.map((r) => this.#out(r)), total: n ? n[0].n : null };
  }
  save({ put, del }) {
    const { link, table, key, cols, names, roomColumn } = this.#o, K = q(key), room = roomColumn && q(roomColumn);
    // (what is no text to PostgreSQL)
    if (put.some(({ row }) => !textual(row, names))) throw refused("constraint");
    return this.#turns.take(async () => {
      const came = new Map();
      try {
        await link.together(this.#name, this, async (run) => {
          const was = new Map([...del.map((d) => [d.key, d.was]), ...put.map((p) => [p.row[key], p.was])]);
          const args = [[...was.keys()]];
          // (in one order: two servers do not wait for each other)
          const there = new Map((await run(`SELECT ${names.map(q)} FROM ${table} WHERE ${K} = ANY($1) AND ${this.#mine(args)} ORDER BY ${K} FOR UPDATE`, args)).rows.map((r) => [r[key], r]));
          for (const [k, w] of was) if (!this.#same(there.get(k), w)) throw { stale: true };
          const from = `jsonb_to_recordset($1::jsonb) AS x(${cols.map((c) => `${q(c.name)} ${TYPES[c.type]}`)}, wcs_n bigint)`, json = (rows) => JSON.stringify(rows.map(({ row }, i) => ({ ...Object.fromEntries(cols.map((c) => [c.name, c.bool ? !!row[c.name] : row[c.name] ?? null])), wcs_n: i })));
          if (del.length) { const a = [del.map((d) => d.key)]; await run(`DELETE FROM ${table} WHERE ${K} = ANY($1) AND ${this.#mine(a)}`, a); }
          const old = put.filter((p) => p.was), fresh = put.filter((p) => !p.was);
          if (old.length && names.length > 1) { const a = [json(old)]; await run(`UPDATE ${table} AS t SET ${names.filter((n) => n !== key).map((n) => `${q(n)} = x.${q(n)}`)} FROM ${from} WHERE t.${K} = x.${K} AND ${this.#mine(a)}`, a); }
          if (fresh.length) {
            const a = [json(fresh)], r = this.#room === null ? "" : `, $${a.push(this.#room)}`;
            const n = await run(`INSERT INTO ${table} (${names.map(q)}${room ? `, ${room}` : ""}) SELECT ${names.map((c) => `x.${q(c)}`)}${r} FROM ${from} ORDER BY x.wcs_n ON CONFLICT (${K}${room ? `, ${room}` : ""}) DO NOTHING RETURNING ${K}, wcs_at`, a);
            for (const r of n.rows) came.set(r[key], r.wcs_at);
            // (it came in this moment)
            if (n.rowCount !== fresh.length) throw { stale: true };
          }
        });
      } catch (e) {
        // (after a lost connection nobody knows whether it was saved: what is there is what is true)
        if (this.#whole && e.stale) this.#rows = await this.#all();
        else if (e.reason === "unavailable") setTimeout(() => this.changed(), 200);
        throw e;
      }
      if (!this.#whole) return;
      const gone = new Set(del.map((d) => d.key)), now = new Map(this.#rows.filter((r) => !gone.has(r[key])).map((r) => [r[key], r]));
      for (const { row } of put) { const r = this.#out(row); this.#at.set(r, came.get(row[key]) ?? this.#at.get(now.get(row[key]))); now.set(row[key], r); }
      // (another server's row that came in after this one may have been heard of before)
      this.#rows = [...now.values()].sort((a, b) => this.#at.get(a) - this.#at.get(b));
    });
  }
  close() { this.#closed = true; this.#o.link.leave(this.#name, this); }
}

/** `<wcs-server-session url-env table days max>`: as with `path`, in a table of this app's own: another app in the same database would read it, and tidy it away. */
export class PostgresSession extends Component {
  static many = true;
  static attributes = ["url-env", "table", "days", "max"];
  static wcBindable = declare(["value"], ["value"]);
  static stores = { value: "save" };
  static check({ "url-env": env, table, days = "30", max = "262144" }, { room }) {
    if (!room) throw new Error("<wcs-server-session>: this app has no rooms");
    if (!NAME.test(table ?? "")) throw new Error("<wcs-server-session url-env>: table= names a table of this app's own");
    if (![+days, +max].every((n) => n > 0)) throw new Error("<wcs-server-session>: days and max are numbers");
    return { link: Link.of("wcs-server-session", env), table, days: +days, max: +max };
  }
  static #here = new Set();
  static async start(attrs, where) {
    const { link, table, days } = PostgresSession.check(attrs, where);
    await link.make([`CREATE TABLE IF NOT EXISTS ${table} (id text NOT NULL, name text NOT NULL, value text NOT NULL, used timestamptz NOT NULL, PRIMARY KEY (id, name))`, `CREATE INDEX IF NOT EXISTS ${table}_used ON ${table} (used)`]);
    const tidy = async () => {
      // (first those that are here, however long: only what nobody is in is forgotten)
      const here = [...PostgresSession.#here].filter((s) => s.#link === link && s.#table === table);
      await link.query(`UPDATE ${table} SET used = now() WHERE (id, name) IN (SELECT * FROM unnest($1::text[], $2::text[]))`, [here.map((s) => s.#room), here.map((s) => s.#name)]);
      await link.query(`DELETE FROM ${table} WHERE used <= now() - make_interval(secs => $1)`, [days * 86400]);
    };
    await tidy();
    setInterval(() => tidy().catch((e) => console.error(e.message)), Math.min(3600_000, days * 86400_000 / 4)).unref();
  }
  static end = Link.end;
  #link; #table; #room; #name; #max; #first; #fits; #days; #text = null; #turns = new Turns(); #closed = false;
  ready;
  constructor(attrs, where) {
    super();
    const o = PostgresSession.check(attrs, where), { hub, bound, first } = where;
    if (!bound?.value) throw new Error("<wcs-server-session>: data-wcs=\"value: …\"");
    [this.#link, this.#table, this.#max, this.#days, this.#room, this.#name] = [o.link, o.table, o.max, o.days, where.room, bound.value];
    this.#first = first?.(this.#name);
    this.#fits = (v) => hub?.fits(this.#name, v) ?? true;
    this.#link.join(this.#key, this);
    this.ready = (async () => {
      await this.#link.heard();
      await this.#turns.take(async () => {
        const id = [this.#room, this.#name];
        await this.#link.query(`DELETE FROM ${this.#table} WHERE id = $1 AND name = $2 AND used <= now() - make_interval(secs => $3)`, [...id, this.#days * 86400]);
        this.#text = (await this.#link.query(`SELECT value FROM ${this.#table} WHERE id = $1 AND name = $2`, id))[0]?.value ?? null;
      });
    })();
  }
  /** (as `Session.visited`) */
  visited() { PostgresSession.#here.add(this); if (this.#text !== null) this.#link.query(`UPDATE ${this.#table} SET used = now() WHERE id = $1 AND name = $2`, [this.#room, this.#name]).catch((e) => console.error(e.message)); }
  static async rooms(attrs, where) { const { link, table, days } = PostgresSession.check(attrs, where); return (await link.query(`SELECT DISTINCT id FROM ${table} WHERE used > now() - make_interval(secs => $1)`, [days * 86400])).map((r) => r.id); }
  get #key() { return `session ${this.#table} ${this.#room} ${this.#name}`; }
  changed() {
    this.#turns.take(async () => {
      const now = (await this.#link.query(`SELECT value FROM ${this.#table} WHERE id = $1 AND name = $2`, [this.#room, this.#name]))[0]?.value ?? null;
      if (this.#closed || now === null || now === this.#text) return;
      this.#text = now;
      this.tell("value", this.value);
    }).catch((e) => { console.error(e.message); if (!this.#closed) setTimeout(() => this.changed(), 1000); });
  }
  get value() { return this.#text === null ? undefined : kept(this.#text, this.#first, this.#fits, this.#name); }
  save(v) {
    const text = v === undefined ? null : JSON.stringify(v);
    if (text !== null && Buffer.byteLength(text) > this.#max) throw refused("too large", `more than ${this.#max}`);
    if (text?.includes("\\u0000")) throw refused("constraint");
    return this.#turns.take(async () => {
      if (text === this.#text) return;
      try {
        await this.#link.together(this.#key, this, async (q) => {
          const id = [this.#room, this.#name], now = (await q(`SELECT value FROM ${this.#table} WHERE id = $1 AND name = $2 FOR UPDATE`, id)).rows[0]?.value ?? null;
          const other = (found) => { this.#text = found; const value = this.value; return { stale: true, ...(value === undefined ? {} : { value }) }; };
          if (now !== null && now !== this.#text) throw other(now);
          if (text === null) await q(`DELETE FROM ${this.#table} WHERE id = $1 AND name = $2`, id);
          else if (now !== null) await q(`UPDATE ${this.#table} SET value = $3, used = now() WHERE id = $1 AND name = $2`, [...id, text]);
          else if (!(await q(`INSERT INTO ${this.#table} VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING`, [...id, text])).rowCount) throw other((await q(`SELECT value FROM ${this.#table} WHERE id = $1 AND name = $2`, id)).rows[0]?.value ?? null);
        });
      } catch (e) { if (e.reason === "unavailable") setTimeout(() => this.changed(), 200); throw e; }
      this.#text = text;
    });
  }
  close() { this.#closed = true; PostgresSession.#here.delete(this); this.#link.leave(this.#key, this); }
}
