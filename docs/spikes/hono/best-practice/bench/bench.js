// The state of the bench's list, the shape of examples/server-frameworks/hono's orders.js
export default {
  saving: false,
  get waiting() { return this.$getAll("page.orders.*.collected", []).filter((c) => !c).length; },
  get "page.orders.*.action"() { return this["page.orders.*.collected"] ? "Mark as waiting" : "Mark as collected"; },
  toggle() { this["page.orders.*.collected"] = !this["page.orders.*.collected"]; },
};
