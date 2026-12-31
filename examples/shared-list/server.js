// A to-do list that several people have open: the app's own server, its own sign-in and its own tables, and @wcstack/sync.
//
//   cd examples/shared-list && npm install && node server.js      http://localhost:3000/?list=home (PORT=… to change)
//
// Sign in as "ann" or "bob" (another browser, or a private window, is another person).
import { readFile } from "node:fs/promises";
import http from "node:http";
import { createSync, toRequest } from "@wcstack/sync";
import { WebSocketServer } from "ws";
import { importTask, isMember, ownerOf, stores } from "./db.js";
import state from "./state.js";

const PORT = Number(process.env.PORT ?? 3000);

// (a real app looks its session up here; a name in a cookie is no sign-in)
const userOf = (req) => /(?:^|;\s*)user=(\w+)/.exec(req.headers.get("cookie") ?? "")?.[1];

const sync = await createSync({
  state,
  stores,
  origins: [`http://localhost:${PORT}`],
  recheck: Number(process.env.RECHECK ?? 5000),
  access: {
    authenticate(req) {
      const id = userOf(req);
      return id ? { user: { id } } : null;
    },
    room(user, params) {
      const list = params.get("list");
      if (!list || !isMember(list, user.id)) return null;
      return { name: list, user: { ...user, role: ownerOf(list) === user.id ? "owner" : "member" } };
    },
    shape: (t) => ({ title: t.text(50), items: t.list({ id: t.id(), text: t.text(200), done: t.flag() }, 500) }),
    write: {
      "title": ({ user }) => user.role === "owner" || "Only the owner renames the list",
      "items.*": true,
    },
  },
});

const files = { "/": ["index.html", "text/html; charset=utf-8"], "/state.js": ["state.js", "text/javascript"] };
const server = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(toRequest(req).url);
  if (req.method === "POST" && pathname === "/sign-out") {
    res.writeHead(303, { "set-cookie": "user=; Path=/; Max-Age=0", "location": "/" }).end();
    return;
  }
  if (req.method === "POST" && pathname === "/import") {
    // another part of the app writes its table, and says so
    const list = searchParams.get("list");
    if (!list || !ownerOf(list)) {
      res.writeHead(404).end();
      return;
    }
    importTask(list, "Imported");
    await sync.changed("items", list);
    res.writeHead(204).end();
    return;
  }
  const file = Object.hasOwn(files, pathname) && files[pathname];
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": file[1] }).end(await readFile(new URL(file[0], import.meta.url)));
});

const sockets = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on("upgrade", (incoming, socket, head) => {
  socket.on("error", () => {}); // (one that is gone before the answer must not end the server)
  const req = toRequest(incoming);
  if (!sync.allowed(req)) return socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
  sockets.handleUpgrade(incoming, socket, head, (ws) => sync.connect(req, ws));
});
server.listen(PORT, "localhost", () => console.log(`http://localhost:${PORT}/?list=home`));

process.once("SIGTERM", async () => {
  server.close();
  await sync.end();
  process.exit(0);
});
