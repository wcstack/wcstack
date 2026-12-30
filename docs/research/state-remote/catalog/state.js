const SIZE = 50;
export default {
  // a table on the server: this page has the rows `itemQuery` names, and no others
  $remote: { windows: { items: { query: "itemQuery", total: "itemTotal" } }, commands: ["restock"], status: "sync" },
  $listKeys: { items: "id" },
  items: [], itemTotal: 0, sync: null,
  search: "", soldOut: false, order: "name", page: 0, name: "",
  get itemQuery() {
    const where = {};
    if (this.search) where.name = { contains: this.search };
    if (this.soldOut) where.stock = { to: 0 };
    return { where, order: this.order, offset: this.page * SIZE, limit: SIZE };
  },
  get pages() { return Math.max(1, Math.ceil(this.itemTotal / SIZE)); },
  get pageNo() { return this.page + 1; },
  get isFirst() { return this.page === 0; },
  get isLast() { return this.pageNo >= this.pages; },
  $watch: { search() { this.page = 0; }, soldOut() { this.page = 0; }, order() { this.page = 0; } },
  next() { this.page++; },
  prev() { this.page--; },
  add() { this.items = this.items.concat({ id: crypto.randomUUID(), name: this.name, kind: "new", stock: 0 }); this.name = ""; },
  remove(e, i) { this.items = this.items.filter((_, k) => k !== i); },
  restockAll() { return this.$remoteCall("restock"); },
};
