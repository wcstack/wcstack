export default {
  $remote: { paths: ["cards", "notice"], commands: ["clearDone"], status: "sync" },
  $listKeys: { cards: "id" },
  cards: [], notice: "", sync: null, draft: "",
  get me() { return this.sync?.user?.id ?? null; },
  // for the page's convenience only: the server decides
  get "cards.*.notMine"() { return this["cards.*.owner"] !== this.me; },
  add() { this.cards = this.cards.concat({ id: crypto.randomUUID(), title: this.draft, owner: this.me, done: false }); this.draft = ""; },
  remove(e, i) { this.cards = this.cards.filter((_, k) => k !== i); },
  async clear() { try { await this.$remoteCall("clearDone"); } catch (e) { console.info(e.message); } },
};
