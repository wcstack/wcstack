// The state of e2e/fixtures/arrival-order/stream.html and stream-literal.html.
export default {
  streamUrl: "/api/arrival/stream",
  waiting: 0,
  events: 0,
  $eventTokens: ["queued"],
  $on: {
    queued(state, event) {
      state.events += 1;
      state.waiting = event.detail.data.waiting;
    },
  },
};
