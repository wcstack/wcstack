// The root state of e2e/fixtures/arrival-order/volume.html.
export default {
  count: 1,
  get label() {
    return `${this.count} ${this["i18n.t.items"]}`;
  },
  inc() {
    this.count++;
  },
};
