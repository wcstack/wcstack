// runs on the server; never sent to a browser
export default {
  authenticate: () => ({ user: { id: "guest" }, expires: Infinity }),
  rooms: false,
  shape: (t) => ({
    settings: { title: t.text(50), notice: t.text(200), closed: t.flag(), tags: t.list(t.text(20), 100) },
    terms: t.text(5000),
    mode: t.text(20),
  }),
  // the rest is read-only: the terms, the mode, and the tags (they have a method)
  write: { "settings.title": ({ value }) => value !== "" || "名前を空にはできません", "settings.notice": true, "settings.closed": true },
  commands: {
    addTag: { allow: true, args: (t) => [t.text(20)], run(state, { args: [name], refuse }) {
      if (state.settings.tags.length >= state.maxTags) refuse("タグはこれ以上足せません");
      state["settings.tags"] = state.settings.tags.concat(name);
    } },
  },
};
