// The state of e2e/fixtures/arrival-order/refused.html. The request is asked for once the state is there, as in
// trigger.state.js: the element's declared bindings are made in every order, beside the one it refuses.
export default {
  question: "how many?",
  reportUrl: "/api/arrival/report",
  report: null,
  other: "ok",
  go: false,
  $connectedCallback() {
    this.go = true;
  },
};
