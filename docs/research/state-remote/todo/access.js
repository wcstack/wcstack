// runs on the server; never sent to a browser
export default {
  // everyone, and one place for all
  authenticate: () => ({ user: { id: "guest" }, expires: Infinity }),
  rooms: false,
  shape: (t) => ({
    items: t.list({ id: t.text(64), title: t.text(200), done: t.flag() }, 5000),
    saveError: t.maybe(t.text(20)),
    cleanedAt: t.maybe(t.text(30)),
  }),
  write: { "items.*": true },
  commands: { clearDone: true },
  receive: { posted: (t) => ({ title: t.text(200) }) },
};
