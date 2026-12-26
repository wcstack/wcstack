// The state of e2e/fixtures/arrival-order/trigger.html. The run is asked for once the state is there: a trigger that
// starts true is not a request since 5.0 (the element wins its first sync), and up to 4.x it ran on every load.
export default {
  go: false,
  reportUrl: "/api/arrival/report",
  report: null,
  $connectedCallback() {
    this.go = true;
  },
};
