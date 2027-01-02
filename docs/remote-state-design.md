# Design: sharing part of a page's state with a server (`$remote`)
<!-- doc-status: current — describes today's behaviour; a change to the behaviour changes this too -->

[日本語](./remote-state-design.ja.md)

- **Status**: since 5.5, experimental. The names and the messages of §3 may change in a minor.
- **In one line**: the paths a page names are kept equal to the same `state.js` on a server, and everyone connected shares them.
- **Usage**: the [state README](../packages/state/README.md#sharing-state-with-a-server-remote-wcstackstatehub). This document says why it is as it is, and what the pieces in between may rely on.

---

## 1. The pieces

| Piece | Where | What it does |
|---|---|---|
| The `remote` add-on | `src/features/remote.ts` | The page: shows a change at once, sends it, puts it back when it is refused, connects again |
| The hub | `src/hub.ts`, `src/hub/` | The server: judges, saves, sends |
| What both use | `src/remote/` | Which paths are shared (`paths.ts`), a change and its application (`doc.ts`), the engine's side of it (`replica.ts`) |

The core has not changed: `core.min.js` has no room for it, and a page that shares nothing should not pay. `remote` is not in the full
entries either; `./hub` is a file of its own for the reason `./headless` is.

There is no transport in either. The page is given `connect(url, declaration, onPatch, onClose)`, and a session on the server is a
wc-bindable Core with four commands (`open`, `push`, `call`, `window`) and one event (`wcs-state:patch`), so `@wc-bindable/remote`
can carry it, and so can 20 lines over a WebSocket.

A page may have several hubs (since 5.7): the state of each is a volume (`<wcs-state mount>`), and the add-on keeps one client for each.
The client sees the volume's part of the tree as an engine of its own: paths, rows, `agreed`, `status` and what is sent are the room's,
and only the steps where the engine is read or written put the mount path before them. So a `state.js` is the same file at the root, in a
volume and on the server, and the hub does not know which. A page's own state is the root's, and no client of a room writes to it.

## 2. One change after another

The hub does one job at a time, in the order they came:

1. **Judge.** The rules see the shared part before and after. What a page calls its operation is not looked at.
   `state` is the whole state before the change and `after` (since 5.7) the one after it, getters included. Both are needed: a permission read
   from `after` could be given by the change itself (`owner` set to oneself), and a total read from `state` is the old one.
2. **Save.** Every store the change touches is given the new value or rows. If one refuses, those before it are taken back.
3. **Send.** The change gets the next number (`rev`), goes to every session, and only now to the other Cores bound to the hub.

So a change a database refuses is seen by the page that asked and by nobody else. The price is that one slow store makes the next
change wait. A page does not wait: it shows its own change at once.

What a page asks of a `windows` list is not a change, and since 5.7 it keeps nobody waiting: `find` is called beside the line, and only
its answer stands in line. When a change of that list was made meanwhile, the answer may not have it and is thrown away: the question
is asked again, and after three times in the line, so that it ends. After a change of the list, the hub asks again what the open pages
ask, each different question once, before the change is answered: the page that asked sees its own row in its place. That wait is the
number of different questions, eight at a time, times what one `find` takes. Eight is for each of the two kinds, so a slow search of a
page does not hold up what follows a change. A store that answers at once (SQLite in the process) gains nothing by it.

For a store that never answers, the hub waits without end: if it stopped, it could not know whether the change was saved. The time limit
is where the store can be read again. `patience` of `@wcstack/sync` (since 5.7) refuses a save that took too long, takes what `load` gives
as the truth, and writes nothing there before that. The room is not closed: what no store keeps (`unsaved`) and what the other stores
are doing would go with it.

Since 5.6, a page does not add to that wait by typing. A change that only writes over one that is not answered yet is held until the
answer, and later ones like it take its place, so a value has one change on its way and one behind it. A write elsewhere, a
`$remoteCall` and leaving the page send it first: the order is the one they were made in. Changes of lists (`~`) are not put together.

`hub.write(fn)` is such a job too: all of what `fn` wrote is saved and sent, or none of it stays. If the engine was ahead, it is put
back, fields that no page has included.

## 3. What is sent

A change is a list of operations. `["=", path, value]` sets a value (without a value: removes the field).
`["~", path, key, removed, put, order]` is a list by the keys of its rows. A step of a path into a row is `[keyField, key]`, never a
position: another page may have put a row before it. So a shared list of objects needs the name of its key's field in `$listKeys`, or the
hub does not start (since 5.7). What is inside a list of values without a key, nested ones too, is sent as an `=` of the outermost list
without one. The boundary refuses a path that is written by position.

| From the page | Answer |
|---|---|
| `open(page, at)` | `{ run, rev, acked, refused, user }` with `state` (all of it) or `patches` (those after `at`, when the hub still has them) |
| `push(page, seq, ops, was, again)` | `{ ok: true }` or `{ ok: false, reason }` |
| `call(name, args)` | What the command returned, through its `returns` shape; nothing without one |
| `window(list, query)` | The rows come as an event, for this session only |

`run` names one life of the hub. A page numbers its changes, and the hub remembers the last number of each page, so a change that is sent
again after a cut is done once. After a restart nobody remembers: then `was` (marks of what the change was made on) decides, and a
change whose ground is as it was is done, another is refused.

`was` also finds edits made at the same time. Of two people who write one value the later one stays, and neither is told: right for a
checkbox, wrong for a page of notes. For the paths of `$remote.guard` (since 5.7) the hub compares `was` the first time too, and
refuses a change made on a value that is not there any more (`again` tells the two apart). A value that holds such a path is compared
whole. Changes of a list (`~`) are not: rows are added and removed by key, and do not write over each other. What a
page types while its last write is not answered is made on that write; if that one is refused, on what that one was made on. So a page
is not refused for its own writes, and somebody else's is not missed.

Refusing alone would only move the loss to the other person. So a change (of values, `=`) refused for this is held by the page: it stays on the
screen, what is typed on goes into it, and nothing is sent from there until the person chooses. `status.refused` has each of its places with
both values, `value` and `theirs`, as they are now. Taking a place out of it is the choice: what the screen shows is sent, made on what the others have
now. (Until 2027-01-02 the page went back to the other one's text and kept the refused value. Somebody who typed on while another typed too then
lost all but the last piece.) A value refused for another reason is in `status.refused` as well, without `theirs`, and the page goes back to what is agreed: asking
again would be refused again. Changes of a list are not kept: a new row that a rule or a
failed save refused is gone. The guard is a help for the person who writes, not a limit on what a page
may do: that is `access.write`. What is typed into a row somebody else removed is lost with the row.

## 4. The boundary

What comes from a page is not checked and let through. It is **built again from `shape`** (`hub/boundary.ts`), and only what the
boundary built can reach the hub: it is a class whose instances no other module can make, checked when it runs. A way in that forgets the
boundary does not work at all. This is on purpose a matter of structure: types say nothing at run time, and a check can be forgotten.

- A name of a path, field, row key or command is looked up, and the server's own string is used.
- The language of shapes has texts, numbers, flags, choices, objects, lists and tables. There is no value in it that could stand for a
  reference, a function or a promise. Every text and list has a limit.
- `give` builds what goes out in the same way: a field the shape lacks is not sent, and is not lost when a page writes the object.
- An error from the server's own code is logged there; the page is told `failed`. Only a `Refusal`, and a store's `reason`, is for the user.
- Another way in than a page, a webhook for one, has the same boundary: `receiver(shape)` gives a function that builds the value from the body's text.
- Rules read the values through a guard that throws at a name the shape does not have: a misspelt rule refuses.

What it leaves to the app is in §7.

## 5. Stores

`hub.bind(core, { value: "note" })` binds a wc-bindable Core to the hub's state, as `data-wcs` does in a page. A Core whose class names a
method for the property is a store:

| Declaration | The method gets |
|---|---|
| `static stores = { value: "save" }` | The whole new value |
| `static tables = { rows: { find, get, save, ordered, together } }` | For a list: only the rows that changed, `save({ put: [{ row, was }], del: [{ key, was }] }, undo)` |

- It returns, or its promise resolves, once the value is safe. `{ reason }` thrown is what the user is told.
- `{ stale: true }` thrown says that something else wrote meanwhile: the change is judged and made again on what is there now. A
  row store throws it for a row that is not as it `was`.
- `undo` is true when a second store refused and this one takes back what it saved a moment ago.
- Another program's change comes in by the property's event. It is not judged, and it is sent.
- A list under `$remote.windows` is not in the hub's state at all. `find(query, total)` answers a query with `{ rows, total }`,
  `get(keys)` reads the rows a change is about, and each page is sent what became different among its own rows.
- `ordered: true`: the order of the rows is the store's, and a page cannot move them.
- `together: "file"` names a property of the Core. Cores whose property has the same object are in one database: when one change is about the
  rows of two or more of them, the hub calls that object's `save([{ core, name, changes }], undo)` once instead of each Core's own `save`. It
  saves all of it in one transaction or throws, and no other program sees one table without the other. Taking back is one call too. A change
  of one table goes to its own `save`, so a Core has both. Once the call has answered, stale too, each Core's rows are what is stored.

A path that no store keeps is lost with the process. `hub.loose(paths)` names those, for a host that wants them declared.

## 6. What a page may see

What is shared is shared with everyone who is connected to the hub. There is no rule for reading a single row: a list that differs from
person to person is a hub of its own, or a `windows` list behind a command. (Decision, 2026-12-31: what a person may see is decided by
which hub they are let into.)

## 7. What it does not do

- **Sign-in, the `Origin` check, TLS, a limit on connections or on messages per second.** They belong to the app's server; [`@wcstack/sync`](../packages/sync/README.md) asks it for the first two and refuses to start without them.
- Several processes on one hub. Stores that hear of each other's writes can keep hubs of several processes equal; nothing here does that.
- One transaction over two databases, or over a value (`stores`) and rows. The first is taken back when the second refuses, but a crash between the two leaves both as they are. (Tables of one database: `together`, §5.)
- One change over two rooms of a page. Each is a hub of its own, with its own line and its own answer.
- `$watch`, `$stream`, volumes and lifecycle callbacks on the server.
- Merging two edits of one text: the later one wins, and a field is the unit. `guard` (§3) refuses, and does not merge.
- Adding up two edits of one number. A change is the difference it made, not what was meant: `count++` of two people at once is one. A command (`$remoteCall`) is what
  was meant, and it is not shown before the server has done it. Both at once — the page runs the method first, sends its name and arguments, and
  the server runs it again on what is there — is possible, because both sides have the same `state.js`. It is an idea for later, not decided: a method would have to give the same result for the same input,
  and keys and times made in it would have to be sent.
- Keeping what is not answered yet over a reload.

## 8. How it is checked

`packages/state/__tests__/remote/`: each rule above, what a hostile client can send, random stores that are slow, refuse or are written from
outside, and random pages with cut links, all of which must end equal to each other and to what is stored (`REMOTE_RUNS`, `REMOTE_SEED`).
`bundle.test.ts` does one session between the two built files, whose shortened names differ.

## 9. Lineage

Nearly everything `$remote` is made of was there before. It is named here so that a reader can start from what they know, and so that
answers others have found already can be used.

| Lineage | What it already had | What differs in `$remote` |
|---|---|---|
| **[Bayou](https://www.scs.stanford.edu/nyu/02fa/sched/bayou.pdf)** (Xerox PARC, 1995) | Writes shown before they are committed; undone and done again in the order one server decides; a dependency check and a merge procedure with each write | Replicas do not sync with each other: one hub decides the order. `was` is the dependency check, looked at for the paths of `guard`, and when a change is sent again after a restart. No merge procedures |
| **[Client-side prediction and server reconciliation](https://gabrielgambetta.com/client-side-prediction-server-reconciliation.html)** in games (Duke Nukem 3D, 1996, and others) | Input is shown at once and sent with a number; what is not confirmed is applied again on top of the server's state | The numbers and the applying again are the same. What is sent is the difference in the result, not the input (the intent), so one of two people's `count++` is lost |
| **[Firebase Realtime Database](https://firebase.google.com/docs/database/security/core-syntax)** (2012) | One tree addressed by paths; rules per path with `$` wildcards; `data` before the write and `newData` after it; shown at once and [put back when refused](https://firebase.googleblog.com/2016/11/what-happens-to-database-listeners-when-security-rules-reject-an-update.html) | The rules are functions in the app's server, not settings of a database. The longest rule decides, where a grant higher up reaches everything below it in Firebase. A value is built again from `shape`, not checked. The store is the app's |
| **[Meteor](https://guide.meteor.com/methods)** (2012) | The same method on both sides, simulated in the page and replaced by the server's result; `allow` / `deny` per collection | The same `state.js` is on both sides, but nothing is simulated: `$remoteCall` waits for its answer. Rules look at before and after, not at the operation |
| **ShareJS, then [ShareDB](https://github.com/share/sharedb)** (2015) | Operations on paths of a JSON document, transformed against each other (OT); [adding to a number, inserting into and deleting from a string](https://github.com/ottypes/json0); subscribed queries | Nothing is transformed: of two writes of one value the later stays. A row is named by its key, not its position |
| **[Figma](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/)**, **[Liveblocks](https://liveblocks.io/docs/guides/how-conflict-resolution-works-in-liveblocks-sync)** | The server decides the order, and the later write stays, per property of an object | The same unit (a row's key and a field). Figma keeps the order as a position in each object; here it is sent as a list of keys. In a list saved row by row the store decides it |
| **[Replicache](https://doc.replicache.dev/concepts/how-it-works)**, then **[Zero](https://zero.rocicorp.dev/docs/custom-mutators)** | The name and arguments of a mutation are sent and run again on the server; the last number of each client; unconfirmed mutations replayed | The number (`acked`) and the replay are the same. What is sent is the difference, not a name and arguments. Zero needs PostgreSQL; here only functions that read and write are asked for |
| **[tldraw sync](https://tldraw.dev/reference/sync-core/TLSyncClient)** | One authority per room; push / pull / rebase | The nearest in shape. It syncs records of a drawing; here it is the paths a page's state names |
| **[Vaadin's full-stack signals](https://vaadin.com/docs/latest/flow/ui-state/full-stack-signals)** (preview) | The state of the UI shared with the server and everyone; `incrementBy`, which loses no increment made at the same time | No signals are made for sharing: paths of the state that is there are named. There is no increment |
| **[State in Cloudflare Agents](https://developers.cloudflare.com/agents/runtime/lifecycle/state/)** | Validate, save, send, in that order; an object on the server that holds the state | What is written is the path that changed, not the whole state. It runs inside the server an app already has |

Only this combination was not found in what was looked at: **one language of paths runs through the bindings of the view, the derived
values (getters), what is shared, who may change it, and the checks of lint and types.** Sharing does not change how the view is written, and the
store is still functions that read and write the app's own database. Each part has a precedent.

The precedents also bear on what is decided here, and on what is not decided yet:

- **Giving a rule both before and after** (`state` and `after` of §2): `data` and `newData` of Firebase.
- **Noticing that what a change was based on has changed** (`guard` of §3). Bayou made it a check with each write, and a merge procedure
  for when it fails. Here the person decides, from `status.refused`.
- **Running a command in the page first** (§7): Meteor, Replicache and Zero do. All of them throw the page's result away and take the
  server's. Meteor also sends a seed for random numbers, so that both sides make the same IDs.
- **Named operations rather than permission for operations.** [Meteor's guide](https://guide.meteor.com/security) says to avoid
  `allow` / `deny` and use methods, because it is hard to check every operator MongoDB has. A rule of `write` looks at the result, built
  again from `shape`, and not at the operator, so that reason does not hold here. What changes several values correctly at once is
  still easier to write as a command.

All of it was read in public documents; none was run to compare. Yjs and Automerge (CRDTs), Phoenix LiveView, Colyseus, ElectricSQL
and Convex were not looked at.
