// The state of e2e/fixtures/arrival-order/list.html.
export default {
  count: 0,
  listUrl: "/api/arrival/items",
  items: [],
  loading: false,
  inc() {
    this.count++;
  },
};
