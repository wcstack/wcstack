// The root state of e2e/fixtures/arrival-order/volume-root-code.html.
export default {
  greeting: "",
  $connectedCallback() {
    this.greeting = this["i18n.t.title"];
  },
};
