// The same list, asked for by the page itself while it is rendered
export default {
  page: { orders: [] },
  async $connectedCallback() { this["page.orders"] = (await (await fetch("/api/orders" + location.search)).json()).orders; },
  get waiting() { return this.$getAll("page.orders.*.collected", []).filter((c) => !c).length; },
  get "page.orders.*.action"() { return this["page.orders.*.collected"] ? "Mark as waiting" : "Mark as collected"; },
  toggle() {},
};
