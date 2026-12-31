// The page's state, and the server's. Only what `$remote` names is shared.
export default {
  $remote: { paths: ["title", "items"], status: "sync" },
  $listKeys: { items: "id" },
  title: "", items: [], draft: "", sync: null,
  get left() { return this.$getAll("items.*.done", []).filter((d) => !d).length; },
  add() { this.items = this.items.concat({ id: crypto.randomUUID(), text: this.draft, done: false }); this.draft = ""; },
};
