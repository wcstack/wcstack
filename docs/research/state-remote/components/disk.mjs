// Research prototype: what is kept in files. For hosts with a disk: Node.js, Bun, Deno.
import { closeSync, constants, createReadStream, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { Component, declare, refused } from "./base.mjs";

/** Where `path` of the markup really is: neither `..` nor a link leads out of the app. Written to: in data/ only, and one for each room. */
export function place(tag, path, { dir, room, data }, readonly) {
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
  // (the process may write nowhere else either, where its runtime can be told so)
  if (!readonly && data && relative(existsSync(data) ? realpathSync(data) : data, real).split(sep)[0] === "..") no(`only what is in data/ can be written: put it there${or}`);
  return real;
}
/** Opens what is there under this very name: a link leads elsewhere. (A restricted Deno follows it before it opens.) */
function openHere(file, flags, mode) {
  const fd = openSync(file, flags | constants.O_NOFOLLOW, mode);
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) { closeSync(fd); throw Object.assign(new Error(`ELOOP: ${file} is a link`), { code: "ELOOP" }); }
  return fd;
}
/** All of `text` or nothing: a new file takes the old one's name. */
function replaceFile(file, text) {
  const part = join(dirname(file), `.${basename(file)}.${process.pid}.part`);
  try {
    // (O_SYNC: on the disk before it takes the name; `fsync` is not to be had in a restricted process)
    const fd = openHere(part, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_SYNC, 0o600);
    try { writeFileSync(fd, text); } finally { closeSync(fd); }
    renameSync(part, file);
  } catch (e) { rmSync(part, { force: true }); throw e; }
}

/**
 * `<wcs-server-file path type max poll readonly>`: `value` is the file, JSON or text. A store, as the table is: written before anyone sees
 * the change, all of it or nothing (a new file takes the old one's name). The path is the markup's: no value of the state can name
 * a file. `{room}` in it is the room's name.
 */
export class File extends Component {
  static local = (attrs) => attrs.readonly === undefined;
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
    try { fd = openHere(this.#file, constants.O_RDONLY | constants.O_NONBLOCK); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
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

/** Reads what is sent and throws it away: a sender that is cut off is not told why. */
export const drain = async (req) => { if (req.body) try { for await (const _ of req.body); } catch { /* it left */ } };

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

const say = (status, text = "") => new Response(text || null, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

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
  async handle(req, { user, id }) {
    if (id === null) return this._take(req, user);
    return req.method === "GET" || req.method === "HEAD" ? this.#send(req, id) : say(405);
  }
  _take() { return say(405); }
  #send(req, id) {
    const r = this._files.get(id);
    if (!r) return say(404);
    let fd;
    try { fd = openHere(join(this._dir, r.id), constants.O_RDONLY | constants.O_NONBLOCK); } catch { return say(404); }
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
    if (req.headers.get("if-none-match") === tag) { closeSync(fd); return new Response(null, { status: 304, headers: head }); }
    const headers = { ...head, "content-length": String(s.size) };
    if (req.method === "HEAD" || s.size === 0) { closeSync(fd); return new Response(null, { headers }); }
    // (as long as it said, whatever is added to the file meanwhile)
    return new Response(Readable.toWeb(createReadStream(null, { fd, start: 0, end: s.size - 1 })), { headers });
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
  static local = true;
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
  async _take(req, user) {
    const length = +(req.headers.get("content-length") ?? NaN);
    // (it is told why once it has sent what it wanted to: before that it does not listen)
    const no = async (status, text) => { if (length <= Uploads.#HOLD) await drain(req); return say(status, text); };
    if (req.method !== "POST") return no(405);
    // (another site's page sends this person's cookie too)
    try { if (new URL(req.headers.get("origin")).host !== req.headers.get("host")) return no(403, "another site"); } catch { return no(403, "another site"); }
    if (!Number.isSafeInteger(length)) return say(411);
    if (length > this.#max + 65536) return no(413, "too large");
    if (Uploads.#held + length > Uploads.#HOLD) return no(503, "busy");
    Uploads.#held += length;
    try { return say(...await this.#receive(req, user)); } finally { Uploads.#held -= length; }
  }
  /** What to answer, once nothing of what was refused is left. */
  async #receive(req, user) {
    let sent;
    try {
      // (read to its end first: a form that is broken in the middle is answered after it has been heard out)
      const body = await req.arrayBuffer();
      sent = [...(await new Response(body, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData()).values()].filter((v) => typeof v !== "string");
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
