import { TAX } from "./lib.js";

export default {
  count: 0,
  note: null,
  newName: "",
  items: [
    { name: "apple", price: 100, qty: 2 },
    { name: "banana", price: 50, qty: 1 },
  ],
  get "items.*.subtotal"() {
    return this["items.*.price"] * this["items.*.qty"];
  },
  get total() {
    return Math.round(this.$getAll("items.*.subtotal", []).reduce((a, b) => a + b, 0) * TAX);
  },
  get label() {
    return `${this.count} clicks`;
  },
  set label(text) {
    this.count = Number.parseInt(text, 10);
  },
  increment() {
    this.count++;
  },
  add(name, price = 0) {
    this.items = this.items.concat({ name, price, qty: 1 });
    return this.items.length;
  },
  addNew() {
    this.add(this.newName, 10);
    this.newName = "";
  },
  async later(ms) {
    await new Promise((resolve) => setTimeout(resolve, ms));
    this.count += 10;
    return "done";
  },
  boom() {
    throw new Error("boom from method");
  },
  say(text) {
    console.log("page says", text);
  },
  $connectedCallback() {},
};
