// The page's state, and the server's: both read this file. Only what `$remote` names is shared.
export default {
  $remote: { url: "/sync", paths: ["title", "items"], status: "sync" },
  $listKeys: { items: "id" },
  title: "",
  items: [],
  draft: "",
  sync: null,
  get left() {
    return this.$getAll("items.*.done", []).filter((done) => !done).length;
  },
  add() {
    // (randomUUID: https and localhost only)
    this.items = this.items.concat({ id: crypto.randomUUID(), text: this.draft, done: false });
    this.draft = "";
  },
  removeDone() {
    this.items = this.items.filter((item) => !item.done);
  },
};
