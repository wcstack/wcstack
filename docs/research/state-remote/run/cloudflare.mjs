// Research prototype: Cloudflare. The Worker says who it is and which room; each room is a Durable Object with a database of its own, near
// those who are in it. A room nobody says anything in sleeps (nothing is paid for it) while its pages stay connected.
import { DurableObject, env as bindings } from "cloudflare:workers";
import { AGAIN, createApp, Socket } from "../app.mjs";
import { StoredFile } from "../components/durable.mjs";
import { Env, Schedule, Webhook } from "../components/other.mjs";
import { Session, Sqlite } from "../components/sqlite.mjs";
import { uploadsIn } from "../components/uploads.mjs";

const InBucket = uploadsIn(Sqlite), HOLD = 24 << 20;

const components = {
  "wcs-server-sqlite": Sqlite, "wcs-server-session": Session, "wcs-server-file": StoredFile, "wcs-server-env": Env, "wcs-server-schedule": Schedule, "wcs-server-webhook": Webhook,
  "wcs-server-uploads": { of: (attrs) => ("bucket-env" in attrs ? InBucket : "there is no disk on Cloudflare: bucket-env, and a binding of R2") }, "wcs-server-directory": "there is no directory on Cloudflare", "wcs-server-postgres": "on Cloudflare a room has its own SQLite",
};
const WHO = "x-wcs-who";
/** A room is quiet after this (ms), and may sleep some seconds later. */
const QUIET = 3000, SOON = +(process.env.SOON ?? 60_000);
const place = (tag, path) => { if (!path || !/^\.\/[\w./-]+$/.test(path) || path.split("/").includes("..")) throw new Error(`<${tag} path="${path}">: a path like ./data/app.db`); return path; };
const ALONE = "on Cloudflare each room has a database of its own: room-column";
/** Of the front: it looks at the markup, and opens nothing. */
const NONE = { alone: ALONE, files: new Map(), place, until() {}, open() { throw new Error("not here"); } };
/** What is refused at the handshake a page cannot read: it is let in, told, and let go. */
function tell(code) { const { 0: page, 1: ws } = new WebSocketPair(); ws.accept(); ws.close(code); return new Response(null, { status: 101, webSocket: page }); }
const isSocket = (req) => req.headers.get("upgrade")?.toLowerCase() === "websocket";

