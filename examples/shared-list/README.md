# shared-list

A to-do list that several people have open at once, with [`@wcstack/sync`](../../packages/sync/README.md): the app's own
Node.js server, its own sign-in and its own SQLite tables. Needs wcstack 5.5 (not released yet) and Node.js 22.13 or later.

```bash
cd examples/shared-list
npm install
node server.js          # http://localhost:3000/?list=home
```

Sign in as `ann` in one browser and as `bob` in another (or a private window), and open `/?list=home` in both.

- What one writes, the other sees, and `tasks` has it — in the table's own words: `done` is `done_at` there.
- `bob` cannot rename the list of `ann`: the page puts the old name back and says why.
- An item without a text is refused by the store (`refuse` in `db.js`), an item another program changed meanwhile is read again
  first (`stale`).
- `curl -X POST 'http://localhost:3000/import?list=home'` stands for another part of the app: it writes the table and calls
  `sync.changed`.
- Stop the server, write on a page, and start it again with `DB=list.db` set both times: nothing is lost.

| File | |
|---|---|
| `state.js` | The state, read by the page and by the server |
| `index.html` | The page |
| `server.js` | The web server, and who may do what |
| `db.js`, `schema.sql` | The tables, and how the shared paths are kept in them |

The sign-in is a stand-in: a name in a cookie proves nothing. `authenticate` is where an app looks up its session.
