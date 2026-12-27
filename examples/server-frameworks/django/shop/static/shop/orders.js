// The order list: drawn from the JSON the server wrote under `page`, changed through the server's JSON endpoint.
export default {
  $behavior: { enableMustache: false },
  $commandTokens: ["save"],
  $eventTokens: ["saved"],

  saving: false,
  error: null,

  get waiting() {
    return this.$getAll("page.orders.*.collected", []).filter((collected) => !collected).length;
  },
  get isEmpty() {
    return this["page.orders"].length === 0;
  },
  get "page.orders.*.action"() {
    return this["page.orders.*.collected"] ? "Mark as waiting" : "Mark as collected";
  },

  toggle() {
    this.$command.save.emit(this["page.orders.*.url"], {
      method: "PATCH",
      body: { collected: !this["page.orders.*.collected"] },
    });
  },

  $on: {
    // every answer arrives here, a failed one too: that one is in `error`
    saved(state, event) {
      const { status, value } = event.detail;
      if (status !== 200) return;
      const row = state["page.orders"].findIndex((order) => order.id === value.id);
      if (row >= 0) state[`page.orders.${row}.collected`] = value.collected;
    },
  },
};
