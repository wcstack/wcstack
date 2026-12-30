export default {
  $remote: { paths: ["products", "cart", "orders"], commands: ["useCoupon", "order"], status: "sync" },
  $listKeys: { products: "id", "cart.items": "id", orders: "id" },
  products: [], cart: { items: [], discount: 0 }, orders: [], coupon: null, sync: null,
  code: "", error: null,
  get "cart.items.*.product"() { return this.products.find((p) => p.id === this["cart.items.*.id"]); },
  get "cart.items.*.name"() { return this["cart.items.*.product"]?.name ?? "（販売終了）"; },
  get "cart.items.*.sum"() { return (this["cart.items.*.product"]?.price ?? 0) * this["cart.items.*.count"]; },
  get total() { return Math.floor((this.$getAll("cart.items.*.sum", []).reduce((a, b) => a + b, 0) * (100 - this["cart.discount"])) / 100); },
  put(e, i) {
    const { id } = this.products[i], items = this["cart.items"];
    this["cart.items"] = items.some((r) => r.id === id) ? items.map((r) => (r.id === id ? { ...r, count: r.count + 1 } : r)) : items.concat({ id, count: 1 });
  },
  drop(e, i) { this["cart.items"] = this["cart.items"].filter((_, k) => k !== i); },
  useCoupon() { return this.ask("useCoupon", this.code); },
  order() { return this.ask("order"); },
  async ask(...a) { this.error = null; try { await this.$remoteCall(...a); } catch (e) { this.error = e.message; } },
};
