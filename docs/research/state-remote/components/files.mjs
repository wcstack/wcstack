// Research prototype: files that people send and read, wherever they are kept. Runs anywhere.
import { Component } from "./base.mjs";

/** Reads what is sent and throws it away: a sender that is cut off is not told why. */
export const drain = async (req) => { if (req.body) try { for await (const _ of req.body); } catch { /* it left */ } };

/** What a file may be shown as. Anything else is only ever saved to the reader's disk. */
export const TYPES = new Map(Object.entries({
  png: ["image/png", /^\x89PNG\r\n\x1a\n/], jpg: ["image/jpeg", /^\xff\xd8\xff/], jpeg: ["image/jpeg", /^\xff\xd8\xff/], gif: ["image/gif", /^GIF8[79]a/], webp: ["image/webp", /^RIFF[^]{4}WEBP/],
  pdf: ["application/pdf", /^%PDF-/], txt: ["text/plain; charset=utf-8"], csv: ["text/csv; charset=utf-8"], zip: ["application/zip", /^PK/],
}));
export const extension = (name) => { const i = name.lastIndexOf("."); return i > 0 ? name.slice(i + 1).toLowerCase() : ""; };
export const typeOf = (name) => TYPES.get(extension(name))?.[0].split(";")[0] ?? "application/octet-stream";
export const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** A file's name as a person may give it: it is shown, and never used as a path. */
export const asName = (v) => {
  if (typeof v !== "string" || !v.isWellFormed()) return null;
  const n = v.normalize("NFC").trim();
  return n && n.length <= 200 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\]/u.test(n) && !n.startsWith(".") ? n : null;
};

