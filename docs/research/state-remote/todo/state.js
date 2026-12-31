export default {
  // shared with everyone; the rest (draft, show, editing) is each page's own
  $remote: { paths: ["items", "!items.*.editing", "cleanedAt"], commands: ["clearDone"], status: "sync" },
  $listKeys: { items: "id" },
  $eventTokens: ["cleanup", "posted"],
  $on: {
    cleanup(state) { state.clearDone(); state.cleanedAt = new Date().toISOString(); },
    posted(state, event) { state.items = state.items.concat({ id: crypto.randomUUID(), title: event.detail.body.title, done: false }); },
  },
  items: [], cleanedAt: null, sync: null,
  draft: "", show: "all",
  get left() { return this.$getAll("items.*.done").filter((done) => !done).length; },
  add() {
    if (!this.draft.trim()) return;
    this.items = this.items.concat({ id: crypto.randomUUID(), title: this.draft.trim(), done: false });
    this.draft = "";
  },
  clearDone() { this.items = this.items.filter((r) => !r.done); },
  clear() { return this.$remoteCall("clearDone"); },
};
