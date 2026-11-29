// The state of e2e/fixtures/arrival-order/rows.html.
export default {
  feeds: [
    { name: "a", url: "/api/arrival/feed-a", items: [] },
    { name: "b", url: "/api/arrival/feed-b", items: [] },
  ],
  picked: "",
  picks: 0,
  pick(event, index) {
    this.picked = this.feeds[index].name;
    this.picks++;
  },
};
