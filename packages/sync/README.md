# @wcstack/sync

> 🤖 **AI coding agents**: This README is a package-level reference, not the primary entry point for building a wcstack application. If you have not already done so, first read the repository [README](https://github.com/wcstack/wcstack#readme) and [AGENTS.md](https://github.com/wcstack/wcstack/blob/main/AGENTS.md), then use the [wcstack-app skill](https://github.com/wcstack/wcstack-skill).

Keeps the parts of a `<wcs-state>` that a page names equal to a state on **your** server, shared by everyone who is in the same room.

Since 5.5. **Experimental**: names may change in a minor.

[`$remote`](https://github.com/wcstack/wcstack/blob/main/packages/state/README.md#sharing-state-with-a-server-remote-wcstackstatehub) and `@wcstack/state/hub` judge, save and send each change. This package has what an app needs around them: the WebSocket on both sides, who may connect, a state for each room, and your own functions as the place it is kept in.

It is not a server and not a database. It runs inside the server you have, and calls the functions you give it.

```bash
npm install @wcstack/sync @wcstack/state ws
```

## A shared list

**The state** is read by the page and by the server. Only what `$remote` names is shared:

```js
// state.js
export default {
  $remote: { url: "/sync", paths: ["title", "items"], status: "sync" },
  $listKeys: { items: "id" },
  title: "", items: [], draft: "", sync: null,
  add() {
    this.items = this.items.concat({ id: crypto.randomUUID(), text: this.draft, done: false });
    this.draft = "";
  },
};
```

**The server**:

```js
import http from "node:http";
import { WebSocketServer } from "ws";
import { createSync, toRequest } from "@wcstack/sync";
import state from "./state.js";
import { sessionOf, memberOf, lists, tasks } from "./app.js";   // yours

const sync = await createSync({
  state,
  origins: ["https://shop.example"],                     // the pages that may connect
  access: {
    authenticate: async (req) => {                       // who is it? null: nobody
      const session = await sessionOf(req.headers.get("cookie"));
      return session && { user: { id: session.userId }, expires: session.expires };
    },
    room: async (user, params) => {                      // which state do they come to? null: no entry
      const member = await memberOf(params.get("list"), user.id);
      return member && { name: member.listId, user: { ...user, role: member.role } };
    },
    shape: (t) => ({ title: t.text(50), items: t.list({ id: t.id(), text: t.text(200), done: t.flag() }, 500) }),
    write: { title: ({ user }) => user.role === "owner" || "Only the owner renames the list", "items.*": true },
  },
  stores: {
    title: { load: (list) => lists.nameOf(list), save: (name, list) => lists.rename(list, name) },
    items: { load: (list) => tasks.of(list), save: ({ put, del }, list) => tasks.write(list, put, del) },
  },
});

const server = http.createServer(/* your app */);
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on("upgrade", (incoming, socket, head) => {
  socket.on("error", () => {});
  const req = toRequest(incoming);
  if (!sync.allowed(req)) return socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
  sockets.handleUpgrade(incoming, socket, head, (ws) => sync.connect(req, ws));
});
server.listen(3000);
process.once("SIGTERM", async () => { server.close(); await sync.end(); process.exit(0); });
```

**The page** adds one line, `installSync()`, to a page with [`/core` and the add-ons](https://github.com/wcstack/wcstack/blob/main/packages/state/README.md#split-entries-only-the-features-you-use):

```js
import { bootstrapState, installFeatures } from "@wcstack/state/core";
import listKeys from "@wcstack/state/features/list-keys";
import remote from "@wcstack/state/features/remote";
import scriptGuard from "@wcstack/state/features/script-guard";
import { installSync } from "@wcstack/sync/client";

installSync();
installFeatures([listKeys, scriptGuard, remote]);
bootstrapState();
```

`script-guard` keeps a `javascript:` URL that somebody else put into the shared state from running on this page. Do not leave it out: since 5.6, `$remote` does not start without it.

`crypto.randomUUID()` in `state.js` exists on `https:` and on `localhost` only. For a page over plain `http:` on a network of your own, make the key with `crypto.getRandomValues(new Uint32Array(4)).join("-")`.

In an import map, `@wcstack/sync/client` is `https://cdn.jsdelivr.net/npm/@wcstack/sync@<version>/dist/client.esm.js`. Give it the version of `@wcstack/state`.

A page that runs, with SQLite: [`examples/shared-list`](https://github.com/wcstack/wcstack/tree/main/examples/shared-list).

## What does not start

A server that lacks one of these throws from `createSync`, with the name of what is missing:

- `authenticate`, `room` or `shape`, or a rule under a name that nothing reads (`wirte`);
- `origins`;
- a store for each shared path. A value that may be gone when everybody has left is named: `unsaved: ["cursor"]`;
- a store without one of its functions, or for a path that is not shared.

## `access`

| | |
|---|---|
| `authenticate(req)` | `{ user, expires? }`, or `null`. `user.id` is needed; the rest is yours. `expires` is in ms since 1970. It is asked at every connection and again every `recheck` ms, so it should be quick |
| `room(user, params)` | The name of the room (letters, digits, `_`, `-`; 64 at most), `{ name, user }` to add what they are in this room, or `null`. `params` is the query of the connection's address: **what a page asks for, so check that they may**. `room: false`: there is one state, for all |
| `shape`, `write`, `commands`, `profile` | As in [`createStateHub`](https://github.com/wcstack/wcstack/blob/main/packages/state/README.md#sharing-state-with-a-server-remote-wcstackstatehub) |

By default a page sends the query of its own address: `/lists?list=home` connects to `/sync?list=home`. `installSync({ params: () => ({ list: "home" }) })` sends another. What `$remote.url` itself says is not replaced.

A page may be in several rooms (since 5.7 (not released yet)): each is a `<wcs-state mount="team" src="./state.js" remote-url="/sync?list=team">`, and is let in, cut and refused on its own ([how](https://github.com/wcstack/wcstack/blob/main/packages/state/README.md#several-rooms-on-one-page)). Rooms with another `state.js` are another `createSync()`, at an address of its own (`/sync/notes`) that your `upgrade` handler tells apart.

Who signed out, was taken off the room, or has another role now is found at the next look. `sync.recheck()` looks at once: call it where you sign somebody out. While `authenticate` fails (its database is down), the connections it cannot vouch for are ended, and the pages come again.

### `mode: "single"`: a state of one's own

For what is one visitor's only, such as a cart. There is no room to name:

```js
access: { mode: "single", days: 30, shape, write: ["cart", "!cart.*.price"] }
```

Each browser has its own state, found by a cookie that the answer to the page has to set:

```js
const { cookie } = await sync.visit(req);
if (cookie) headers.append("Set-Cookie", cookie);        // and do not let a cache keep this answer
```

With an `authenticate` of yours, each user has one instead, on all their devices, and there is no cookie of ours.

### What `sync.state` tells the page

`connecting`, `live` and `offline` come and go by themselves. After `signed-out`, `refused` and `user-changed` (the cookie is somebody else's now) the page does not connect again: say so, and offer the sign-in or a reload.

## `stores`

The first argument is the value or the change, then comes the room (`null` with `room: false`). All may be async. Since 5.7 (not released yet) each gets an `AbortSignal` after the room: see [below](#a-store-that-does-not-answer).

| The path is | Functions |
|---|---|
| a value | `load(room)`, `save(value, room)` |
| a list with `$listKeys` | `load(room)` gives the rows, `save({ put, del }, room)` gets those that changed: `put: [{ row, was }]`, `del: [{ key, was }]` |
| a list of `$remote.windows` | `find(query, total, room)` gives `{ rows, total }`, `get(keys, room)` gives rows, `save` as above |

A change is saved before anyone else sees it. When `save` throws, the change is undone, and only the page that asked is told:

- `throw refuse("An item needs a text")`: the reason is shown to that user (`sync.error`).
- `throw stale()`: what is there is not as it was read. `was` is the row as this server knew it (`undefined` for a new one), so compare, and throw this if another program wrote it. The change is judged and saved again on top of what is there now.
- anything else is logged on the server, and the user is told only that it was not saved.

A list with `$listKeys` has the order of its store: `load` decides it. A new row is the last one, wherever the page put it; a page that moves rows is refused, and a `move` rule in `write` is never asked. To let people order rows, give them a field for it and sort by that where they are shown.

`save` gets several rows at once: write them in one transaction. wcstack makes no table and changes none.

Since 5.7 (not released yet) every list of objects needs the name of its key's field in `$listKeys`, a list in a row too (`"items.*.parts": "id"`). Without it `createSync` does not start: a change could land in another row.

### A slow `find`

Since 5.7 (not released yet) a search of one page keeps nobody else waiting. In one room `find` is called up to 8 times at once for what pages ask, and up to 8 times for what is read again after a change, so it must not count on being called alone: take a connection of your pool in each call.

Adding, removing or moving a row still waits until what the open pages ask has been read again, each different question once. With 40 different questions open and a `find` of 20 ms, that is about 100 ms. So give the fields pages filter and sort by an index.

### A store that does not answer

The changes of a room are saved one after another, so one that is never answered (a dead connection, a lock) would stop the room. Since 5.7 (not released yet) a function of `stores` has `patience` seconds (30). After that:

- **A save is refused** (`sync.error`: `not saved: no answer`), and the changes behind it go on. Nobody knows whether it was done, so the path is read again with `load`, and again if the save ends after all: the pages are sent what is there. Until it has been read, nothing more is saved there.
- **A room that cannot be loaded** is not opened. The pages come again by themselves.
- **The signal is aborted.** Hand it to your database, so that a save that was given up does not write later over a newer one:

```js
save: (value, room, signal) => fetch(`https://db.example/${room}/title`, { method: "PUT", body: JSON.stringify(value), signal }),
```

The user may send the change again, so the same value or row may reach `save` twice.

## The rest of `sync`

| | |
|---|---|
| `allowed(req)` | Whether the request comes from a page of `origins`. `connect` asks it too |
| `connect(req, socket)` | Serves a connection. `req` is a standard `Request`; `socket` is a standard WebSocket, one of `ws`, or a `Socket` |
| `visit(req)` | For the page: `{ user, room, cookie? }`, or `{ status: 401 \| 403 }` |
| `changed(path, room)` | Another part of your app wrote the table: the pages of the room are sent what it has now |
| `use(room, (hub) => …)` | The server's own code in a room: `(hub) => hub.write((s) => { s.title = "New"; })` |
| `recheck()` | Looks at every connection now |
| `end(ms = 8000)` | Takes nobody in any more, tells the pages to come again, and waits for what is being saved |

Options besides those above: `recheck` (5,000 ms; since 5.6 the connections are looked at spread over that time, not all in one moment), `patience` (how many seconds a function of `stores` may take: 30; since 5.7 (not released yet)), `idle` (how many seconds a room nobody is in stays open: 30, or 1,800 with `mode: "single"`), `most` (rooms at once: no limit, or 10,000), `history` (changes kept for a page that comes back: 1,000).

For what is built on this package, `open(hub, room)` is called once for each room, when its stores have been read. It may `hub.bind` more to the hub, and gives a function that is called when the room is closed. `kept` names the shared paths that what it binds keeps.

## Other servers

`connect` takes Deno's standard WebSocket as it is, once it is open:

```js
Deno.serve((req) => {
  if (!sync.allowed(req)) return new Response(null, { status: 403 });
  const kept = new Request(req.url, { headers: req.headers });   // not readable after the upgrade
  const { socket, response } = Deno.upgradeWebSocket(req);
  socket.onopen = () => sync.connect(kept, socket);
  return response;
});
```

Bun's has no listeners, so it is wrapped:

```js
Bun.serve({
  fetch(req, server) {
    if (!sync.allowed(req)) return new Response(null, { status: 403 });
    const kept = new Request(req.url, { headers: req.headers });
    return server.upgrade(req, { data: { req: kept } }) ? undefined : new Response(null, { status: 400 });
  },
  websocket: {
    maxPayloadLength: 1 << 20,
    open(ws) {
      const socket = new Socket({ send: (t) => ws.send(t), close: (code) => ws.close(code), waiting: () => ws.getBufferedAmount() });
      ws.data.socket = socket;
      sync.connect(ws.data.req, socket);
    },
    message(ws, data) { ws.data.socket.received(data); },
    close(ws) { ws.data.socket.closed(); },
  },
});
```

Behind a proxy that ends TLS nothing changes: `origins` are the addresses that the browser shows.

## What it does not do

- **Several processes.** A room lives in one. With more than one, send all of a room to the same one. It has not been tried on Cloudflare Workers.
- **Add up what two people do at once.** `this.count++` sends the result, so one of two is lost. A method in `commands`, called with `$remoteCall`, runs on the server.
- **Mix two edits of one text.** The later one stays. Since 5.7 (not released yet) `$remote.guard` refuses it instead for the paths you name, keeps both versions, and lets the person choose ([how](https://github.com/wcstack/wcstack/blob/main/packages/state/README.md#two-people-edit-one-text-guard)).
- **Keep a change over a reload.** What is written while the page is offline is in its memory only (`sync.pending` says how many).
- **Limit how often a page sends.** One change of a page is at most 1 MiB, and changes are done one after another; a limit on their number belongs in your server.
- **Find a peer that vanished without a word.** Its room stays open until TCP or `authenticate` says otherwise. Ping from your server (`ws.ping()`, `idleTimeout` in Bun and Deno).
- **Change rooms without a new connection.** The query is read when the page connects.
- **Draw the first values into the HTML.** The page shows them when it is connected.

## License

MIT. `dist/client.esm.js` contains [`@wc-bindable/remote`](https://github.com/wc-bindable-protocol/wc-bindable-protocol) (MIT).