export const say = (status, text = "") => new Response(text || null, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** `accept=".png,.pdf"`. */
export function accepted(accept, no) {
  const set = new Set((accept ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).map((x) => (/^\.[a-z0-9]+$/.test(x) ? x.slice(1) : no(`accept: "${x}" is not like .png`))));
  if (!set.size) no("accept= (.png,.pdf): what may be in it");
  return set;
}
/** A sender that says nothing for this long (ms) is not waited for, nor one that is slower than this (bytes a second) after that. */
/** How many parts a form may have. */
const PARTS = 200;
const STILL = +(process.env.UPLOADS_STILL ?? 10_000), PACE = 4096;
/** What may be held in memory while it comes in: a host with less says so (`where.hold`). */
const HOLD = 64 << 20;
export function taken({ url, max = String(10 << 20), "max-total": total = String(100 * max) }, { hold = HOLD }, no) {
  if (!url) no("url=");
  if (!(+max > 0) || !(+total > 0)) no("max and max-total are numbers");
  if (+max > hold / 2) no(`max is ${hold / 2} at most: a file is held in memory while it comes in`);
  return { max: +max, total: +total, hold };
}

/**
 * Files in a list, sent to `url` and read at `url/<id>` by those who may enter the room. Who extends it says where they are:
 * `_open(row)` what is read, `_room(row)` whether there is room for one more, `_keep(row, body)` and `_drop(id)` the content of what is not in the list yet.
 */
export class Intake extends Component {
  static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "files", event: "wcs-server:files", getter: (e) => e.target.files }] };
  /** The attribute with the address serve.mjs opens for it. */
  static door = "url";
  /** Bytes in memory, of all and of each person: what is announced and does not come costs nobody anything. */
  static #held = 0;
  static #by = new Map();
  #max; #total; #hold; #hub; #path;
  _files = new Map();
  /** Kept, and not in the list yet. */
  _coming = new Map();
  constructor({ accept, count, max, total, hold, hub, list }) {
    super();
    [this._accept, this._count, this.#max, this.#total, this.#hold, this.#hub, this.#path] = [accept, count, max, total, hold, hub, list];
  }
  /** The newest first. */
  get files() { return [...this._files.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).map((r) => ({ ...r })); }
  /** serve.mjs calls it: signed in, let into this room, `id` null for the address itself. */
  async handle(req, { user, id }) {
    if (id === null) return this._take(req, user);
    return req.method === "GET" || req.method === "HEAD" ? this.#send(req, id) : say(405);
  }
  async #send(req, id) {
    const r = this._files.get(id), got = r && (await this._open(r));
    if (!got) return say(404);
    // what somebody sent is never a page of this site: no script runs in it, and only a picture is shown in place
    const [type, is] = TYPES.get(extension(r.name)) ?? ["application/octet-stream"];
    const shown = type.startsWith("image/") && (!got.start || is.test(got.start.toString("latin1")));
    const head = {
      "content-type": type, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin", "cache-control": "private, no-cache", etag: got.tag,
      "content-disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(r.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    };
    if (req.headers.get("if-none-match") === got.tag) { got.close?.(); return new Response(null, { status: 304, headers: head }); }
    const headers = { ...head, "content-length": String(got.size) };
    if (req.method === "HEAD" || got.size === 0) { got.close?.(); return new Response(null, { headers }); }
    const body = await got.body();
    return body ? new Response(body, { headers }) : say(503, "unavailable");
  }
  /** (the list's own count: enough where one server has the files) */
  _room(row) {
    const here = [...this._files.values(), ...[...this._coming.values()].filter((r) => !this._files.has(r.id))];
    const ok = here.length < this._count && here.reduce((n, r) => n + r.size, row.size) <= this._total;
    // (counted from this moment on: others ask in the same one)
    if (ok) this._coming.set(row.id, row);
    return ok;
  }
  get _total() { return this.#total; }
  async _take(req, user) {
    const length = +(req.headers.get("content-length") ?? NaN);
    // (it is told why once it has sent what it wanted to: before that it does not listen)
    const no = async (status, text) => { if (length <= this.#hold) await drain(req); return say(status, text); };
    if (req.method !== "POST") return no(405);
    // (another site's page sends this person's cookie too)
    try { if (new URL(req.headers.get("origin")).host !== req.headers.get("host")) return no(403, "another site"); } catch { return no(403, "another site"); }
    if (!Number.isSafeInteger(length)) return say(411);
    if (length > this.#max + 65536) return no(413, "too large");
    // (one person has a quarter of it at most, and always enough for one file)
    const id = JSON.stringify(user?.id ?? null), mine = Math.max(this.#hold / 4, this.#max + 65536);
    let held = 0;
    const hold = (n) => {
      const by = (Intake.#by.get(id) ?? 0) + n;
      if (n > 0 && (Intake.#held + n > this.#hold || by > mine)) return false;
      Intake.#held += n;
      held += n;
      if (by > 0) Intake.#by.set(id, by); else Intake.#by.delete(id);
      return true;
    };
    try {
      const body = await this.#body(req, length, hold);
      return body instanceof Response ? body : say(...await this.#receive(body, req, user));
    } finally { hold(-held); }
  }
  /** All of it, or what to answer instead. */
  async #body(req, length, hold) {
    const from = req.body?.getReader(), all = [], start = Date.now();
    let busy = false, got = 0, timer;
    if (from) try {
      for (;;) {
        const late = new Promise((ok) => { timer = setTimeout(ok, STILL, null); }), r = await Promise.race([from.read(), late]);
        clearTimeout(timer);
        const slow = Date.now() - start > STILL + (got / PACE) * 1000;
        if (r === null || (!r.done && slow)) { from.cancel().catch(() => {}); return say(408, "too slow"); }
        if (r.done) break;
        got += r.value.byteLength;
        // (more than it said: no server lets that through, and it is not to depend on it)
        if (got > length) { from.cancel().catch(() => {}); return say(400, "not a form"); }
        // (it is told once it has sent all of it, which is thrown away)
        if (!busy && !hold(r.value.byteLength)) { busy = true; hold(-all.reduce((n, c) => n + c.byteLength, 0)); all.length = 0; }
        if (!busy) all.push(r.value);
      }
    } catch { return say(400, "not a form"); } finally { clearTimeout(timer); }
    if (busy) return say(503, "busy");
    const body = Buffer.concat(all), mark = /;\s*boundary="?([^";]+)"?/i.exec(req.headers.get("content-type") ?? "")?.[1];
    // (a form of a hundred thousand empty parts is read for a second, and nobody else is served meanwhile)
    let parts = 0;
    if (mark) for (let i = body.indexOf(`--${mark}`); i >= 0; i = body.indexOf(`--${mark}`, i + mark.length)) if (++parts > PARTS + 1) return say(400, `more than ${PARTS} parts`);
    return body;
  }
  /** What to answer, once nothing of what was refused is left. */
  async #receive(body, req, user) {
    let sent;
    try {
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
        const row = { id: crypto.randomUUID(), name, type: typeOf(name), size: body.length, at, owner: user?.id == null ? null : String(user.id) };
        if (!(await this._room(row))) return [507, "full"];
        rows.push(row);
        this._coming.set(row.id, row);
        await this._keep(row, body);
      }
      const r = await this.#hub.add(user, this.#path, rows);
      if (!r.ok) return [r.reason.startsWith("not saved") ? 503 : 403, r.reason];
      if (!rows.every((x) => this._files.has(x.id))) throw new Error("agreed, and not there");
      return [201, rows.map((x) => x.id).join("\n")];
    } catch (e) { console.error(e); return [503, "unavailable"]; } finally {
      for (const { id } of rows) { this._coming.delete(id); if (!this._files.has(id)) await this._drop(id); }
    }
  }
}
