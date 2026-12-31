// The sync part alone: an app's own server, its own sign-in and its own tables (schema.sql, which the app's migration tool would run). No server.html.
import http from "node:http";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { WebSocketServer } from "ws";
import { createSync, fromWs, refuse, stale } from "../sync.mjs";
import state from "./state.js";

const db = new DatabaseSync(process.env.DB ?? ":memory:"), at = (file) => new URL(file, import.meta.url);
if (!process.env.DB) db.exec(readFileSync(at("schema.sql"), "utf8"));
const sql = {
  title: db.prepare("SELECT name FROM lists WHERE id = ?"), rename: db.prepare("UPDATE lists SET name = ? WHERE id = ?"),
  all: db.prepare("SELECT id, body, done_at FROM tasks WHERE list_id = ? ORDER BY rowid"), one: db.prepare("SELECT id, body, done_at FROM tasks WHERE list_id = ? AND id = ?"),
  put: db.prepare("INSERT INTO tasks (list_id, id, body, done_at) VALUES (?, ?, ?, ?) ON CONFLICT (list_id, id) DO UPDATE SET body = excluded.body, done_at = excluded.done_at"),
  del: db.prepare("DELETE FROM tasks WHERE list_id = ? AND id = ?"),
};
// the table is the app's: its names and types need not be the state's
const row = (r) => r && { id: r.id, text: r.body, done: r.done_at !== null }, same = (a, b) => JSON.stringify(a) === JSON.stringify(b && { id: b.id, text: b.text, done: b.done });
const cookie = (req, name) => new RegExp(`(?:^|;\\s*)${name}=(\\w+)`).exec(req.headers.get("cookie") ?? "")?.[1];

const sync = await createSync({
  state,
  hosts: new Set(["localhost", "127.0.0.1"]),
  access: {
    // (a real app looks its own session up here)
    authenticate: (req) => { const id = cookie(req, "user"); return id ? { user: { id } } : null; },
    connect: (_user, params) => params.get("list"),
    shape: (t) => ({ title: t.text(50), items: t.list({ id: t.id(), text: t.text(200), done: t.flag() }, 500) }),
    write: { title: ({ user }) => user.id === "ann" || "題名を変えられるのは持ち主だけです", "items.*": true },
  },
  stores: {
    title: { load: (list) => sql.title.get(list)?.name ?? "", save: (name, list) => { sql.rename.run(name, list); } },
    items: {
      load: (list) => sql.all.all(list).map(row),
      save({ put, del }, list) {
        db.exec("BEGIN IMMEDIATE");
        try {
          for (const { key, was } of del) { if (!same(row(sql.one.get(list, key)), was)) throw stale(); sql.del.run(list, key); }
          for (const { row: r, was } of put) {
            if (!same(row(sql.one.get(list, r.id)), was)) throw stale();
            if (!r.text) throw refuse("空の項目は保存できません");
            sql.put.run(list, r.id, r.text, r.done ? new Date().toISOString() : null);
          }
          db.exec("COMMIT");
        } catch (e) { db.exec("ROLLBACK"); throw e; }
      },
    },
  },
});

const files = { "/": ["index.html", "text/html; charset=utf-8"], "/state.js": ["state.js", "text/javascript"], "/client.js": ["../dist/client.js", "text/javascript"] };
const asked = (req) => new Request(`http://${req.headers.host}${req.url}`, { headers: Object.entries(req.headers).map(([k, v]) => [k, String(v)]) });
const server = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(asked(req).url), file = files[pathname];
  // (another part of the app writes its table, and says so)
  if (pathname === "/imported" && req.method === "POST") { const list = searchParams.get("list"); sql.put.run(list, crypto.randomUUID(), "取り込んだ行", null); await sync.changed("items", list); return res.writeHead(204).end(); }
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": file[1] }).end(readFileSync(at(file[0])));
});
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on("upgrade", (req, socket, start) => {
  const r = asked(req);
  if (!sync.allowed(r)) return socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
  sockets.handleUpgrade(req, socket, start, (ws) => sync.connect(r, fromWs(ws)));
});
server.listen(+(process.env.PORT ?? 3000), "127.0.0.1", () => console.log("listening"));
process.once("SIGTERM", async () => { server.close(); await sync.end(); process.exit(0); });