/** `app`: { texts, modules, bundle } as build-worker.mjs writes it. */
export function onCloudflare({ texts, modules, bundle }) {
  const open = (more) => createApp({ texts, load: async (path) => modules[path], files: new Map(), components, recheck: +(process.env.RECHECK ?? 1000), ...more });
  let front;
  const worker = {
    async fetch(req, env) {
      const app = await (front ??= open({ cores: false, where: { sql: NONE, bundle, bindings, hold: HOLD, timer() {} } }).catch((e) => { front = undefined; throw e; }));
      const { pathname } = new URL(req.url);
      if (pathname === "/wcs-health") return app.serve(req, null);
      const socket = isSocket(req);
      if (socket ? !app.sameSite(req) : pathname === "/wcs-state") return new Response(null, { status: 401 });
      let w;
      try { w = app.who(req); } catch (e) { console.error(e); return new Response(null, { status: 500 }); }
      if (w?.status) return socket ? tell(w.status === 401 ? 4401 : 4403) : app.serve(req, w);
      // (an address only a component knows: there it is one app for all)
      const name = w ? w.name : app.alone ? app.alone : null;
      if (!name) return w ? app.serve(req, w) : new Response(null, { status: 404 });
      // what this says of the person is all the room hears of them: whatever came under that name is written over
      const to = new Request(req);
      to.headers.set(WHO, encodeURIComponent(JSON.stringify(w)));
      return env.ROOM.getByName(name).fetch(to);
    },
  };

  class Room extends DurableObject {
    #app; #sockets = new Map(); #timers = new Map(); #quiet; #days = null; #next = null; #late = null;
    /** The app of this one room, from what its database has. */
    #open() {
      return (this.#app ??= (async () => {
        const { storage } = this.ctx, db = {
          exec: (q) => void storage.sql.exec(q), close() {}, together: (write) => storage.transactionSync(write),
          prepare: (q) => ({ all: (...a) => storage.sql.exec(q, ...a).toArray(), get: (...a) => storage.sql.exec(q, ...a).toArray()[0], run: (...a) => { const c = storage.sql.exec(q, ...a); c.toArray(); return { changes: c.rowsWritten }; } }),
        };
        const app = await open({ where: { bundle, bindings, hold: HOLD, later: (at, run) => { this.#late = run; if (at === null) storage.kv.delete("later"); else { storage.kv.put("later", at); this.ctx.waitUntil(this.#plan()); } }, sql: { alone: ALONE, files: new Map(), place, open: () => db, until: (ms) => { this.#days = ms; } }, timer: (key, next, fire) => {
          const due = storage.kv.get(`timer ${key}`) ?? Date.now() + next();
          storage.kv.put(`timer ${key}`, due);
          this.#timers.set(key, { due, next, fire });
        } } });
        // pages from before the room slept: what they were told until then is gone from memory, so they ask again
        for (const ws of this.ctx.getWebSockets()) if (!this.#sockets.has(ws)) ws.close(AGAIN);
        await app.room(this.ctx.id.name);
        // (a clock that is not in server.html any more)
        for (const [k] of storage.kv.list({ prefix: "timer " })) if (!this.#timers.has(k.slice(6))) storage.kv.delete(k);
        // (whatever opened it: it goes back to sleep)
        this.#stir(app);
        return app;
      })().catch((e) => { this.#app = undefined; throw e; }));
    }
    /** When its clocks are due, as the database has it: this may be asked of a room that is not open. */
    #dues() { return [...this.ctx.storage.kv.list({ prefix: "timer " })].map(([, t]) => t); }
    #stir(app) {
      app.watch(true);
      clearTimeout(this.#quiet);
      // (what no store has would be gone: then it does not sleep while somebody is here)
      this.#quiet = setTimeout(() => { if (!app.loose.length || !this.#sockets.size) app.watch(false); }, QUIET);
    }
    async #wake(at) {
      if (this.#next !== null && this.#next <= at && this.#next > Date.now()) return;
      this.#next = at;
      await this.ctx.storage.setAlarm(at);
    }
    async #plan(soon = false) {
      const ends = this.ctx.getWebSockets().map((ws) => ws.deserializeAttachment()?.expires).filter((t) => t), late = this.ctx.storage.kv.get("later"), all = [...ends, ...(late ? [late] : []), ...this.#dues(), ...(this.#days ? [Date.now() + this.#days] : []), ...(soon ? [Date.now() + SOON] : [])];
      if (all.length) await this.#wake(Math.max(Date.now() + 1, Math.min(...all)));
    }
    async fetch(req) {
      const w = JSON.parse(decodeURIComponent(req.headers.get(WHO)));
      if (w && w.name !== this.ctx.id.name) throw new Error("another room's");
      const app = await this.#open();
      this.#stir(app);
      if (!isSocket(req)) { const r = await app.serve(req, w); await this.#plan(true); return r; }
      const { 0: page, 1: ws } = new WebSocketPair(), s = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code) });
      this.ctx.acceptWebSocket(ws);
      ws.serializeAttachment({ expires: Number.isFinite(w.expires) ? w.expires : null });
      this.#sockets.set(ws, s);
      app.connect(new Request(req.url, { headers: req.headers }), s, w);
      await this.#plan();
      return new Response(null, { status: 101, webSocket: page });
    }
    async webSocketMessage(ws, data) {
      const s = this.#sockets.get(ws);
      // (this room slept: `#open` sends all of them to come again, this one too, and what it said it says once more)
      if (!s) return void (await this.#open());
      this.#stir(await this.#open());
      if ((typeof data === "string" ? data.length : data.byteLength) > 1 << 20) s.close(1009); else s.received(data);
    }
    async webSocketClose(ws) { await this.#gone(ws); }
    async webSocketError(ws) { await this.#gone(ws); }
    async #gone(ws) { const s = this.#sockets.get(ws); this.#sockets.delete(ws); s?.closed(); if (!this.#sockets.size) await this.#plan(true); }
    async alarm() {
      this.#next = null;
      const now = Date.now(), { storage } = this.ctx;
      for (const ws of this.ctx.getWebSockets()) { const t = ws.deserializeAttachment()?.expires; if (t && t <= now) { const s = this.#sockets.get(ws); if (s) s.close(4401); else ws.close(4401); } }
      const due = this.#dues().some((t) => t <= now);
      if (due) {
        this.#stir(await this.#open());
        for (const [key, t] of this.#timers) if (t.due <= now) { t.due = Date.now() + t.next(); storage.kv.put(`timer ${key}`, t.due); t.fire(); }
      }
      // (files that nobody has any more)
      if (storage.kv.get("later") <= now) { await this.#open(); await this.#late?.(); }
      if (!this.ctx.getWebSockets().length && !due) {
        const tables = storage.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'").toArray().map((t) => t.name);
        if (tables.includes("session")) { const app = await this.#open(); void app; if (this.#days) storage.sql.exec("DELETE FROM session WHERE used <= ?", now - this.#days); }
        // nothing is kept here: somebody who only looked leaves nothing, not even an empty table
        if (!this.#dues().length && !storage.kv.get("later") && tables.every((t) => !storage.sql.exec(`SELECT 1 FROM "${t}" LIMIT 1`).toArray().length)) {
          const app = this.#app;
          this.#app = undefined;
          clearTimeout(this.#quiet);
          if (app) await (await app).end(0);
          await storage.deleteAlarm();
          return void (await storage.deleteAll());
        }
      }
      await this.#plan();
    }
  }
  return { worker, Room };
}
